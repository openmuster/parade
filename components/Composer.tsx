'use client'

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowUp, AtSign, ListPlus, CornerDownLeft, Paperclip, X } from 'lucide-react'
import type { Attachment } from '@openmuster/muster'
import { Refused, store } from '@/lib/client'
import { browserStore, keepDraft, readDraft } from '@/lib/drafts'
import { FILE_MAX, FILES_PER_MESSAGE } from '@/lib/files'
import type { Member } from '@/lib/roster'
import { composing, onMac, phone } from '@/lib/keys'
import { handle } from '@/lib/text'
import { cn } from '@/lib/utils'
import { Button } from '@/components/parade/button'
import { Combobox, ComboboxContent, ComboboxInput, ComboboxItem, ComboboxList } from '@keystoneui/react/combobox'
import { InputGroupTextarea } from '@keystoneui/react/input-group'
import { Kbd } from '@keystoneui/react/kbd'
import { caretPoint } from '@/components/kit/mention'
import { Face, size } from './bits'
import { Chip } from '@/components/parade/chip'

const NO_FILES_IN_ANSWER = 'Send files as a reply before answering.'

/** The `@word` the caret is at the end of, and where it starts: what the picker completes. */
export function mentionAt(text: string, caret: number): { from: number; word: string } | null {
  const match = /(^|[\s(])@([\w/.-]*)$/.exec(text.slice(0, caret))
  return match ? { from: caret - match[2]!.length - 1, word: match[2]!.toLowerCase() } : null
}

/**
 * Where you write. Enter sends, everywhere: a reply, never more. In a thread whose task asks you something
 * (`answer`), ⌘Enter (Ctrl+Enter off a Mac), or Answer and unblock, replies and unblocks the task in one write,
 * so text typed before the question came in is never sent as an answer by the key it was going to be sent with.
 * An answer carries no files. `restore`: words handed back (a refused answer, let go), put after what is there.
 *
 * An `@` opens Keystone's Combobox "Mentions" list at the `@`: Enter, Tab or a click puts the handle in the text,
 * and Escape closes it and keeps what was typed.
 */
export function Composer(props: { sendPending?: boolean; textOnly?:boolean; hidden?: boolean; onWork?: () => void; placeholder: string; members: Member[]; draft: string; onSend: (text: string, attachments: Attachment[]) => void; answer?: { onAnswer: (text: string) => void }; restore?: { text: string; n: number } | null }) {
  const { members, draft } = props
  const person = members.find((member) => member.kind === 'person')!
  // The page remounts the composer for each channel and thread: what was typed there and left comes back.
  const [text, setText] = useState(() => readDraft(browserStore(), draft))
  const [files, setFiles] = useState<Attachment[]>([])
  const [storing, setStoring] = useState(0)
  const [problem, setProblem] = useState('')
  const [caret, setCaret] = useState(0)
  const [shut, setShut] = useState(false)
  const [over, setOver] = useState(false)
  const area = useRef<HTMLTextAreaElement>(null)
  const wasHidden = useRef(false)
  useLayoutEffect(() => {
    if (wasHidden.current && !props.hidden && !matchMedia('(pointer: coarse)').matches) {
      area.current?.focus({ preventScroll: true })
    }
    wasHidden.current = !!props.hidden
  }, [props.hidden])
  const input = useRef<HTMLInputElement>(null)
  // Where the list opens: a mark at the `@` (components/kit/mention.tsx), and the member the keys are on.
  const marker = useRef<HTMLSpanElement>(null)
  const highlighted = useRef<Member | undefined>(undefined)
  const [point, setPoint] = useState({ height: 0, left: 0, top: 0 })
  // Where the caret goes once a change this component made to the text is on screen: set in the same pass
  // as the text, so a key typed straight after lands behind it and not in the middle.
  const place = useRef<number | null>(null)

  const at = shut ? null : mentionAt(text, caret)
  // Agents first: they are who a mention is usually for.
  const options = at ? [...members].sort((a, b) => Number(a.kind === 'person') - Number(b.kind === 'person')).filter((member) => handle(member, person).slice(1).includes(at.word) || member.name.toLowerCase().includes(at.word)) : []
  const open = options.length > 0
  const from = at?.from ?? null
  useLayoutEffect(() => {
    if (from !== null && area.current) setPoint(caretPoint(area.current, from))
  }, [from])

  useLayoutEffect(() => {
    const el = area.current
    if (!el || place.current === null) return
    el.focus()
    el.setSelectionRange(place.current, place.current)
    place.current = null
  }, [text])
  const restored = useRef(props.restore?.n ?? 0)
  useEffect(() => {
    const back = props.restore
    if (!back || back.n === restored.current) return
    restored.current = back.n
    setText((now) => (now.trim() ? `${now.trimEnd()}\n${back.text}` : back.text))
    area.current?.focus()
  }, [props.restore])
  const mac = useMemo(() => (typeof navigator === 'undefined' ? true : onMac()), [])
  // Every change is kept as it is made, and sending empties it: a tab closed mid-sentence loses nothing.
  useEffect(() => keepDraft(browserStore(), draft, text), [draft, text])
  // A problem stays until the next thing you do here (typing, adding a file, sending): not on a timer that runs out unread.

  const pick = (member: Member) => {
    if (!at) return
    const name = `${handle(member, person)} `
    const next = text.slice(0, at.from) + name + text.slice(caret)
    place.current = at.from + name.length
    setText(next)
    setCaret(place.current)
  }

  const add = async (list: File[]) => {
    setProblem('')
    for (const file of list) {
      if (files.length + storing >= FILES_PER_MESSAGE) return setProblem(`A message carries at most ${FILES_PER_MESSAGE} files.`)
      if (file.size > FILE_MAX) {
        setProblem(`${file.name} is over 25 MB.`)
        continue
      }
      setStoring((count) => count + 1)
      try {
        const stored = await store<Attachment>(file)
        setFiles((held) => (held.some((entry) => entry.id === stored.id) || held.length >= FILES_PER_MESSAGE ? held : [...held, stored]))
      } catch (error) {
        setProblem(error instanceof Refused ? error.message : `${file.name} couldn’t be stored.`)
      } finally {
        setStoring((count) => count - 1)
      }
    }
  }

  const send = () => {
    const body = text.trim()
    if (props.sendPending || (!body && files.length === 0) || storing > 0) return
    if(props.textOnly && files.length){setProblem('Queued messages are text only. Remove attachments to send.');return}
    props.onSend(body || files.map((file) => file.name).join(', '), files)
    setProblem('')
    setText('')
    setFiles([])
    setCaret(0)
  }
  // An answer is words only: muster's answer carries no files.
  const answerable = !!props.answer && files.length === 0 && storing === 0
  const answer = () => {
    const body = text.trim()
    if (!body || !answerable) return
    props.answer!.onAnswer(body)
    setProblem('')
    setText('')
    setCaret(0)
  }
  const empty = props.sendPending || (!text.trim() && files.length === 0) || storing > 0

  return (
    <div
      className={cn(
        'composer relative mx-(--composer-gap) mb-(--composer-gap) flex flex-none flex-col rounded-composer border bg-input-bg shadow-xs transition-[border-color,box-shadow] duration-(--duration-fast) ease-(--ease-ks-out) focus-within:border-foreground/50',
        props.hidden && 'hidden',
        props.answer && 'border-warning/50 focus-within:border-warning focus-within:ring-warning',
        over && 'border-ring ring-1 ring-ring ring-inset',
      )}
      data-answering={props.answer ? '' : undefined}
      // Files attached, or on their way: the thread around it doesn't close on Escape (components/Keys.tsx).
      data-holding={files.length > 0 || storing > 0 ? '' : undefined}
      onDragOver={(event) => { if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); setOver(true) } }}
      // Crossing into a child is not leaving: only a pointer that has left the box takes the mark away.
      onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false) }}
      onDrop={(event) => { event.preventDefault(); setOver(false); void add([...event.dataTransfer.files]) }}
    >
      {files.length > 0 && (
        <div className="drafts flex max-h-[20dvh] flex-wrap gap-1.5 overflow-y-auto overscroll-contain px-2.5 pt-2.5 [scrollbar-width:thin]">
          {files.map((file) => (
            <Chip key={file.id} className="chip min-w-0 pr-0">
              <Paperclip /> <span title={file.name}>{file.name}</span> · {size(file.size)}
              <Button variant="ghost" size="icon" shape="pill" aria-label={`Remove ${file.name}`} onClick={() => { setProblem(''); setFiles((held) => held.filter((entry) => entry.id !== file.id)) }}><X /></Button>
            </Chip>
          ))}
        </div>
      )}
      <Combobox
        autoHighlight
        filter={null}
        inputValue={text}
        items={options}
        itemToStringLabel={(member: Member) => handle(member, person)}
        open={open}
        value={null}
        onInputValueChange={(next, { reason }) => {
          // Only typing changes the text: a pick inserts in onValueChange, and closing the list leaves it.
          if (reason !== 'input-change') return
          setText(next)
          setCaret(area.current?.selectionStart ?? next.length)
          setShut(false)
          setProblem('')
        }}
        onItemHighlighted={(member) => { highlighted.current = member as Member | undefined }}
        onOpenChange={(now) => { if (!now) setShut(true) }}
        onValueChange={(member) => { if (member) pick(member as Member) }}
      >
        <ComboboxInput
          showTrigger={false}
          className="w-full rounded-none border-0 bg-transparent shadow-none has-[[data-slot=input-group-control]:focus]:ring-0"
          // A textarea that drives a list stays a combobox while the list is shut, as it was: Base UI only names it so open.
          role="combobox"
          aria-expanded={open}
          aria-label={props.placeholder}
          placeholder={props.placeholder}
          // The keyboard's return key says what Enter does: sends, but on a phone writes a new line (see onKeyDown).
          enterKeyHint="send"
          onFocus={(event) => { event.currentTarget.enterKeyHint = phone() ? 'enter' : 'send' }}
          render={<InputGroupTextarea ref={area} rows={1} className="max-h-[40dvh] min-h-9 px-3 pt-2.5 pb-1 text-field leading-[1.45] placeholder:text-faint md:pt-2.5 pointer-fine:text-sm" />}
          onSelect={(event) => setCaret(event.currentTarget.selectionStart ?? 0)}
          onPaste={(event) => {
            const pasted = [...event.clipboardData.files]
            if (pasted.length > 0) {
              event.preventDefault()
              void add(pasted)
            }
          }}
          onKeyDown={(event) => {
            // A key that ends or drops a word in an input method is that method's: not a pick, a close or a send.
            if (composing(event.nativeEvent)) return
            if (open) {
              // The list has the keys: Enter picks (Combobox), Tab picks too, as in chat apps, and Escape closes it
              // and keeps the text, without closing the thread around it.
              if (event.key === 'Tab' && !event.shiftKey && highlighted.current) {
                event.preventDefault()
                pick(highlighted.current)
              }
              if (event.key === 'Escape') {
                event.preventDefault()
                event.stopPropagation()
                setShut(true)
              }
              return
            }
            // On a phone there is no Shift for a new line: Enter writes one, and the send button sends.
            if (event.key === 'Enter' && !event.shiftKey && (event.metaKey || event.ctrlKey || !phone())) {
              event.preventDefault()
              if (event.metaKey || event.ctrlKey) {
                if (props.answer) answer()
              } else send()
            }
          }}
        />
        <span aria-hidden className="pointer-events-none absolute w-px" ref={marker} style={{ height: point.height, left: point.left, top: point.top }} />
        <ComboboxContent anchor={marker} side="top" className="w-72" aria-label="People and agents">
          <ComboboxList>
            {(member: Member) => (
              <ComboboxItem key={member.id} value={member} className="h-auto py-1.5">
                <span className="flex min-w-0 flex-1 items-center gap-2">
                  <Face person={member} />
                  <span className="min-w-0 flex-1 truncate">{member.name}</span>
                  <span className="shrink-0 font-mono text-xs text-muted-foreground">{handle(member, person)}</span>
                </span>
              </ComboboxItem>
            )}
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
      {/* What went wrong, or why Answer is off: on a line of its own, so a phone has room for it beside nothing, and not only in a title. Empty, it takes no room. */}
      <p className="line-clamp-2 px-3 text-xs text-warn" role="status" title={problem || undefined}>{problem || (storing > 0 ? 'Storing…' : props.answer && files.length > 0 ? NO_FILES_IN_ANSWER : '')}</p>
      <div className="flex flex-wrap items-center px-1 pb-1">
        <input ref={input} type="file" multiple hidden onChange={(event) => { void add([...(event.target.files ?? [])]); event.target.value = '' }} />
        <Button variant="ghost" shape="pill" size="icon" tone="quiet" disabled={props.textOnly} aria-label="Attach a file" title="Attach a file" onClick={() => input.current?.click()}><Paperclip /></Button>
        <Button
          variant="ghost"
          shape="pill" size="icon"
          tone="quiet"
          aria-label="Mention someone" title="Mention someone (@)"
          onClick={() => {
            const el = area.current
            if (!el) return
            const at = el.selectionStart
            const gap = at > 0 && !/\s/.test(text[at - 1]!) ? ' ' : ''
            place.current = at + gap.length + 1
            setText(text.slice(0, at) + gap + '@' + text.slice(at))
            setCaret(place.current)
            setShut(false)
          }}
        ><AtSign /></Button>
        {props.onWork && (
          <Button variant="ghost" size="sm" tone="quiet" aria-label="Compose work" title="Create a task, agent run, swarm or goal" onClick={props.onWork}>
            <ListPlus aria-hidden />Work
          </Button>
        )}
        <span className="flex-1" />
        {props.answer ? (
          <>
            <Button variant="ghost" shape="pill" size="icon" tone="quiet" aria-label="Reply only" title="Reply without unblocking the task (Enter)" aria-keyshortcuts="Enter" disabled={empty} onClick={send}><ArrowUp /></Button>
            <Button
              className="answer"
              title={files.length > 0 ? NO_FILES_IN_ANSWER : 'Reply and unblock the task, in one write'}
              aria-keyshortcuts={mac ? 'Meta+Enter' : 'Control+Enter'}
              disabled={!text.trim() || !answerable}
              onClick={answer}
            >
              Answer and unblock <Kbd aria-hidden className="max-md:hidden bg-primary-foreground/15 text-primary-foreground">{mac ? '⌘' : 'Ctrl'}<CornerDownLeft /></Kbd>
            </Button>
          </>
        ) : (
          <Button shape="pill" size="icon" aria-label="Send" title="Send" disabled={empty} onClick={send}><ArrowUp /></Button>
        )}
      </div>
    </div>
  )
}
