'use client'

import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'
import type { WorkSummary } from '@/lib/work-state'
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@keystoneui/react/empty'
import { Spinner } from '@keystoneui/react/spinner'
import { STATE_NAMES, StateDot, WorkTaskCard, type WorkActions } from './cards/WorkTaskCard'

/** What every action says while no host runs work. */
export const HOST_DOWN = "parade's host isn't running: nothing starts or stops, and actions are off until it is back (pnpm dev)."

/**
 * A work's Board (spec section 7), beside its work thread: its tasks, each in its state with its one main action, read
 * from GET /api/jobs, which takes them from the job's record and the board, never from the channel's other tasks.
 * Over them, one line that always keeps its room: the host running the work, or a banner when it isn't.
 */
export function WorkView(props: { id: string; work: WorkSummary | null; loaded: boolean; hostDown: boolean; actions: Omit<WorkActions, 'off'>; live?: ReactNode }) {
  const { work } = props
  const off = props.hostDown ? HOST_DOWN : null
  return (
    <section className="panel flex min-h-0 min-w-0 flex-col overflow-hidden rounded-xl border bg-panel" aria-label="Work">
      <div className="flex h-(--header) flex-none items-center gap-2 border-b px-3">
        {work && <StateDot state={work.state} />}
        <h2 className="m-0 min-w-0 flex-1 truncate text-sm font-semibold">{work?.title ?? 'Work'}</h2>
        {work && <span className="flex-none text-xs text-muted-foreground">{work.closed ? 'Stopped' : STATE_NAMES[work.state]}</span>}
        {props.live}
      </div>
      {/* One line, always there, so the cards never move when the host comes or goes. */}
      <div
        role={props.hostDown ? 'alert' : 'status'}
        className={cn('host flex h-12 flex-none items-center border-b px-3 text-xs text-pretty', props.hostDown ? 'border-warn/40 bg-warn/[0.06] text-warn' : 'text-muted-foreground')}
        data-host={props.hostDown ? 'down' : 'up'}
      >
        <span className="line-clamp-2" title={props.hostDown ? HOST_DOWN : undefined}>{props.hostDown ? HOST_DOWN : work ? `#${work.channel} · ${work.tasks.length === 1 ? '1 task' : `${work.tasks.length} tasks`} · parade's host runs it` : ''}</span>
      </div>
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
        <button type="button" className="text-sm text-link underline" onClick={onChannel}>Open #{channel}</button>
      </Empty>
    </section>
  )
}
