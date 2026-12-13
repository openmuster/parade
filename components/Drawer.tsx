'use client'

import { Fragment, useEffect, useLayoutEffect, useRef } from 'react'
import { AppWindow, ChevronLeft, X } from 'lucide-react'
import type { Attachment, Message, Task } from '@openmuster/muster'
import type { Column } from '@/lib/columns'
import { focusOnOpen } from '@/lib/drawer'
import type { Asking } from '@/lib/questions'
import type { Member } from '@/lib/roster'
import type { Pending } from '@/lib/store'
import { useWorking } from '@/hooks/use-working'
import { cn } from '@/lib/utils'
import { Bubble, BubbleContent } from '@keystoneui/react/bubble'
import { Button } from '@/components/parade/button'
import { Message as MessageShape, MessageAvatar, MessageContent, MessageHeader } from '@keystoneui/react/message'
import { Spinner } from '@keystoneui/react/spinner'
import { Face, whoIsId } from './bits'
import { ConversationComposer, type Handoff } from './Conversation'
import { DayDivider, dayStarts } from './DayDivider'
import { MessageView, type Change, type Show } from './Message'
import { latestProposal } from '@/lib/proposal'
import type { ProposalActions } from './cards/ProposalCard'
import { QuestionBanner } from './Question'
import type { AgentList } from '@/hooks/use-agents'
import { TaskActions } from './TaskActions'
import { FollowToggle } from './Threads'
import { UnreadDivider } from './Unread'
import { Unsent } from './Unsent'
import { WorkingCard } from './Working'

/** Sends on their way, and those refused with Try again: under the list or the thread they were written in. */
export function PendingList(props: { pending: Pending[]; me: Member; onRetry: (entry: Pending) => void; onReply: (entry: Pending) => void; onDiscard: (entry: Pending) => void }) {
  return props.pending.map((entry) =>
    entry.error ? (
      <Unsent key={entry.key} entry={entry} onRetry={() => props.onRetry(entry)} onReply={() => props.onReply(entry)} onDiscard={() => props.onDiscard(entry)} />
    ) : (
      // The shape the message will have once the board has it, dimmed: confirmed, it takes its place without a jump.
      <MessageShape key={entry.key} align="end" aria-busy className="msg pending gap-2.5 rounded-lg px-2.5 py-2 opacity-50">
        <MessageAvatar className="self-start bg-transparent">
          <Face person={props.me} />
        </MessageAvatar>
        <MessageContent className="gap-1">
          <MessageHeader className="items-baseline gap-x-1.5 px-1 group-data-[align=end]/message:flex-row-reverse" style={{ '--name': props.me.colour ?? undefined } as React.CSSProperties}>
            <b className="text-sm font-semibold text-(--name,var(--foreground))">{props.me.name}</b>
            <span>sending…</span>
          </MessageHeader>
          <Bubble align="end" variant="outline" className="max-w-[92%]">
            <BubbleContent dir="auto" className="body prose-message max-w-prose-message">{entry.text}</BubbleContent>
          </Bubble>
        </MessageContent>
      </MessageShape>
    ),
  )
}

/**
 * A thread, open beside its channel as in Slack: the root message on top, the replies under it, and a composer of
 * its own. A labelled region, not a dialog: the channel beside it stays where it was and can still be used. The
 * page mounts it anew for each thread, so each starts at its latest reply, with the focus in its composer (on its
 * header on a touch screen or a phone, where the keyboard would cover it). × and Escape close it; on a phone,
 * where it covers the channel, the arrow at its start does.
 */
export function ThreadDrawer(props: {
  open: { message: Message; replies: Message[]; task: Task | null }
  channel: string
  cursor: number
  members: Member[]
  me: Member
  /** The question the thread's task asks you, for its banner. `canAnswer`: no answer to it is on its way. */
  asked: Asking | null
  /** `/api/agents` as the page reads it: the asker's presence, when parade doesn't start it. */
  agents: { value: AgentList | null; problem: string | null }
  canAnswer: boolean
  /** Words handed back to the composer: a refused answer, let go. */
  restore: { text: string; n: number } | null
  pending: Pending[]
  /** The reply where "New" starts, as the page's unread marks have it. */
  divider: number | null
  draft: string
  show: Show
  change: Change
  react: (id: number, emoji: string, remove: boolean) => void
  markUnread: (message: Message) => void
  /** What lead's proposal card in this thread may do. */
  work: ProposalActions
  /** Brings the thread's task under parade as a one-task work, by its text (its first message's): null while the host runs no work for this page. */
  runHere: ((text: string) => void) | null
  handoff?: Handoff
  onSend: (text: string, attachments: Attachment[]) => void
  onAnswer: (text: string) => void
  onRetry: (entry: Pending) => void
  onReply: (entry: Pending) => void
  onDiscard: (entry: Pending) => void
  onMove: (to: Column) => void
  onCancel: () => void
  onPreview?: () => void
  onClose: () => void
}) {
  const { open, members, channel } = props
  const id = open.message.id
  const working = useWorking(id)
  const self = useRef<HTMLElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  // New replies keep the reader at the bottom only if that is where they were.
  const stuck = useRef(true)
  // A link to a reply scrolls there itself (components/Message.tsx): the first pass leaves it be.
  const first = useRef(true)
  const count = open.replies.length + props.pending.length
  useLayoutEffect(() => {
    const el = scroller.current
    const linked = first.current && location.hash.startsWith('#m')
    first.current = false
    if (el && stuck.current && !linked) el.scrollTop = el.scrollHeight
  }, [count])

  useEffect(() => {
    const touch = matchMedia('(pointer: coarse)').matches
    const narrow = matchMedia('(width < 48rem)').matches
    const target = focusOnOpen(touch, narrow) === 'composer' ? self.current?.querySelector<HTMLElement>('textarea') : self.current?.querySelector<HTMLElement>('h2')
    target?.focus({ preventScroll: true })
  }, [])

  const latest = latestProposal(open.replies, props.me.id)
  const days = dayStarts([open.message, ...open.replies])
  const placeholder = props.asked && props.canAnswer ? `Answer ${whoIsId(props.asked.by, members).name}…` : 'Reply…'
  return (
    // Focusable itself (not in the tab order), so a click on a message's text keeps the focus in it, and Escape closes it.
    <aside ref={self} tabIndex={-1} className={cn('panel drawer flex min-h-0 min-w-0 flex-col overflow-hidden rounded-xl border bg-panel outline-none', 'max-md:absolute max-md:inset-0 max-md:z-10 max-md:[grid-area:2/1/3/2]')} aria-label={`Thread in #${channel}`} data-thread-open={id}>
      <div className="flex h-(--header) flex-none items-center gap-2 border-b px-3">
        <Button variant="ghost" size="icon-sm" tone="quiet" className="md:hidden" aria-label={`Back to #${channel}`} onClick={props.onClose}><ChevronLeft /></Button>
        <h2 tabIndex={-1} className="m-0 flex min-w-0 flex-1 items-baseline gap-2 text-sm outline-none">
          <span className="font-semibold">Thread</span>
          <span className="truncate font-mono text-muted-foreground">#{channel}</span>
        </h2>
        <FollowToggle thread={id} cursor={props.cursor} />
        {open.task && <TaskActions task={open.task} me={props.me.id} onMove={props.onMove} onCancel={props.onCancel} />}
        {props.onPreview && <Button variant="ghost" size="icon-sm" tone="quiet" aria-label="Show the preview" title="Show the preview" onClick={props.onPreview}><AppWindow /></Button>}
        <Button variant="ghost" size="icon-sm" tone="quiet" className="max-md:hidden" aria-label="Close the thread" title="Close (Esc)" onClick={props.onClose}><X /></Button>
      </div>
      {props.asked && open.task && <QuestionBanner task={open.task} by={props.asked.by} members={members} thread={[open.message, ...open.replies]} agents={props.agents} runHere={props.runHere && (() => props.runHere!(open.message.text))} />}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 py-3 max-md:px-1 max-md:py-2" ref={scroller} onScroll={(event) => { const el = event.currentTarget; stuck.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80 }}>
        {days.has(0) && <DayDivider at={open.message.at} />}
        <MessageView root message={open.message} task={open.task} asks={!!props.asked} members={members} me={props.me.id} show={props.show} react={(emoji, remove) => props.react(id, emoji, remove)} change={props.change} unread={props.markUnread} />
        {open.replies.map((reply, index) => (
          <Fragment key={reply.id}>
            {days.has(index + 1) && <DayDivider at={reply.at} />}
            <UnreadDivider show={reply.id === props.divider}>
              <MessageView message={reply} members={members} me={props.me.id} show={props.show} react={(emoji, remove) => props.react(reply.id, emoji, remove)} change={props.change} unread={props.markUnread} work={props.work && latest > reply.id ? { ...props.work, cantStart: 'Superseded by a newer proposal. Use the latest plan below.' } : props.work} />
            </UnreadDivider>
          </Fragment>
        ))}
        <WorkingNow working={working} members={members} scroller={scroller} stuck={stuck} />
        <PendingList pending={props.pending} me={props.me} onRetry={props.onRetry} onReply={props.onReply} onDiscard={props.onDiscard} />
      </div>
      <ConversationComposer thread={id} active={working.some(w=>w.profile==='claude')} handoff={props.handoff}
        key={`t${id}`}
        draft={props.draft}
        placeholder={placeholder}
        members={members}
        onSend={(text, attachments) => { stuck.current = true; props.onSend(text, attachments) }}
        restore={props.restore}
        answer={props.asked && props.canAnswer ? { onAnswer: (text) => { stuck.current = true; props.onAnswer(text) } } : undefined}
      />
    </aside>
  )
}

/**
 * What agents are writing on the thread, as it comes. Its own component, holding the feed itself: a streamed token
 * redraws these cards and nothing else, not the page or the thread's messages. Keeps a reader who was at the bottom
 * there as the cards grow.
 */
function WorkingNow({ working, members, scroller, stuck }: { working: ReturnType<typeof useWorking>; members: Member[]; scroller: React.RefObject<HTMLDivElement | null>; stuck: React.RefObject<boolean> }) {
  const written = working.reduce((sum, entry) => sum + entry.steps.length + entry.text.length, 0)
  useLayoutEffect(() => {
    const el = scroller.current
    if (el && stuck.current && written > 0) el.scrollTop = el.scrollHeight
  }, [written, scroller, stuck])
  return working.map((entry) => <WorkingCard key={entry.profile} working={entry} members={members} />)
}

/**
 * The drawer while its thread is read: there the moment a thread is asked for, so the channel beside it takes its
 * narrower width at the click, not a moment later when the thread lands (and moves the rows under the pointer).
 */
export function ThreadDrawerOpening({ channel, onClose }: { channel: string; onClose: () => void }) {
  return (
    <aside className={cn('panel drawer flex min-h-0 min-w-0 flex-col overflow-hidden rounded-xl border bg-panel', 'max-md:absolute max-md:inset-0 max-md:z-10 max-md:[grid-area:2/1/3/2]')} aria-label={`Opening a thread in #${channel}`} aria-busy="true">
      <div className="flex h-(--header) flex-none items-center gap-2 border-b px-3">
        <Button variant="ghost" size="icon-sm" tone="quiet" className="md:hidden" aria-label={`Back to #${channel}`} onClick={onClose}><ChevronLeft /></Button>
        <h2 className="m-0 flex min-w-0 flex-1 items-baseline gap-2 text-sm">
          <span className="font-semibold">Thread</span>
          <span className="truncate font-mono text-muted-foreground">#{channel}</span>
        </h2>
        <Button variant="ghost" size="icon-sm" tone="quiet" className="max-md:hidden" aria-label="Close the thread" title="Close (Esc)" onClick={onClose}><X /></Button>
      </div>
      <div className="flex flex-1 items-center justify-center"><Spinner className="text-muted-foreground" /></div>
    </aside>
  )
}
