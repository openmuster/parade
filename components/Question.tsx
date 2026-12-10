'use client'

import { MessageCircleQuestionMark } from 'lucide-react'
import type { Task } from '@openmuster/muster'
import type { Member } from '@/lib/roster'
import { cn } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { Face, whoIsId } from './bits'

/** Says a task asks you something, wherever it shows: on a card, under a message, in a list. */
export function NeedsAnswer({ className }: { className?: string }) {
  return (
    <Badge variant="chip" className={cn('needs-answer border-warn/50 bg-warn/10 font-medium text-warn', className)}>
      <MessageCircleQuestionMark /> <span>Needs your answer</span>
    </Badge>
  )
}

/**
 * Over a thread whose task asks you something: who is waiting, and what they asked (the block's reason, when it
 * gave one). What you write below answers it.
 */
export function QuestionBanner({ task, by, members }: { task: Task; by: string; members: Member[] }) {
  const who = whoIsId(by, members)
  return (
    <div role="note" aria-label="Needs your answer" className="question flex flex-none items-start gap-3 border-b border-warn/30 bg-warn/[0.06] px-3 py-2.5">
      <Face person={who} />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
          <b className="font-semibold" style={who.colour ? { color: who.colour } : undefined}>{who.name}</b>{' '}
          {who.via && <><span className="text-muted-foreground">via {who.via}</span>{' '}</>}
          <span className="text-muted-foreground">is waiting for your answer on #{task.id}</span>
        </span>
        {task.hold?.reason && <p className="m-0 text-base break-words text-foreground">{task.hold.reason}</p>}
      </div>
      <NeedsAnswer className="max-xl:hidden" />
    </div>
  )
}
