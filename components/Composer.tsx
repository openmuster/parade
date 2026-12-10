'use client'

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowUp, AtSign, CornerDownLeft, Paperclip, X } from 'lucide-react'
import type { Attachment } from '@openmuster/muster'
import { Refused, store } from '@/lib/client'
import { browserStore, keepDraft, readDraft } from '@/lib/drafts'
import { FILE_MAX, FILES_PER_MESSAGE } from '@/lib/files'
import type { Member } from '@/lib/roster'
import { onMac } from '@/lib/keys'
import { handle } from '@/lib/text'
import { cn } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Face, size } from './bits'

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
 */
export function Composer(props: { placeholder: string; members: Member[]; draft: string; onSend: (text: string, attachments: Attachment[]) => void; answer?: { onAnswer: (text: string) => void }; restore?: { text: string; n: number } | null }) {
  const { members, draft } = props
  const person = members.find((member) => member.kind === 'person')!
  // The page remounts the composer for each channel and thread: what was typed there and left comes back.
  const [text, setText] = useState(() => readDraft(browserStore(), draft))
  const [files, setFiles] = useState<Attachment[]>([])
  const [storing, setStoring] = useState(0)
  const [problem, setProblem] = useState('')
  const [caret, setCaret] = useState(0)
  const [chosen, setChosen] = useState(0)
  const [shut, setShut] = useState(false)
  const [over, setOver] = useState(false)
  const area = useRef<HTMLTextAreaElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const list = useId()
  // Where the caret goes once a change this component made to the text is on screen: set in the same pass
  // as the text, so a key typed straight after lands behind it and not in the middle.
  const place = useRef<number | null>(null)

  const at = shut ? null : mentionAt(text, caret)
  // Agents first: they are who a mention is usually for.
  const options = at ? [...members].sort((a, b) => Number(a.kind === 'person') - Number(b.kind === 'person')).filter((member) => handle(member, person).slice(1).includes(at.word) || member.name.toLowerCase().includes(at.word)) : []
  const open = options.length > 0
  const active = Math.min(chosen, Math.max(0, options.length - 1))

  useLayoutEffect(() => {
    const el = area.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight}px`
    if (place.current !== null) {
      el.focus()
      el.setSelectionRange(place.current, place.current)
      place.current = null
    }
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
  useEffect(() => {
    if (!problem) return
    const timer = setTimeout(() => setProblem(''), 6000)
    return () => clearTimeout(timer)
  }, [problem])

  const pick = (member: Member) => {
    if (!at) return
    const name = `${handle(member, person)} `
    const next = text.slice(0, at.from) + name + text.slice(caret)
    place.current = at.from + name.length
    setText(next)
    setCaret(place.current)
  }

  const add = async (list: File[]) => {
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
        setProblem(error instanceof Refused ? error.message : `${file.name} couldn't be stored.`)
      } finally {
        setStoring((count) => count - 1)
      }
    }
  }

  const send = () => {
    const body = text.trim()
    if ((!body && files.length === 0) || storing > 0) return
    props.onSend(body || files.map((file) => file.name).join(', '), files)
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
    setText('')
    setCaret(0)
  }

  return (
    <div
      className={cn('composer relative mx-2.5 mb-2.5 flex-none rounded-[20px] border bg-raise px-3 pt-2.5 pb-1.5 transition-colors duration-100 focus-within:border-line-strong', props.answer && 'border-warn/40 focus-within:border-warn/70', over && 'border-primary focus-within:border-primary')}
      data-answering={props.answer ? '' : undefined}
      // Files attached, or on their way: the thread around it doesn't close on Escape (components/Keys.tsx).
      data-holding={files.length > 0 || storing > 0 ? '' : undefined}
      onDragOver={(event) => { if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); setOver(true) } }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => { event.preventDefault(); setOver(false); void add([...event.dataTransfer.files]) }}
    >
      {open && (
        // The caret's `@word` drives this list, not a field of its own, so it stays a listbox the textarea controls.
        <ul className="absolute inset-x-2 bottom-[calc(100%+6px)] z-10 m-0 list-none rounded-lg border border-line-strong bg-popover p-1 shadow-[0_12px_32px_rgb(0_0_0/0.5)] animate-rise" id={list} role="listbox" aria-label="People and agents">
          {options.map((member, index) => (
            <li key={member.id} id={`${list}-${index}`} role="option" aria-selected={index === active} className="flex cursor-pointer items-center gap-2.5 rounded-sm px-2 py-1.5 aria-selected:bg-accent" onMouseEnter={() => setChosen(index)} onMouseDown={(event) => { event.preventDefault(); pick(member) }}>
              <Face person={member} />
              <span>{member.name}</span>
              <small className="ml-auto font-mono text-xs text-muted-foreground">{handle(member, person)}</small>
            </li>
          ))}
        </ul>
      )}
      {files.length > 0 && (
        <div className="drafts mb-2 flex flex-wrap gap-1.5">
          {files.map((file) => (
            <Badge key={file.id} variant="chip" className="chip pr-1">
              <Paperclip /> <span>{file.name}</span> · {size(file.size)}
              <Button variant="ghost" size="icon-xs" className="size-4 rounded-full" aria-label={`Remove ${file.name}`} onClick={() => setFiles((held) => held.filter((entry) => entry.id !== file.id))}><X /></Button>
            </Badge>
          ))}
        </div>
      )}
      <textarea
        ref={area}
        rows={1}
        className="block max-h-[40dvh] min-h-[26px] w-full resize-none border-0 bg-transparent p-0 text-field leading-[1.45] outline-none placeholder:text-faint"
        value={text}
        placeholder={props.placeholder}
        aria-label={props.placeholder}
        role="combobox"
        aria-expanded={open}
        aria-controls={open ? list : undefined}
        aria-activedescendant={open ? `${list}-${active}` : undefined}
        aria-autocomplete="list"
        onChange={(event) => { setText(event.target.value); setCaret(event.target.selectionStart); setShut(false); setChosen(0) }}
        onSelect={(event) => setCaret(event.currentTarget.selectionStart)}
        onPaste={(event) => {
          const pasted = [...event.clipboardData.files]
          if (pasted.length > 0) {
            event.preventDefault()
            void add(pasted)
          }
        }}
        onKeyDown={(event) => {
          if (open) {
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault()
              setChosen((active + (event.key === 'ArrowDown' ? 1 : options.length - 1)) % options.length)
              return
            }
            if (event.key === 'Enter' || event.key === 'Tab') {
              event.preventDefault()
              pick(options[active]!)
              return
            }
            if (event.key === 'Escape') {
              event.preventDefault()
              setShut(true)
              return
            }
          }
          if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault()
            if (event.metaKey || event.ctrlKey) {
              if (props.answer) answer()
            } else send()
          }
        }}
      />
      <div className="-ml-1.5 mt-1.5 flex items-center gap-1">
        <input ref={input} type="file" multiple hidden onChange={(event) => { void add([...(event.target.files ?? [])]); event.target.value = '' }} />
        <Button variant="ghost" size="icon-sm" className="rounded-full text-muted-foreground" aria-label="Attach a file" onClick={() => input.current?.click()}><Paperclip /></Button>
        <Button
          variant="ghost"
          size="icon-sm"
          className="rounded-full text-muted-foreground"
          aria-label="Mention someone"
          onClick={() => {
            const el = area.current
            if (!el) return
            const from = el.selectionStart
            const gap = from > 0 && !/\s/.test(text[from - 1]!) ? ' ' : ''
            place.current = from + gap.length + 1
            setText(text.slice(0, from) + gap + '@' + text.slice(from))
            setCaret(place.current)
            setShut(false)
          }}
        ><AtSign /></Button>
        <span className="min-w-0 flex-1 truncate pl-1 text-xs text-warn" role="status">{problem || (storing > 0 ? 'storing…' : '')}</span>
        {props.answer ? (
          <>
            <Button variant="ghost" size="icon-sm" className="rounded-full text-muted-foreground disabled:opacity-30" aria-label="Reply only" title="Reply without unblocking the task (Enter)" aria-keyshortcuts="Enter" disabled={(!text.trim() && files.length === 0) || storing > 0} onClick={send}><ArrowUp strokeWidth={2.5} /></Button>
            <Button
              size="sm"
              className="answer rounded-full active:scale-[0.96] disabled:opacity-30"
              title={files.length > 0 ? 'An answer carries no files: reply with them first, then answer' : 'Reply and unblock the task, in one write'}
              aria-keyshortcuts={mac ? 'Meta+Enter' : 'Control+Enter'}
              disabled={!text.trim() || !answerable}
              onClick={answer}
            >
              Answer and unblock <kbd className="font-sans text-xs opacity-80" aria-hidden>{mac ? '⌘' : 'Ctrl+'}<CornerDownLeft className="inline size-3" /></kbd>
            </Button>
          </>
        ) : (
          <Button size="icon" className="rounded-full active:scale-[0.92] disabled:opacity-30" aria-label="Send" disabled={(!text.trim() && files.length === 0) || storing > 0} onClick={send}><ArrowUp strokeWidth={2.5} /></Button>
        )}
      </div>
    </div>
  )
}
