'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { AppWindow, Ellipsis, EyeOff, Link, MessageSquare, Paperclip, Pencil, SmilePlus, Trash2 } from 'lucide-react'
import type { Message, Task } from '@openmuster/muster'
import type { Act } from '@/lib/act'
import { looksLikePicture } from '@/lib/files'
import { composing, onMac, phone } from '@/lib/keys'
import { splitTitle } from '@/lib/brief'
import { byPerson, drawsCards, linkedReply, linkTo } from '@/lib/message'
import { LEAD } from '@/lib/lead-profile'
import { hasProposal, parseProposal } from '@/lib/proposal'
import type { Member } from '@/lib/roster'
import { fromBoard, toBoard } from '@/lib/text'
import { cn } from '@/lib/utils'
import { picturesOf } from '@/lib/viewer'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@keystoneui/react/alert-dialog'
import { Attachment, AttachmentContent, AttachmentDescription, AttachmentGroup, AttachmentMedia, AttachmentTitle, AttachmentTrigger } from '@keystoneui/react/attachment'
import { Button } from '@/components/parade/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuShortcut, DropdownMenuTrigger } from '@keystoneui/react/dropdown-menu'
import { Message as MessageShape, MessageAvatar, MessageContent, MessageHeader } from '@keystoneui/react/message'
import { Bubble, BubbleContent, BubbleReactions } from '@keystoneui/react/bubble'
import { Popover, PopoverContent, PopoverTrigger } from '@keystoneui/react/popover'
import { Textarea } from '@keystoneui/react/textarea'
import { toast } from '@/lib/toast'
import { Ago, Face, fileUrl, OFFERED, reactionLabel, reactionName, REACTIONS, size, whoIs, whoIsId } from './bits'
import { ImageViewer } from './ImageViewer'
import { NeedsAnswer } from './Question'
import { ProposalCard, type ProposalActions } from './cards/ProposalCard'
import { Text } from './Text'
import { Chip, AgentTag, ChipToggle } from '@/components/parade/chip'

export type Show = (message: number, file: Message['attachments'][number]) => void

/** A write the page asks for, as App's `act` does it: null when it was refused (App says why). */
export type Change = (body: Act) => Promise<unknown>

const OPEN = new Set<Task['state']>(['waiting', 'ready', 'claimed', 'blocked'])
const hover = 'opacity-0 transition-opacity group-hover/message:opacity-100 focus-visible:opacity-100 aria-expanded:opacity-100 pointer-coarse:opacity-60'

/** Who a task is with: who holds it, else who it is for. Never who made it. */
export function withWhom(task: Pick<Task, 'claim' | 'for'>, members: Member[]): string | null {
  // `for` is an actor's whole ID, or one of the person's own profiles by its bare name.
  if (task.claim) return whoIs(task.claim.by, members).name
  if (task.for) return members.find((member) => member.profile === task.for)?.name ?? whoIsId(task.for, members).name
  return null
}

function State({ task, members }: { task: Task; members: Member[] }) {
  const with_ = withWhom(task, members)
  const words = `${task.state}${with_ ? ` · ${with_}` : ''}`
  return <Chip className="chip state" data-state={task.state} title={words}><span>{words}</span></Chip>
}

function Reactions({ message, me, members, react }: { message: Message; me: string; members: Member[]; react?: (emoji: string, remove: boolean) => void }) {
  return Object.entries(message.reactions)
    .filter(([, ids]) => ids.length > 0)
    .map(([name, ids]) => {
      const mine = ids.includes(me)
      const label = `${REACTIONS[name] ?? `:${name}:`} ${ids.length}`
      const names = ids.map((id) => whoIsId(id, members).name)
      const who = names.join(', ')
      return react ? (
        <ChipToggle key={name} pressed={mine} onPressedChange={() => react(name, mine)} title={who} aria-label={reactionLabel(name, names)} className="chip h-6 border-0 px-1.5">{label}</ChipToggle>
      ) : (
        <span key={name} className="chip px-1 text-xs tabular-nums" title={who} role="img" aria-label={reactionLabel(name, names)}>{label}</span>
      )
    })
}

/** The reactions on offer, from a button that shows while the message is hovered or focused. */
function ReactPicker({ message, me, react }: { message: Message; me: string; react: (emoji: string, remove: boolean) => void }) {
  const [open, setOpen] = useState(false)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<Button variant="ghost" size="icon-xs" tone="quiet" aria-label="React" className={cn('-my-1.5 self-center', hover)} />}>
        <SmilePlus />
      </PopoverTrigger>
      <PopoverContent side="top" align="end" className="w-auto flex-row gap-0.5 rounded-full p-0.5" aria-label="React">
        {OFFERED.map((name) => (
          <Button key={name} variant="ghost" size="icon-sm" className="text-[15px]" aria-label={`React with ${reactionName(name)}`} title={reactionName(name)} onClick={() => { setOpen(false); react(name, (message.reactions[name] ?? []).includes(me)) }}>{REACTIONS[name]}</Button>
        ))}
      </PopoverContent>
    </Popover>
  )
}

/**
 * Copies the address of a message's thread, and for a reply the reply itself. Clipboard access can be
 * refused (an http page on another device has none), so a toast says either way.
 */
async function copyLink(message: Message): Promise<void> {
  try {
    await navigator.clipboard.writeText(linkTo(location.origin + location.pathname, message))
    toast('Link copied', { description: message.re === null ? 'It opens this thread.' : 'It opens this thread at this reply.' })
  } catch {
    // Nothing to paste: the address goes in the toast, to copy by hand.
    toast('The link couldn’t be copied.', { type: 'error', copy: linkTo(location.origin + location.pathname, message) })
  }
}

/** What can be done with a message in an open thread, from a button that shows while it is hovered or focused. */
function MessageMenu({ message, mine, onEdit, onDelete, onUnread }: { message: Message; mine: boolean; onEdit: () => void; onDelete: () => void; onUnread?: () => void }) {
  // Closing gives focus back to the button, except after Edit: the box that opens keeps it.
  const [after, setAfter] = useState<'trigger' | 'none'>('trigger')
  return (
    <DropdownMenu onOpenChange={(open: boolean) => { if (open) setAfter('trigger') }}>
      <DropdownMenuTrigger render={<Button variant="ghost" size="icon-xs" tone="quiet" aria-label="Message actions" className={cn('-my-1.5 self-center', hover)} />}>
        <Ellipsis />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48" finalFocus={after === 'trigger'}>
        <DropdownMenuGroup>
          {onUnread && <DropdownMenuItem onClick={onUnread}><EyeOff /> Mark unread<DropdownMenuShortcut>{onMac() ? '⌥-click' : 'Alt-click'}</DropdownMenuShortcut></DropdownMenuItem>}
          <DropdownMenuItem onClick={() => void copyLink(message)}><Link /> Copy link</DropdownMenuItem>
          {mine && <DropdownMenuItem onClick={() => { setAfter('none'); onEdit() }}><Pencil /> Edit</DropdownMenuItem>}
          {mine && <DropdownMenuItem variant="destructive" onClick={onDelete}><Trash2 /> Delete…</DropdownMenuItem>}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/**
 * A message's text in a box to change it, mentions as the handles a person types. Enter saves, Shift+Enter
 * is a new line, and Escape puts it back. Text that didn't change is not written: an edit is on the board for good.
 */
function Editing({ message, members, change, done }: { message: Message; members: Member[]; change: Change; done: () => void }) {
  const [draft, setDraft] = useState(() => fromBoard(message.text, members))
  const [saving, setSaving] = useState(false)
  const save = async () => {
    const text = toBoard(draft, members)
    if (text.trim() === '' || saving) return
    if (text === message.text) return done()
    setSaving(true)
    const answer = await change({ do: 'edit', id: message.id, text, revision: message.revision })
    setSaving(false)
    if (answer !== null) done()
  }
  return (
    <div className="flex flex-col gap-1.5" onClick={(event) => event.stopPropagation()}>
      <Textarea
        autoFocus
        enterKeyHint="done"
        value={draft}
        aria-label="Edit message"
        disabled={saving}
        className="max-h-64 min-h-10 bg-raise"
        onFocus={(event) => event.currentTarget.setSelectionRange(event.currentTarget.value.length, event.currentTarget.value.length)}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          // Enter and Escape that end or drop a word in an input method are that method's.
          if (composing(event.nativeEvent)) return
          if (event.key === 'Escape') {
            event.preventDefault()
            done()
          } else if (event.key === 'Enter' && !event.shiftKey && !phone()) {
            event.preventDefault()
            void save()
          }
        }}
      />
      <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Button size="xs" shape="pill" disabled={draft.trim() === ''} isLoading={saving} onClick={() => void save()}>Save</Button>
        <Button size="xs" variant="ghost" shape="pill" onClick={done}>Cancel</Button>
        <span className="max-md:pointer-coarse:hidden">Enter to save, Escape to cancel</span>
      </div>
    </div>
  )
}

/** Asks before deleting: it can't be undone, and a task's first message takes the task with it. */
function Deleting({ message, task, open, setOpen, change }: { message: Message; task: Task | null; open: boolean; setOpen: (open: boolean) => void; change: Change }) {
  const callsOff = message.re === null && task !== null && OPEN.has(task.state)
  return (
    <AlertDialog open={open} onOpenChange={setOpen}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete this message?</AlertDialogTitle>
          <AlertDialogDescription>
            {callsOff ? `It is task #${task.id}’s first message, so deleting it calls the task off, and a called-off task can’t be reopened. ` : ''}
            {message.re === null ? 'Its replies stay. ' : ''}A deleted message can’t be brought back.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep it</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={() => { setOpen(false); void change({ do: 'delete', id: message.id }) }}>{callsOff ? 'Delete and call it off' : 'Delete'}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

export function MessageView(props: {
  message: Message
  members: Member[]
  me: string
  /**
   * In a channel's list: the whole row opens the thread, and its text is cut short. `lit`: marked for a moment, as
   * a jump's landing. `current`: its thread is the one open in the drawer.
   */
  row?: { replies: number; last: Message | null; task: Task | null; open: () => void; lit?: boolean; asks?: boolean; current?: boolean }
  root?: boolean
  task?: Task | null
  /** Its task asks you something: lib/questions.ts. */
  asks?: boolean
  react?: (emoji: string, remove: boolean) => void
  show?: Show
  /** In an open thread: edit and delete, offered on the person's own messages. */
  change?: Change
  /** Moves your read mark back to just before this message: from its menu, or a click with ⌥ (Alt) held. */
  unread?: (message: Message) => void
  /** In a work thread: what lead's proposal card may do (Start, Ask lead). Without it the card is shown only. */
  work?: ProposalActions
}) {
  const { message, members, me, row, change } = props
  const [editing, setEditing] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const pictures = picturesOf(message.attachments)
  const [viewing, setViewing] = useState<number | null>(null)
  const mine = !row && !message.deleted && change !== undefined && byPerson(message.by, me)
  const [lit, setLit] = useState(false)
  const self = useRef<HTMLDivElement>(null)
  // A link to a reply (`#m<id>`) scrolls to it once it is drawn, after App has put the thread at its end, and
  // marks it for a moment.
  useEffect(() => {
    if (row || message.re === null || linkedReply(location.hash) !== message.id) return
    self.current?.scrollIntoView({ block: 'center' })
    setLit(true)
    const off = setTimeout(() => setLit(false), 1600)
    return () => clearTimeout(off)
  }, [row, message.re, message.id])
  const person = whoIs(message.by, members)
  const owner = person.kind === 'agent' && members.find(m => m.kind === 'person' && m.id === message.by.principal)
  const task = row?.task ?? props.task ?? null
  const reacted = Object.values(message.reactions).some((ids) => ids.length > 0)
  const cards = drawsCards(message.by, me, members.flatMap((member) => (member.kind === 'agent' && member.profile ? [member.profile] : [])))
  const brief = splitTitle(message.text)
  // Lead's proposal, by lead itself under the owner's principal: drawn as its card, or as its text with why not. Read
  // strictly as untrusted text (lib/proposal.ts), and only ever shown: Start is the owner's, on the sheet.
  const fromLead = message.by.profile === LEAD && message.by.principal === me && !message.deleted && hasProposal(message.text)
  const proposal = useMemo(() => (fromLead ? parseProposal(message.text) : null), [fromLead, message.text])
  // Your own words sit on the right, as in any chat; everyone else's, people and agents, on the left.
  const align = byPerson(message.by, me) ? 'end' : 'start'
  const body = (
    <>
      <MessageAvatar className="self-start bg-transparent">
        <Face person={person} />
      </MessageAvatar>
      <MessageContent className="gap-1">
        <MessageHeader className="by items-baseline gap-x-1.5 px-1 group-data-[align=end]/message:flex-row-reverse group-data-unread/unread:pe-36" style={{ '--name': person.colour ?? undefined } as React.CSSProperties}>
          <b className="text-sm font-semibold text-(--name,var(--foreground))">{person.name}</b>
          {person.kind === 'agent' && <AgentTag className="agent-badge self-center" />}
          {owner ? <span className="max-w-[35%] truncate">for {owner.name}</span> : person.via && <span>via {person.via}</span>}
          <Ago className="tabular-nums" at={message.at} title={new Date(message.at).toLocaleString()} />
          {message.editedAt && <span>edited</span>}
          {props.react && !message.deleted && <ReactPicker message={message} me={me} react={props.react} />}
          {!row && !message.deleted && <MessageMenu message={message} mine={mine} onEdit={() => setEditing(true)} onDelete={() => setDeleting(true)} onUnread={props.unread && (() => props.unread!(message))} />}
        </MessageHeader>
        {mine && editing ? (
          <Editing message={message} members={members} change={change!} done={() => setEditing(false)} />
        ) : (
          <Bubble align={align} variant={align === 'end' ? 'outline' : 'muted'} className={cn(row ? 'max-w-[88%]' : 'max-w-[92%]', message.deleted && 'opacity-70')}>
            <BubbleContent dir="auto" className="body prose-message max-w-prose-message">
              {message.deleted ? (
                <span className="italic opacity-70">deleted</span>
              ) : task && message.re === null ? (
                // A task's first message: its title as the title, and the body's lines under it, as written.
                <>
                  {brief.title && <span className={cn('task-title block font-semibold', row && 'line-clamp-2 break-words')}><Text text={brief.title} mentions={message.mentions} members={members} /></span>}
                  {brief.rest && <span className={cn('task-body block', brief.title && 'mt-1', row && 'line-clamp-4 opacity-80')}><Text text={brief.rest} mentions={message.mentions} members={members} cards={cards} blocks={message.blocks} /></span>}
                </>
              ) : proposal && row ? (
                <span className="italic">{'error' in proposal ? 'lead’s proposal didn’t parse: ask again' : `Proposal: ${proposal.title} · ${proposal.tasks.length} ${proposal.tasks.length === 1 ? 'task' : 'tasks'}`}</span>
              ) : proposal && 'error' in proposal ? (
                <>
                  <span role="note" className="block text-sm text-warn">lead’s proposal didn’t parse: ask again</span>
                  <span className="block text-xs text-muted-foreground">{proposal.error}.</span>
                  <Text text={message.text} mentions={message.mentions} members={members} />
                </>
              ) : proposal ? (
                <ProposalCard key={message.text} proposalId={message.id} proposal={proposal} channel={message.channel} thread={message.thread} actions={props.work} />
              ) : row ? (
                // Clamped inside the bubble's padding, not on it: line-clamp hides only past the padding box, so the
                // sixth line would show through the bubble's bottom padding.
                <div className="line-clamp-5">
                  <Text text={message.text} mentions={message.mentions} members={members} cards={cards} blocks={message.blocks} />
                </div>
              ) : (
                <Text text={message.text} mentions={message.mentions} members={members} cards={cards} blocks={message.blocks} />
              )}
            </BubbleContent>
            {reacted && (
              <BubbleReactions align={align === 'end' ? 'start' : 'end'} className="ring-panel">
                <Reactions message={message} me={me} members={members} react={props.react} />
              </BubbleReactions>
            )}
          </Bubble>
        )}
        {mine && <Deleting message={message} task={task} open={deleting} setOpen={setDeleting} change={change!} />}
        {message.attachments.length > 0 && (
          <AttachmentGroup className={cn('mt-1 flex-wrap items-start overflow-visible', reacted && 'mt-3', align === 'end' && 'justify-end')}>
            {message.attachments.map((file) =>
              looksLikePicture(file.type) ? (
                <Attachment key={file.id} orientation="vertical" className="thumb w-[132px] max-md:w-[108px]" title={file.name}>
                  <AttachmentMedia variant="image" className="aspect-auto h-20 max-md:h-16 *:[img]:aspect-auto *:[img]:h-full">
                    <img src={fileUrl(message.id, file.id)} alt={file.name} loading="lazy" className="image-edge rounded-[inherit]" />
                  </AttachmentMedia>
                  <AttachmentTrigger aria-label={`Open ${file.name}`} onClick={(event) => { event.stopPropagation(); setViewing(pictures.indexOf(file)) }} />
                </Attachment>
              ) : (
                <Attachment key={file.id} size="xs" className="file min-w-0">
                  <AttachmentMedia><Paperclip /></AttachmentMedia>
                  <AttachmentContent>
                    <AttachmentTitle>{file.name}</AttachmentTitle>
                    <AttachmentDescription>{size(file.size)}</AttachmentDescription>
                  </AttachmentContent>
                  <AttachmentTrigger render={<a href={fileUrl(message.id, file.id)} download={file.name} aria-label={`Download ${file.name}`} onClick={(event) => event.stopPropagation()} />} />
                </Attachment>
              ),
            )}
          </AttachmentGroup>
        )}
        {(task || message.labels.ref || message.labels.project || message.labels.preview || (row && row.replies > 0)) && (
          <div className={cn('flex flex-wrap items-center gap-1.5', reacted ? 'mt-3' : 'mt-0.5', align === 'end' && 'justify-end')}>
            {message.labels.ref && <Chip className="chip state">{message.labels.ref}{message.labels.state ? ` · ${message.labels.state}` : ''}</Chip>}
            {message.labels.project && <Chip className="chip"><span>{message.labels.project}</span></Chip>}
            {task && (row?.asks ?? props.asks) ? <NeedsAnswer /> : task && <State task={task} members={members} />}
            {message.labels.preview && <Chip className="chip"><AppWindow /> <span>preview</span></Chip>}
            {row && row.replies > 0 && (
              <Chip className="chip"><MessageSquare /> <span>{row.replies} {row.replies === 1 ? 'reply' : 'replies'}{row.last && <> · {whoIs(row.last.by, members).name} <Ago at={row.last.at} /></>}</span></Chip>
            )}
          </div>
        )}
      </MessageContent>
    </>
  )
  // Drawn in place, never risen in: a list opened by a keystroke, or a send just confirmed, is there at once.
  const shape = 'msg gap-2.5 rounded-lg px-2.5 py-2'
  // A message jumped to is marked for a moment, for every reader: it is where they landed. It comes at once and fades out.
  const litMark = 'data-lit:bg-raise data-lit:duration-0'
  // ⌥-click (Alt elsewhere) marks it unread from here, as in Slack; not on a link, a button or a box, which are their own.
  const altUnread = (event: React.MouseEvent): boolean => {
    if (!event.altKey || !props.unread || message.deleted || (event.target as Element).closest('a, button, input, textarea, [role=button]:not(.row)')) return false
    event.preventDefault()
    props.unread(message)
    return true
  }
  // Beside the message, not in it: a row is a button, and its click opens the thread.
  const viewer = pictures.length > 0 && <ImageViewer message={message.id} pictures={pictures} at={viewing} onAt={setViewing} onShow={props.show && ((file) => props.show!(message.id, file))} />
  if (row)
    return (
      <>
        <MessageShape align={align} role="button" tabIndex={0} data-thread={message.id} data-lit={row.lit ? '' : undefined} aria-current={row.current ? 'true' : undefined} className={cn(shape, 'row cursor-pointer text-left transition-colors duration-100 hover:bg-muted/40 hover:duration-0 active:bg-muted/50 active:duration-0 active:delay-75', 'aria-[current=true]:bg-muted/50', litMark)} onClick={(event) => altUnread(event) || row.open()} onKeyDown={(event) => { if ((event.key === 'Enter' || event.key === ' ') && event.target === event.currentTarget) { event.preventDefault(); row.open() } }}>
          {body}
        </MessageShape>
        {viewer}
      </>
    )
  return (
    <>
      <MessageShape
        ref={self}
        align={align}
        id={message.re === null ? undefined : `m${message.id}`}
        role="article"
        data-lit={lit ? '' : undefined}
        onClick={altUnread}
        className={cn(shape, 'motion-safe:transition-colors motion-safe:duration-700', litMark, props.root && 'root mb-2 rounded-none border-b pb-4')}
      >
        {body}
      </MessageShape>
      {viewer}
    </>
  )
}
