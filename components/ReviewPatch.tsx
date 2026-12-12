'use client'
import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { Button } from './parade/button'
import { changedTokens, layout, parseLines, type Kind, type Line } from '@/lib/patch-lines'
import { cn } from '@/lib/utils'
import type { JobDiff } from '@/lib/job-diff'
import { write } from '@/lib/client'

export type Note = { path: string; side: string; start: number; end: number; text: string; tip: string; selected: boolean }
const LOOK: Record<Kind, string> = {
  header: 'font-semibold text-foreground',
  hunk: 'text-muted-foreground',
  added: 'bg-success/10 text-success-text',
  removed: 'bg-destructive/10 text-destructive',
  context: 'text-foreground/85',
}

export function PatchLines({
  lines,
  notes = [],
  split,
  wrap,
  path,
  add,
}: {
  notes?: Note[]
  lines: string[]
  split: boolean
  wrap: boolean
  path: string
  add?: (note: Omit<Note, 'tip' | 'selected'>) => void
}) {
  const [limit, setLimit] = useState(160)
  const [range, setRange] = useState<{ side: string; start: number; end: number }>()
  const [text, setText] = useState('')
  const more = useRef<HTMLDivElement>(null)
  const { headers, parsed } = useMemo(() => {
    const all = parseLines(lines)
    const first = all.findIndex(line => line.kind === 'hunk')
    return first > 0 ? { headers: all.slice(0, first), parsed: all.slice(first) } : { headers: [], parsed: all }
  }, [lines])
  const paired = useMemo(() => layout(parsed, true), [parsed])
  const rows = useMemo(() => (split ? paired : layout(parsed, false)), [split, paired, parsed])
  const words = useMemo(() => {
    const result = new Map<Line, { text: string; changed: boolean }[]>()
    for (const [a, b] of paired.slice(0, limit)) {
      if (a?.kind !== 'removed' || b?.kind !== 'added' || a.text.length + b.text.length > 1500) continue
      const pair = changedTokens(a.text.slice(1), b.text.slice(1))
      if (pair) {
        result.set(a, pair[0])
        result.set(b, pair[1])
      }
    }
    return result
  }, [paired, limit])
  useEffect(() => {
    if (!more.current) return
    const observer = new IntersectionObserver((entries) => {
      if (entries[0]?.isIntersecting) setLimit((n) => n + 160)
    }, { root: more.current.parentElement, rootMargin: "0px 0px 160px" })
    observer.observe(more.current)
    return () => observer.disconnect()
  }, [limit, rows.length])
  return (
    <>
      <div
        tabIndex={0}
        aria-label={'The patch of ' + path}
        className="patch max-h-[50dvh] overflow-auto overscroll-contain border-t bg-panel py-1 font-mono text-xs leading-relaxed"
      >
        {!!headers.length && (
          <details className="px-2 text-muted-foreground">
            <summary className="cursor-pointer text-xs">Git headers</summary>
            {headers.map((line, i) => <span className="block whitespace-pre-wrap break-all" data-line="header" key={i}>{line.text}</span>)}
          </details>
        )}
        {rows.slice(0, limit).map((cells, i) => {
          const atLine = (side: string, n: number) =>
            cells.some(
              (cell, j) =>
                cell && (side === 'old' ? cell.left : cell.right) === n && (cells.length === 1 || j === (side === 'old' ? 0 : 1)),
            )
          const editing = range && atLine(range.side, range.end)
          return (
            <Fragment key={i}>
              <div className={cn(cells.length === 2 && 'grid grid-cols-2 divide-x')} key={i}>
                {cells.map((line, j) => {
                  if (!line) return <div key={j} />
                  const old = cells.length === 2 ? j === 0 : line.kind === 'removed'
                  const side = old ? 'old' : 'new',
                    n = old ? line.left : line.right
                  const selected = range && range.side === side && n && n >= range.start && n <= range.end
                  return (
                    <div key={j} className={cn('flex min-w-0', add && 'pointer-coarse:items-center', LOOK[line.kind], selected && 'bg-muted ring-1 ring-inset ring-border')}>
                      {n !== undefined && (
                        <button
                          type="button"
                          disabled={!add}
                          aria-label={'Comment on ' + side + ' line ' + n}
                          title="Select a line. Shift-click to extend."
                          className="w-12 shrink-0 pr-2 text-right pointer-coarse:enabled:min-h-(--tap) text-muted-foreground tabular-nums enabled:hover:bg-muted enabled:hover:text-foreground"
                          onClick={(e) => {
                            const anchor = e.shiftKey && range?.side === side ? range.start : n
                            setRange({ side, start: Math.min(anchor, n), end: Math.max(anchor, n) })
                          }}
                        >
                          {n}
                        </button>
                      )}
                      <span
                        data-line={line.kind}
                        className={cn(
                          'flex-1 px-2',
                          wrap ? 'whitespace-pre-wrap break-all' : cells.length === 2 ? 'overflow-x-auto whitespace-pre' : 'whitespace-pre',
                        )}
                      >
                        {line.kind === 'header' || line.kind === 'hunk' ? line.text : <Code line={line} words={words.get(line)} />}
                      </span>
                    </div>
                  )
                })}
              </div>
              {notes
                .filter((note) => atLine(note.side, note.end))
                .map((note, k) => (
                  <p
                    key={k}
                    className="mx-2 my-1 whitespace-pre-wrap rounded-md border bg-muted p-2 font-sans text-foreground [overflow-wrap:anywhere]"
                  >
                    Draft · {note.text}
                  </p>
                ))}
              {editing && range && add && (
                <form
                  className="grid gap-2 border-t p-2 text-xs"
                  onSubmit={(e) => {
                    e.preventDefault()
                    if (text.trim()) {
                      add({ ...range, path, text: text.trim() })
                      setText('')
                      setRange(undefined)
                    }
                  }}
                >
                  <label>
                    {range.side} lines {range.start}–{range.end} · Shift-click another line to extend
                    <textarea
                      autoFocus
                      className="mt-1 block w-full rounded-md border bg-input-bg p-2 text-sm"
                      aria-label="Review comment"
                      value={text}
                      maxLength={1500}
                      onChange={(e) => setText(e.target.value)}
                    />
                  </label>
                  <div className="flex gap-2">
                    <Button size="sm" type="submit" disabled={!text.trim()}>
                      Add comment
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      type="button"
                      onClick={() => {
                        setRange(undefined)
                        setText('')
                      }}
                    >
                      Cancel
                    </Button>
                  </div>
                </form>
              )}
            </Fragment>
          )
        })}
        {limit < rows.length && (
          <div ref={more}>
            <Button size="xs" variant="ghost" onClick={() => setLimit((n) => n + 160)}>
              More lines
            </Button>
          </div>
        )}
      </div>
    </>
  )
}

export function useNotes(job: string, task: number) {
  const storage = 'parade-review-' + job + '-' + task
  const [notes, setNotes] = useState<Note[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(storage) || '[]')
    } catch {
      return []
    }
  })
  useEffect(() => {
    try {
      localStorage.setItem(storage, JSON.stringify(notes))
    } catch {}
  }, [storage, notes])
  // A successful submission closes the pane before the persistence effect can run.
  const forgetSent = (sent: Note[]) => {
    const remaining = notes.filter(n => !sent.includes(n))
    try { localStorage.setItem(storage, JSON.stringify(remaining)) } catch {}
    setNotes(remaining)
  }
  return { notes, setNotes, forgetSent }
}

export function Feedback({
  forgetSent,
  id,
  busy,
  setBusy,
  context,
  job,
  task,
  diff,
  asked,
  notes,
  setNotes,
  close,
  revise,
}: {
  id: string
  busy: boolean
  setBusy: (busy: boolean) => void
  context: number
  job: string
  task: number
  diff: JobDiff
  asked?: number
  close: () => void
  revise?: (task: number, repo: string, base: string, tip: string, feedback?: string) => void
} & ReturnType<typeof useNotes>) {
  const [error, setError] = useState('')
  const selected = notes.filter((n) => n.selected && n.tip === diff.tip)
  const send = async () => {
    if (!selected.length || busy || diff.moved || (diff.preview && !asked)) return
    setBusy(true)
    try {
      const payload = { job, context, task, tip: diff.tip, base: diff.base, asked, notes: selected }
      const { text } = await write<{ text: string }>('/api/jobs/feedback', payload)
      forgetSent(selected)
      close()
      if (diff.review?.ref) revise?.(task, diff.review.repo, diff.review.ref, diff.tip, text)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  if (!notes.length) return null
  return (
    <form
      id={id}
      onSubmit={(e) => {
        e.preventDefault()
        void send()
      }}
      className="space-y-2 rounded-lg border p-3 text-xs"
      aria-label="Review comments"
    >
      {notes.map((n, i) => (
        <div key={i} className="flex items-start gap-2">
          <label className="min-w-0 flex-1 break-words">
            <input
              type="checkbox"
              disabled={busy || n.tip !== diff.tip}
              checked={n.selected && n.tip === diff.tip}
              onChange={() => setNotes((old) => old.map((v, k) => (k === i ? { ...v, selected: !v.selected } : v)))}
            />{' '}
            {n.path} · {n.side} {n.start}–{n.end} {n.tip !== diff.tip && '· Outdated'}
            <p className="whitespace-pre-wrap">{n.text}</p>
          </label>
          <Button type="button" size="xs" variant="ghost" disabled={busy} onClick={() => setNotes((old) => old.filter((_, k) => k !== i))}>
            Remove
          </Button>
        </div>
      ))}
      <p className="text-muted-foreground">
        {diff.preview
          ? 'Resumes this worker for changes and asks for a fresh review.'
          : 'Posts one request to the task and prepares a revision for you to start.'}
      </p>
      {!diff.preview && (
        <Button type="submit" size="sm" disabled={busy || !selected.length || !!diff.moved}>
          Send and draft revision ({selected.length})
        </Button>
      )}
      {error && <p role="alert">{error}</p>}
    </form>
  )
}

// Keep rendering synchronous and bounded even for generated files and long lines.
function Code({ line, words }: { line: Line; words?: { text: string; changed: boolean }[] }) {
  if (line.text.length > 1500) return line.text
  const code = line.text.slice(1)
  const parts =
    words ?? (code.match(/\/\/.*|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[\w$]+|\s+|./g) ?? []).map((text) => ({ text, changed: false }))
  return (
    <>
      {line.text[0]}
      {parts.map(({ text, changed }, i) => {
        const color =
          /^(const|let|var|function|return|class|async|await|import|from|export|default|if|else|for|in|def|fn|type|interface|new|throw|extends|public|private|enum|package|func)$/.test(
            text,
          )
            ? 'text-violet-400'
            : /^["']/.test(text)
              ? 'text-teal-500'
              : /^(true|false|null|undefined|[0-9]+)$/.test(text)
                ? 'text-sky-500'
                : text.startsWith('//')
                  ? 'text-muted-foreground'
                  : ''
        return changed ? (
          <mark key={i} className={cn('rounded-sm text-inherit', line.kind === 'added' ? 'bg-success/30' : 'bg-destructive/30')}>
            {text}
          </mark>
        ) : color ? (
          <span key={i} className={color}>
            {text}
          </span>
        ) : (
          text
        )
      })}
    </>
  )
}
