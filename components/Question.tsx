'use client'

import { MessageCircleQuestionMark } from 'lucide-react'
import type { Message, Task } from '@openmuster/muster'
import { receiverLine } from '@/lib/agents'
import type { Member } from '@/lib/roster'
import { cn } from '@/lib/utils'
import type { AgentList } from '@/hooks/use-agents'
import { Ago, Face, whoIsId } from './bits'
import { Chip } from '@/components/parade/chip'
import { Button } from '@/components/parade/button'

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
 * gave one). What you write below answers it. Under it, whether the answer reaches them (`Receiver`). `runHere`, while
 * parade's host runs work for this page: brings the task under parade as a one-task work, through the Start sheet (spec
 * section 8), offered when the agent that asked isn't listening.
 */
export function QuestionBanner({ task, by, members, thread, agents, runHere }: { task: Task; by: string; members: Member[]; thread: Message[]; agents: { value: AgentList | null; problem: string | null }; runHere?: (() => void) | null }) {
  const who = whoIsId(by, members)
  const member = members.find((entry) => entry.id === by)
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
        <Receiver name={who.name} member={member} thread={thread} agents={agents} roster={members.flatMap((entry) => (entry.kind === 'agent' && entry.profile ? [entry.profile] : []))} runHere={runHere ?? null} />
      </div>
      <NeedsAnswer className="max-xl:hidden" />
    </div>
  )
}

/** The longest a connected agent's line runs: its room is kept for it, read or not, so the banner never changes height under it. */
const ROOM = 'Last seen 59m ago. Your answer will wait on the board.'

/**
 * Whether the answer reaches the agent that asked, in two short sentences at most (`receiverLine`). The banner
 * names the agent already. A connected agent's line keeps the room of its longest wording, while its presence is
 * read and as it changes, so the banner doesn't grow under the reader. Its Run it here, too: its room is kept while the
 * presence is read or the agent listens, and it shows only once the answer would wait on the board.
 */
function Receiver({ name, member, thread, agents, roster, runHere }: { name: string; member: Member | undefined; thread: Message[]; agents: { value: AgentList | null; problem: string | null }; roster: string[]; runHere: (() => void) | null }) {
  const said = receiverLine(member, thread, agents, roster)
  if (!said) return null
  // Muted text on the amber tint falls just short of 4.5:1 on a couple of themes: the foreground, a fifth faded, clears it on all.
  const line = 'receiver m-0 text-xs text-foreground/80'
  if (said.kind === 'woken') return <p className={line} data-receiver="woken">{name} will be woken by your answer.</p>
  if (said.kind === 'named') return <p className={line} data-receiver="named">Your answer wakes {name} only if it names {name}. Otherwise it waits on the board.</p>
  const words =
    said.kind === 'loading' ? null
    : said.resumes ? <>Listening now. It will resume on your answer.</>
    : said.seen ? <>Last seen <Ago at={said.seen} suffix=" ago" />. Your answer will wait on the board.</>
    : said.known ? <>Not listening. Your answer will wait on the board.</>
    : <>Never seen. Your answer will wait on the board.</>
  const kind = said.kind === 'loading' ? 'loading' : said.resumes ? 'resumes' : 'waits'
  const receiver = (
    <p className={cn(line, 'grid')} data-receiver={kind}>
      <span className="invisible col-start-1 row-start-1" aria-hidden>{ROOM}</span>
      <span className="col-start-1 row-start-1">{words}</span>
    </p>
  )
  if (!runHere) return receiver
  const offered = kind === 'waits'
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
      {receiver}
      {/* Kept in its place, unseen and out of reach, until it is offered: the banner keeps its height as presence comes. */}
      <Button variant="outline" size="xs" className={cn(!offered && 'invisible')} aria-hidden={offered ? undefined : true} tabIndex={offered ? undefined : -1} disabled={!offered} onClick={runHere} title="Start this task here, as work parade runs: the Start sheet shows what will run first">
        Run it here
      </Button>
    </div>
  )
}
