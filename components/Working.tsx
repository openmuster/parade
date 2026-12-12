'use client'

import { Check, Ellipsis, X } from 'lucide-react'
import { Message, MessageAvatar, MessageContent, MessageHeader } from '@keystoneui/react/message'
import { Spinner } from '@keystoneui/react/spinner'
import { Trace, TraceCollapsible, TraceCollapsibleContent, TraceCollapsibleTrigger, TraceIcon, TraceLine, TraceTitle } from '@keystoneui/react/trace'
import { type Working } from '@/lib/working'
import type { Member } from '@/lib/roster'
import { Face, tint } from '@/components/bits'
import { AgentTag } from '@/components/parade/chip'
import { useElapsed } from '@/hooks/use-working'

/** 48 as "48s", 1340 as "22m 20s": the elapsed time, as subagent-01 shows it. */
const short = (seconds: number): string => (seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m${seconds % 60 ? ` ${seconds % 60}s` : ''}`)

const actions: Record<string, string> = { Read: 'Reading', Edit: 'Editing', Write: 'Writing', Bash: 'Running', Glob: 'Finding', Grep: 'Searching' }

export function WorkingCard({ working, members }: { working: Working; members: Member[] }) {
  const member = members.find((entry) => entry.kind === 'agent' && entry.profile === working.profile)
  const person = { id: member?.id, name: member?.name ?? working.profile, colour: member?.colour ?? tint(working.profile), kind: 'agent' as const, maker: member?.maker ?? null, source: member?.source ?? null, claim: member?.claim ?? null }
  const owner = members.find(m => m.kind === 'person' && member?.id === `${m.id}+${working.profile}`)
  const active = working.steps.findLast(step => step.state === 'running')
  const steps = working.steps.slice(-6)
  const earlier = working.steps.length - steps.length
  const elapsed = useElapsed(working.since)
  return (
    // The steps stream in token by token: a live region around them would read every one out. Only that the
    // agent is at work is announced; the steps are there to read when you go to them.
    <Message className="msg working mt-2 gap-2.5 px-2.5 py-2 animate-rise" role="group" aria-label={`${person.name} is working`}>
      <span role="status" className="sr-only">{person.name} is working</span>
      <MessageAvatar className="self-start">
        <Face person={person} busy />
      </MessageAvatar>
      <MessageContent className="gap-1.5">
        <MessageHeader className="by items-baseline gap-x-1.5 px-1" style={{ '--name': person.colour } as React.CSSProperties}>
          <b className="text-sm font-semibold text-(--name)">{person.name}</b>
          <AgentTag className="self-center" />
          {owner && <span className="max-w-[35%] truncate">for {owner.name}</span>}
          <span className="tabular-nums">· {short(elapsed)}</span>
        </MessageHeader>
        <div className="min-w-0 px-1 text-sm text-muted-foreground">
          <div className="flex items-center gap-1.5">
            <span className="truncate">{active ? `${actions[active.name] ?? active.name} ${active.what}` : working.text ? 'Typing' : working.resumed && !steps.length ? 'Resuming' : 'Working'}</span>
            {!active && <span aria-hidden="true" className="inline-flex gap-0.5">
              {[0, 150, 300].map(delay => <span key={delay} className="size-1 rounded-full bg-current motion-safe:animate-pulse" style={{ animationDelay: `${delay}ms` }} />)}
            </span>}
          </div>
          {steps.length > 0 && <TraceCollapsible>
            <TraceCollapsibleTrigger>
              <span className="text-xs tabular-nums">{working.steps.length} {working.steps.length === 1 ? 'step' : 'steps'}{working.resumed && ' · resumed'}</span>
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
          </TraceCollapsible>}
          {working.text && <div className="body prose-message mt-1.5 max-w-prose-message text-sm whitespace-pre-wrap text-muted-foreground">{working.text}</div>}
        </div>
      </MessageContent>
    </Message>
  )
}
