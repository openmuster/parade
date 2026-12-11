'use client'

import { Circle, CircleCheck, CircleDot, ListChecks, ListTodo, type LucideIcon } from 'lucide-react'
import { Trace, TraceCollapsible, TraceCollapsibleContent, TraceCollapsibleTrigger, TraceIcon, TraceLine, TraceTitle } from '@keystoneui/react/trace'
import { titleOf } from '@/lib/brief'
import type { QueueItem } from '@/lib/agents'

const ICON = { in_progress: CircleDot, pending: Circle, completed: CircleCheck } satisfies Record<QueueItem['status'], LucideIcon>
const SAYS = { in_progress: 'being done', pending: 'waiting', completed: 'done' } satisfies Record<QueueItem['status'], string>

/** One section of the queue, queue-01's way: its icon, name and count, then its tasks, each opening its thread. */
function Section(props: { label: string; icon: LucideIcon; items: QueueItem[]; open: boolean; running: boolean; onThread: (channel: string, thread: number) => void }) {
  const Icon = props.icon
  return (
    <TraceCollapsible defaultOpen={props.open}>
      <TraceCollapsibleTrigger>
        <TraceLine>
          <TraceIcon><Icon /></TraceIcon>
          <TraceTitle>{props.label} · {props.items.length}</TraceTitle>
        </TraceLine>
      </TraceCollapsibleTrigger>
      <TraceCollapsibleContent>
        <Trace>
          {props.items.map((item) => {
            const Status = ICON[item.status]
            return (
              <button key={item.id} type="button" className="queue-task min-w-0 text-left outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring/50" data-status={item.status} aria-label={`#${item.id}: ${titleOf(item.text)}, ${SAYS[item.status]}`} onClick={() => props.onThread(item.channel, item.id)}>
                <TraceLine status={props.running && item.status === 'in_progress' ? 'running' : undefined}>
                  <TraceIcon><Status className={item.status === 'completed' ? 'text-success-text' : undefined} /></TraceIcon>
                  <TraceTitle>#{item.id} {titleOf(item.text)}</TraceTitle>
                </TraceLine>
              </button>
            )
          })}
        </Trace>
      </TraceCollapsibleContent>
    </TraceCollapsible>
  )
}

/**
 * An agent's tasks in two sections, queue-01's way: what is left (held, then waiting for it) and what it finished
 * last. A section with nothing in it isn't drawn; with nothing in either, nothing is. `running`: the agent is
 * working now, so what it holds shimmers.
 */
export function AgentQueue(props: { name: string; items: QueueItem[]; running: boolean; onThread: (channel: string, thread: number) => void }) {
  const left = props.items.filter((item) => item.status !== 'completed')
  const done = props.items.filter((item) => item.status === 'completed')
  if (left.length === 0 && done.length === 0) return null
  return (
    <div className="agent-queue flex flex-col gap-0.5 pt-1 text-sm" role="group" aria-label={`${props.name}’s tasks`}>
      {left.length > 0 && <Section label="Left" icon={ListTodo} items={left} open running={props.running} onThread={props.onThread} />}
      {done.length > 0 && <Section label="Done" icon={ListChecks} items={done} open={false} running={false} onThread={props.onThread} />}
    </div>
  )
}
