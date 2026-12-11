'use client'

import { useEffect, useState } from 'react'
import { MessageCircleQuestionMark } from 'lucide-react'
import type { Task } from '@openmuster/muster'
import { receiverOf, type AgentRow } from '@/lib/agents'
import type { Member } from '@/lib/roster'
import { cn } from '@/lib/utils'
import { useBoardRead } from '@/hooks/use-board-read'
import { Ago, Face, whoIsId } from './bits'
import { Chip } from '@/components/parade/chip'

/** How often who is listening is read again while a question shows: as often as the Agents list does. */
const PRESENCE_EVERY = 15_000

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
 * gave one). What you write below answers it. Under it, whether anyone will receive the answer: muster's presence
 * for the asker, as the Agents list reads it (`/api/agents`).
 */
export function QuestionBanner({ task, by, members, cursor }: { task: Task; by: string; members: Member[]; cursor: number }) {
  const who = whoIsId(by, members)
  // Whether someone listens isn't on the board's log, so nothing moves the cursor for it: read again now and then.
  const [tick, setTick] = useState(0)
  useEffect(() => {
    const every = setInterval(() => setTick((now) => now + 1), PRESENCE_EVERY)
    return () => clearInterval(every)
  }, [])
  const { value } = useBoardRead<{ cursor: number; rows: AgentRow[] }>('/api/agents', cursor, tick)
  const row = value?.rows.find((entry) => entry.id === by)
  const receiver = value ? receiverOf(row?.presence ?? null, Date.now()) : null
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
        {receiver && (
          <p className="receiver m-0 text-xs text-muted-foreground" data-resumes={receiver.resumes}>
            {receiver.resumes ? (
              <>{who.name} will resume on your answer</>
            ) : (
              <>
                {who.name} isn&apos;t listening · last seen{' '}
                {receiver.seen ? <Ago at={receiver.seen} suffix=" ago" /> : 'never'}: your answer will wait on the board
              </>
            )}
          </p>
        )}
      </div>
      <NeedsAnswer className="max-xl:hidden" />
    </div>
  )
}
