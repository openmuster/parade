'use client'

import { useEffect, useState } from 'react'
import { Bot, Check, Ellipsis, X } from 'lucide-react'
import { Message, MessageAvatar, MessageContent, MessageHeader } from '@keystoneui/react/message'
import { Spinner } from '@keystoneui/react/spinner'
import { Trace, TraceCollapsible, TraceCollapsibleContent, TraceCollapsibleTrigger, TraceDescription, TraceIcon, TraceLine, TraceTitle } from '@keystoneui/react/trace'
import { show, type Activity, type Working } from '@/lib/working'
import type { Member } from '@/lib/roster'
import { makerOfProfile } from '@/lib/maker'
import { Face, tint } from './bits'
import { AgentTag } from '@/components/parade/chip'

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

/** Seconds since `since`, ticking once a second while the card is up. */
function useElapsed(since: number): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  return Math.max(0, Math.round((now - since) / 1000))
}

/** 48 as "48s", 1340 as "22m 20s": the elapsed time, as subagent-01 shows it. */
const short = (seconds: number): string => (seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m${seconds % 60 ? ` ${seconds % 60}s` : ''}`)

/**
 * One agent at work, drawn as Keystone's subagent-01 draws a subagent run: "Running <agent>" with how long, opening
 * to the tools it has run (the last six, and how many came before), then what it is writing, shimmering as it comes.
 * Drawn as text, like everything an agent says.
 */
export function WorkingCard({ working, members }: { working: Working; members: Member[] }) {
  const member = members.find((entry) => entry.kind === 'agent' && entry.profile === working.profile)
  const person = { id: member?.id, name: member?.name ?? working.profile, colour: member?.colour ?? tint(working.profile), kind: 'agent' as const, maker: member ? member.maker : makerOfProfile(working.profile) }
  const steps = working.steps.slice(-6)
  const earlier = working.steps.length - steps.length
  const elapsed = useElapsed(working.since)
  return (
    <Message className="msg working mt-2 gap-2.5 px-2.5 py-2 animate-rise" role="status" aria-live="polite" aria-label={`${person.name} is working`}>
      <MessageAvatar className="self-start">
        <Face person={person} busy />
      </MessageAvatar>
      <MessageContent className="gap-1.5">
        <MessageHeader className="by items-baseline gap-x-1.5 px-1" style={{ '--name': person.colour } as React.CSSProperties}>
          <b className="text-sm font-semibold text-(--name)">{person.name}</b>
          <AgentTag className="self-center" />
          <span>is working{working.resumed ? ', picking up where it left off' : ''}</span>
        </MessageHeader>
        <div className="max-w-[92%] rounded-xl border border-dashed px-3 py-2">
          <TraceCollapsible defaultOpen>
            <TraceCollapsibleTrigger>
              <TraceLine status="running">
                <TraceIcon><Bot /></TraceIcon>
                <TraceTitle>Running {person.name}</TraceTitle>
                <TraceDescription><span aria-hidden>{short(elapsed)}</span></TraceDescription>
              </TraceLine>
            </TraceCollapsibleTrigger>
            <TraceCollapsibleContent>
              <Trace>
                {earlier > 0 && <TraceLine status="pending"><TraceIcon><Ellipsis /></TraceIcon><TraceTitle>{earlier} earlier {earlier === 1 ? 'step' : 'steps'}</TraceTitle></TraceLine>}
                {steps.map((step, index) => (
                  <TraceLine key={earlier + index} className="step" data-state={step.state} status={step.state === 'running' ? 'running' : step.state === 'failed' ? 'error' : undefined}>
                    <TraceIcon>{step.state === 'running' ? <Spinner /> : step.state === 'ok' ? <Check className="text-success-text" /> : <X />}</TraceIcon>
                    <TraceTitle>
                      <span className="text-foreground">{step.name}</span> {step.what}
                    </TraceTitle>
                  </TraceLine>
                ))}
              </Trace>
            </TraceCollapsibleContent>
          </TraceCollapsible>
          {working.text && <div className="body prose-message typing mt-1.5 max-w-full text-sm whitespace-pre-wrap text-muted-foreground">{working.text}</div>}
        </div>
      </MessageContent>
    </Message>
  )
}
