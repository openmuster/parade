'use client'

import { useEffect, useState } from 'react'
import { Check, X } from 'lucide-react'
import { Message, MessageAvatar, MessageContent, MessageHeader } from '@/components/ui/message'
import { Badge } from '@/components/ui/badge'
import { Spinner } from '@/components/ui/spinner'
import { Trace, TraceIcon, TraceLine, TraceTitle } from '@/components/ui/trace'
import { show, type Activity, type Working } from '@/lib/working'
import type { Member } from '@/lib/roster'
import { makerOfProfile } from '@/lib/maker'
import { Face, tint } from './bits'

// How long a wake may run (parade.config.ts). Activity that started longer ago than this was never
// finished off (the host was killed mid-wake), and is not shown as work in progress.
const STALE = 35 * 60_000

/** What agents are doing on a thread right now, followed as it is written. Empty when nobody is working. */
export function useWorking(thread: number | null): Working[] {
  const [working, setWorking] = useState<Record<string, Working | null>>({})
  useEffect(() => {
    setWorking({})
    if (thread === null) return
    const feed = new EventSource(`/api/activity?t=${thread}`)
    feed.onmessage = (event) => {
      try {
        const { profile, activity } = JSON.parse(event.data) as { profile: string; activity: Activity }
        setWorking((now) => ({ ...now, [profile]: show(now[profile] ?? null, profile, activity) }))
      } catch {
        // A line the page doesn't know how to show.
      }
    }
    return () => feed.close()
  }, [thread])
  return Object.values(working).filter((entry): entry is Working => entry !== null && Date.now() - entry.since < STALE)
}

/** One agent at work: the tools it has run, and what it is writing. Drawn as text, like everything an agent says. */
export function WorkingCard({ working, members }: { working: Working; members: Member[] }) {
  const member = members.find((entry) => entry.kind === 'agent' && entry.profile === working.profile)
  const person = { id: member?.id, name: member?.name ?? working.profile, colour: member?.colour ?? tint(working.profile), kind: 'agent' as const, maker: member ? member.maker : makerOfProfile(working.profile) }
  const steps = working.steps.slice(-6)
  return (
    <Message className="msg working mt-2 gap-3 rounded-lg border border-dashed border-line-strong bg-raise p-2.5 animate-rise" role="status" aria-live="polite" aria-label={`${person.name} is working`}>
      <MessageAvatar className="self-start bg-transparent">
        <Face person={person} busy />
      </MessageAvatar>
      <MessageContent className="gap-1.5">
        <MessageHeader className="by flex-wrap items-baseline gap-x-1.5 px-0" style={{ '--name': person.colour } as React.CSSProperties}>
          <b className="text-base font-semibold text-(--name)">{person.name}</b>
          <Badge variant="agent" className="self-center">Agent</Badge>
          <span>is working{working.resumed ? ', picking up where it left off' : ''}</span>
        </MessageHeader>
        <Trace className="gap-1.5">
          {working.steps.length > steps.length && <TraceLine status="pending"><TraceTitle>{working.steps.length - steps.length} earlier steps</TraceTitle></TraceLine>}
          {steps.map((step, index) => (
            <TraceLine key={working.steps.length - steps.length + index} className="step" data-state={step.state} status={step.state === 'running' ? 'running' : step.state === 'failed' ? 'error' : undefined}>
              <TraceIcon>{step.state === 'running' ? <Spinner /> : step.state === 'ok' ? <Check className="text-live" /> : <X />}</TraceIcon>
              <TraceTitle>
                <span className="text-foreground">{step.name}</span> {step.what}
              </TraceTitle>
            </TraceLine>
          ))}
        </Trace>
        {working.text && <div className="body prose-message typing text-base text-muted-foreground">{working.text}</div>}
      </MessageContent>
    </Message>
  )
}
