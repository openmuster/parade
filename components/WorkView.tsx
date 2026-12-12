'use client'
import { SwarmReview } from './SwarmReview'
import { ReviewSummaries } from './ReviewSummary'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Button } from '@/components/parade/button'
import { Textarea } from '@keystoneui/react/textarea'
import { cn } from '@/lib/utils'
import type { WorkSummary, WorkTaskState } from '@/lib/work-state'
import { useElapsed } from '@/hooks/use-working'
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@keystoneui/react/empty'
import { Spinner } from '@keystoneui/react/spinner'
import { STATE_NAMES, StateDot, taskLabel, WorkTaskCard, type WorkActions } from './cards/WorkTaskCard'

/** What every action says while no host runs work. */
export const HOST_DOWN = 'parade’s host isn’t running: nothing starts or stops, and actions are off until it is back.'

/**
 * A work's Board (spec section 7), beside its work thread: its tasks, each in its state with its one main action, read
 * from GET /api/jobs, which takes them from the job's record and the board, never from the channel's other tasks.
 * Over them, one line that always keeps its room: the host running the work, or a banner when it isn't.
 */
/** Announce transitions, including resolution, without repeating unchanged polls. */
function useAnnounce(work: WorkSummary | null): string {
  const was = useRef<WorkSummary | null>(null)
  const [said, setSaid] = useState('')
  useEffect(() => {
    const before = was.current
    was.current = work
    if (!work || !before || before.id !== work.id) {
      setSaid('')
      return
    }
    const previous = new Map(before.tasks.map(task => [task.id, taskLabel(task)]))
    const changed = work.tasks.filter(task => previous.get(task.id) !== taskLabel(task))
    if (changed.length || previous.size !== work.tasks.length) {
      setSaid(changed.map(task => `#${task.id} ${task.title}: ${taskLabel(task)}`).join('. '))
    }
  }, [work])
  return said
}

export function WorkView(props: { id: string; work: WorkSummary | null; loaded: boolean; hostDown: boolean; actions: Omit<WorkActions, 'off'>; navigation?:ReactNode; live?: ReactNode }) {
  const { work } = props
  const off = props.hostDown ? HOST_DOWN : null
  const said = useAnnounce(work)
  const [delayed, setDelayed] = useState(false)
  useEffect(() => {
    setDelayed(false)
    if (props.loaded) return
    const timer = setTimeout(() => setDelayed(true), 8000)
    return () => clearTimeout(timer)
  }, [props.id, props.loaded])
  return (
    <section className="panel relative flex min-h-0 min-w-0 flex-col overflow-hidden rounded-xl border bg-panel" aria-label="Work">
      {props.navigation}
      <div className="flex min-h-11 items-center gap-2 px-4 pt-2">
        <h2 className="min-w-0 flex-1 truncate text-sm font-semibold" title={work?.title}>
          {work?.title.replace(/^(.{4,70}?)\.\s+[A-Z].*$/, '$1') ?? 'Changes'}
        </h2>
        {work && work.state !== 'done' && <span className="flex items-center gap-1.5 text-xs text-muted-foreground"><StateDot state={work.state}/>{STATE_NAMES[work.state]}</span>}
        {work?.state === 'done' && <span className="text-xs font-medium tabular-nums text-muted-foreground">{work.tasks.length} of {work.tasks.length} complete</span>}
        {props.live}
      </div>
      <div data-announce role="status" aria-live="polite" className="sr-only">{said}</div>
      {!work && off && <p role="alert" className="px-4 text-xs text-warn">{off}</p>}
      {work && <Progress key={work.id} work={work} actions={props.actions} down={props.hostDown} />}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {!props.loaded ? (
          <Empty><EmptyHeader><Spinner className="text-muted-foreground" /><EmptyDescription>{delayed ? 'Still waiting for task details.' : 'Reading the work…'}</EmptyDescription>
            {delayed && <Button variant="outline" onClick={() => location.reload()}>Retry opening this link</Button>}</EmptyHeader></Empty>
        ) : !work ? (
          <Empty><EmptyHeader><EmptyTitle>No such work here</EmptyTitle><EmptyDescription>It may be on another board, or the page doesn&rsquo;t have parade&rsquo;s key.</EmptyDescription></EmptyHeader></Empty>
        ) : (
          <>{work.provider && work.state === 'done' && <SwarmReview key={work.id} job={work.id} />}
          <ReviewSummaries key={work.id} work={work}><ol className="m-0 flex list-none flex-col divide-y p-0" aria-label={`Tasks of ${work.title}`}>
            {work.tasks.map((task) => <WorkTaskCard key={task.id} work={work} task={task} actions={{ ...props.actions, off }} />)}
          </ol></ReviewSummaries>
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
  const complete = done === work.tasks.length
  return <div className="grid gap-2 border-b px-4 pb-3 text-xs tabular-nums text-muted-foreground">
    <div className="flex min-h-5 flex-wrap items-center gap-x-3 gap-y-1">
      {down ? <span role="alert" className="min-w-0 flex-1 truncate text-warn" title={HOST_DOWN}>{HOST_DOWN}</span> : <>
        {!complete && <span>{done} of {work.tasks.length} complete</span>}
        {needs > 0 && <span className="text-warn">{needs} {needs === 1 ? 'needs' : 'need'} attention</span>}
        {work.access && <span>{work.access === 'full' ? 'Full access' : 'Sandboxed'}</span>}
        {work.provider ? <span>Workers · Claude review</span> : work.budget !== undefined && <span>{work.spent !== undefined && <>${work.spent.toFixed(2)} of </>}${Number(work.budget.toFixed(2))} budget</span>}
        {!complete && !work.closed && Number.isFinite(elapsed) && <span>{Math.floor(elapsed / 60)}m {elapsed % 60}s</span>}
      </>}
      {down ? <a href={`/settings?c=${encodeURIComponent(work.channel)}&v=work&w=${encodeURIComponent(work.id)}${work.thread ? `&t=${work.thread}` : ''}#agents`} className={`ml-auto inline-flex items-center underline ${!complete && !work.closed ? 'h-8' : ''}`}>Check service</a> : !work.closed && !complete &&
        <Button size="sm" variant="outline" className="ml-auto h-8" disabled={busy} onClick={pause}>{work.paused ? 'Resume queue' : 'Pause queue'}</Button>}
    </div>
    {!complete && <div role="progressbar" aria-label="Tasks complete" aria-valuenow={done} aria-valuemax={work.tasks.length} className="h-1 overflow-hidden rounded-full bg-muted">
      <div className="h-full rounded-full bg-foreground/50" style={{width: (done / work.tasks.length) * 100 + '%'}}/>
    </div>}
    {work.paused && <p role="status">Paused. Running tasks can finish. Queued tasks will wait.</p>}
  </div>
}
