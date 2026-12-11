'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Button } from '@/components/parade/button'
import { Textarea } from '@keystoneui/react/textarea'
import { cn } from '@/lib/utils'
import type { WorkSummary, WorkTaskState } from '@/lib/work-state'
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@keystoneui/react/empty'
import { Spinner } from '@keystoneui/react/spinner'
import { STATE_NAMES, StateDot, WorkTaskCard, type WorkActions } from './cards/WorkTaskCard'

/** What every action says while no host runs work. */
export const HOST_DOWN = 'parade’s host isn’t running: nothing starts or stops, and actions are off until it is back (pnpm dev).'

/**
 * A work's Board (spec section 7), beside its work thread: its tasks, each in its state with its one main action, read
 * from GET /api/jobs, which takes them from the job's record and the board, never from the channel's other tasks.
 * Over them, one line that always keeps its room: the host running the work, or a banner when it isn't.
 */
/** The states a task turning into is said aloud: the ones that want the owner. */
const ANNOUNCED: ReadonlySet<WorkTaskState> = new Set(['needs', 'checkFailed', 'stopped'])

/** What changed for the owner since the last read, in a sentence: a task that now needs them, failed or stopped. */
function useAnnounce(work: WorkSummary | null): string {
  const was = useRef<{ id: string; states: Map<number, WorkTaskState> } | null>(null)
  const [said, setSaid] = useState('')
  useEffect(() => {
    if (!work) return
    const before = was.current?.id === work.id ? was.current.states : null
    was.current = { id: work.id, states: new Map(work.tasks.map((task) => [task.id, task.state])) }
    // The first read of a work says nothing: only a change is news.
    if (!before) return
    const turned = work.tasks.filter((task) => ANNOUNCED.has(task.state) && before.get(task.id) !== task.state)
    if (turned.length > 0) setSaid(turned.map((task) => `#${task.id} ${task.title}: ${STATE_NAMES[task.state]}`).join('. '))
  }, [work])
  return said
}

export function WorkView(props: { id: string; work: WorkSummary | null; loaded: boolean; hostDown: boolean; actions: Omit<WorkActions, 'off'>; live?: ReactNode }) {
  const { work } = props
  const off = props.hostDown ? HOST_DOWN : null
  const said = useAnnounce(work)
  return (
    <section className="panel flex min-h-0 min-w-0 flex-col overflow-hidden rounded-xl border bg-panel" aria-label="Work">
      <div className="flex h-(--header) flex-none items-center gap-2 border-b px-3">
        {/* The dot and the state keep their room before the work is read, so the title doesn't move when they come. */}
        <span className="flex size-2 flex-none items-center">{work && <StateDot state={work.state} title />}</span>
        <h2 className="m-0 min-w-0 flex-1 truncate text-sm font-semibold" title={work?.title}>{work?.title ?? 'Work'}</h2>
        <span className="w-24 flex-none text-end text-xs text-muted-foreground">{work ? STATE_NAMES[work.state] : ''}</span>
        {props.live}
      </div>
      {/* One line, always there, so the cards never move when the host comes or goes. */}
      {/* Said once, when the host goes: the line below stays a status, there either way. */}
      <div role="alert" className="sr-only">{props.hostDown ? HOST_DOWN : ''}</div>
      <div data-announce role="status" aria-live="polite" className="sr-only">{said}</div>
      <div
        role="status"
        className={cn('host flex h-12 flex-none items-center border-b px-3 text-xs text-pretty', props.hostDown ? 'border-warn/40 bg-warn/[0.06] text-warn' : 'text-muted-foreground')}
        data-host={props.hostDown ? 'down' : 'up'}
      >
        <span className="line-clamp-2" title={props.hostDown ? HOST_DOWN : undefined}>{props.hostDown ? HOST_DOWN : work ? `#${work.channel} · ${work.tasks.length === 1 ? '1 task' : `${work.tasks.length} tasks`} · parade’s host runs it` : ''}</span>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-2.5">
        {!props.loaded ? (
          <Empty><EmptyHeader><Spinner className="text-muted-foreground" /><EmptyDescription>Reading the work…</EmptyDescription></EmptyHeader></Empty>
        ) : !work ? (
          <Empty><EmptyHeader><EmptyTitle>No such work here</EmptyTitle><EmptyDescription>It may be on another board, or the page doesn&rsquo;t have parade&rsquo;s key.</EmptyDescription></EmptyHeader></Empty>
        ) : (
          <>
            <ol className="m-0 flex list-none flex-col gap-2 p-0" aria-label={`Tasks of ${work.title}`}>
              {work.tasks.map((task) => <WorkTaskCard key={task.id} work={work} task={task} actions={{ ...props.actions, off }} />)}
            </ol>
            {work.add && <AddTask key={work.id} work={work} act={props.actions.act} disabled={!!off} />}
          </>
        )}
      </div>
    </section>
  )
}

/** The work thread's side when the work has none (started from New work straight to Start): where to find its words. */
export function NoWorkThread({ channel, onChannel }: { channel: string; onChannel: () => void }) {
  return (
    <section className="panel flex min-h-0 min-w-0 flex-col overflow-hidden rounded-xl border bg-panel" aria-label="Work thread">
      <Empty>
        <EmptyHeader>
          <EmptyTitle>No work thread</EmptyTitle>
          <EmptyDescription>This work was started without asking lead, so it has no thread of its own. Its tasks talk in their own threads, in #{channel}.</EmptyDescription>
        </EmptyHeader>
        <button type="button" className="text-sm text-link underline pointer-coarse:min-h-(--tap)" onClick={onChannel}>Open #{channel}</button>
      </Empty>
    </section>
  )
}

function AddTask({ work, act, disabled }: { work: WorkSummary; act: WorkActions['act']; disabled: boolean }) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const add = work.add
  if (!add) return null
  return (
    <form className="mt-3 grid gap-2" onSubmit={async event => {
      event.preventDefault()
      if (busy || disabled || !text.trim()) return
      setBusy(true)
      try {
        if (await act({ do: 'jobAdd', job: work.id, count: work.tasks.length, text })) setText('')
      } finally {
        setBusy(false)
      }
    }}>
      <Textarea aria-label="New task" placeholder="Add a task to this work" dir="auto" disabled={busy || disabled} value={text} onChange={event => setText(event.target.value)} />
      {text.trim() && <>
        <p className="text-xs text-muted-foreground">Runs as {add.worker} in the same sandbox for up to {add.timeout} without a check. The run can spend up to ${add.budget} within the remaining channel budget.</p>
        {add.brief && <details className="text-xs"><summary>Shared brief</summary><p dir="auto" className="whitespace-pre-wrap wrap-anywhere">{add.brief}</p></details>}
        <Button type="submit" className="justify-self-start" disabled={busy || disabled} isLoading={busy}>Add task</Button>
      </>}
    </form>
  )
}
