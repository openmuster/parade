'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Button } from './parade/button'
import { useElapsed } from '@/hooks/use-working'
import { cn } from '@/lib/utils'
import type { WorkSummary, WorkTaskState } from '@/lib/work-state'
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@keystoneui/react/empty'
import { Spinner } from '@keystoneui/react/spinner'
import { STATE_NAMES, StateDot, WorkTaskCard, type WorkActions } from './cards/WorkTaskCard'

/** What every action says while no host runs work. */
export const HOST_DOWN = 'parade’s host isn’t running: nothing starts or stops, and actions are off until it is back.'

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
      {work && <Progress key={work.id} work={work} actions={props.actions} down={props.hostDown} />}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-2.5">
        {!props.loaded ? (
          <Empty><EmptyHeader><Spinner className="text-muted-foreground" /><EmptyDescription>Reading the work…</EmptyDescription></EmptyHeader></Empty>
        ) : !work ? (
          <Empty><EmptyHeader><EmptyTitle>No such work here</EmptyTitle><EmptyDescription>It may be on another board, or the page doesn&rsquo;t have parade&rsquo;s key.</EmptyDescription></EmptyHeader></Empty>
        ) : (
          <ol className="m-0 flex list-none flex-col gap-2 p-0" aria-label={`Tasks of ${work.title}`}>
            {work.tasks.map((task) => <WorkTaskCard key={task.id} work={work} task={task} actions={{ ...props.actions, off }} />)}
          </ol>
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

function Progress({ work, actions, down }: { work: WorkSummary; actions: Omit<WorkActions, 'off'>; down: boolean }) {
  const [busy, setBusy] = useState(false)
  const elapsed = useElapsed(Date.parse(work.approvedAt ?? ''))
  const done = work.tasks.filter(t => t.state === 'done').length
  const needs = work.tasks.filter(t => ['needs', 'checkFailed'].includes(t.state)).length
  const pause = async () => {
    setBusy(true)
    try { await actions.act({ do: work.paused ? 'jobResume' : 'jobPause', job: work.id }) }
    finally { setBusy(false) }
  }
  return <div className="grid gap-2 border-b px-3 py-2 text-xs tabular-nums">
    <div className="flex flex-wrap items-center gap-2">
      <strong>{done} of {work.tasks.length} complete</strong>
      {needs > 0 && <span className="text-warn">{needs} {needs === 1 ? 'needs' : 'need'} attention</span>}
      {work.access && <span>{work.access === 'full' ? 'Full access' : 'Sandboxed'}</span>}
      {work.budget !== undefined && <span>{work.spent !== undefined && <> ${work.spent.toFixed(2)} spent · </>}${Number(work.budget.toFixed(2))} budget</span>}
      {!work.closed && Number.isFinite(elapsed) && <span>{Math.floor(elapsed / 60)}m {elapsed % 60}s</span>}
      {down ? <a href={`/settings?c=${encodeURIComponent(work.channel)}&v=work&w=${encodeURIComponent(work.id)}${work.thread ? `&t=${work.thread}` : ''}#agents`} className="ml-auto inline-flex h-8 items-center underline">Check service</a> : !work.closed && done < work.tasks.length &&
        <Button size="sm" variant="outline" className="ml-auto h-8" disabled={busy} onClick={pause}>{work.paused ? 'Resume queue' : 'Pause queue'}</Button>}
    </div>
    <progress className="h-1 w-full accent-current" aria-label="Tasks complete" value={done} max={work.tasks.length || 1} />
    {work.paused && <p role="status">Paused. Running tasks can finish. Queued tasks will wait.</p>}
  </div>
}
