'use client'

import { MessageCircleQuestionMark } from 'lucide-react'
import type { Task } from '@openmuster/muster'
import type { Member } from '@/lib/roster'
import { cn } from '@/lib/utils'
import { Face, whoIsId } from './bits'
import { Chip } from '@/components/parade/chip'

/** Says a task asks you something, wherever it shows: on a card, under a message, in a list. */
export function NeedsAnswer({ className }: { className?: string }) {
  return (
    <Chip variant="warning" className={cn('needs-answer font-medium', className)}>
      <MessageCircleQuestionMark /> <span>Needs your answer</span>
    </Chip>
  )
}

/**
 * Over a thread whose task asks you something: who is waiting, and what they asked (the block's reason, when it
 * gave one). What you write below answers it.
 */
export function QuestionBanner({ task, by, members }: { task: Task; by: string; members: Member[] }) {
  const who = whoIsId(by, members)
  // A long question scrolls in its own box: it never takes the thread's room, nor pushes the composer out of the drawer.
  return (
    <div role="note" aria-label="Needs your answer" className="question flex max-h-[40%] flex-none items-start gap-3 overflow-y-auto overscroll-contain border-b border-warn/30 bg-warn/[0.06] px-3 py-2.5">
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
