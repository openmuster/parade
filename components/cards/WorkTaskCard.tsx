'use client'

import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { ChevronRight, GitBranch } from 'lucide-react'
import { composing } from '@/lib/keys'
import { cn } from '@/lib/utils'
import type { WorkSummary, WorkTask, WorkTaskState } from '@/lib/work-state'
import { useElapsed } from '@/hooks/use-working'
import { Button } from '@/components/parade/button'
import { AgentTag } from '@/components/parade/chip'
import { TaskStats } from '../ReviewSummary'
import { DiffView } from '@/components/DiffView'
import { Label } from '@keystoneui/react/label'
import { RadioGroup, RadioGroupItem } from '@keystoneui/react/radio-group'
import { Textarea } from '@keystoneui/react/textarea'

/** State names and dot colors are shared by the rail and task cards. */
export const STATE_NAMES: Record<WorkTaskState, string> = { working: 'Working', lead: 'Lead deciding', needs: 'Needs you', checkFailed: 'Check failed', stopped: 'Stopped', waiting: 'Waiting', done: 'Done' }

const DOT: Record<WorkTaskState, string> = {
  working: 'bg-live',
  lead: 'bg-muted-foreground',
  needs: 'bg-warning',
  checkFailed: 'bg-destructive',
  stopped: 'bg-destructive',
  waiting: 'bg-faint',
  done: 'bg-success',
}

/** A state's dot. Working pulses: the one thing on the card that moves. `title`: it names its state to whoever points at it. */
export function StateDot({ state, className, title = false }: { state: WorkTaskState; className?: string; title?: boolean }) {
  return (
    <span className={cn('relative inline-flex size-2 flex-none rounded-full', DOT[state], className)} title={title ? STATE_NAMES[state] : undefined} aria-hidden>
      {state === 'working' && <span className="absolute -inset-[3px] rounded-full border-[1.5px] border-live motion-safe:animate-pulse-ring" />}
    </span>
  )
}

/** 130 as "2m". */
const minutes = (seconds: number): string => (seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m`)

function ActiveTime({ since }: { since: string }) {
  const elapsed = useElapsed(Date.parse(since))
  return <span className="tabular-nums">{Math.floor(elapsed / 60)}m {elapsed % 60}s</span>
}

function LeadFor({ since }: { since: string }) {
  const elapsed = useElapsed(Date.parse(since))
  return <>lead is deciding ({minutes(elapsed)})</>
}

/** What a card may do. Each resolves once the write is done; a refused one has said why already. */
export type WorkActions = {
  /** Why no action may be taken now (the host is down), or null. */
  off: string | null
  act: (body: Record<string, unknown>) => Promise<unknown>
  answer: (task: number, text: string, asked: number) => Promise<unknown>
  /** Asks lead in the work thread, quoting the task. Null when the work has no work thread. */
  askLead: ((task: number, text: string) => Promise<unknown>) | null
  revise?: (task: number, repo: string, base: string, tip: string, feedback?: string) => void
  openTask: (task: number) => void
}

export function taskLabel(task: WorkTask) {
  if (task.approved && task.state === 'working') return 'Approved · Finishing'
  if (task.approved && task.state === 'waiting') return 'Approved · Queued'
  return STATE_NAMES[task.state]
}

export function WorkTaskCard({ work, task, actions }: { work: Pick<WorkSummary, 'channel' | 'id' | 'title' | 'closed' | 'paused' | 'questions' | 'thread' | 'tasks'>; task: WorkTask; actions: WorkActions }) {
  const [busy, setBusy] = useState<string | null>(null)
  const preview = task.state === 'needs' && task.hold === 'awaiting_approval'
  const compact = preview && task.asked !== undefined
  const [expanded, setExpanded] = useState(false)
  const [diffOpen, setDiffOpen] = useState(false)
  useEffect(() => setDiffOpen(false), [task.state, task.asked])
  const why = actions.off
  const named = useId()
  const run = (name: string, todo: () => Promise<unknown>) => async () => {
    setBusy(name)
    try {
      await todo()
    } finally {
      setBusy(null)
    }
  }
  const press = (name: string, label: string, todo: () => Promise<unknown>, extra: { variant?: 'default' | 'outline' | 'destructive'; off?: string | null } = {}) => {
    const off = why ?? extra.off ?? null
    return (
      <Button size="sm" variant={extra.variant ?? 'default'} disabled={off !== null || busy !== null} isLoading={busy === name} title={off ?? undefined} aria-describedby={off !== null ? `${named}-off` : undefined} onClick={run(name, todo)}>
        {label}
      </Button>
    )
  }
  const act = (body: Record<string, unknown>) => actions.act({ ...body, job: work.id, ...(body.do === 'jobStop' ? {} : { task: task.id }) })

  let facts: ReactNode = null
  // The facts are one line, cut short: what is cut is read whole on hover. A check or a hold can run long.
  let factsWhole: string | undefined
  let main: ReactNode = null
  let note: string | null = null
  switch (task.state) {
    case 'working':
      facts = <span className="inline-flex items-center gap-1.5"><span className="font-medium text-foreground">{task.worker || 'Worker'} #{task.id}</span><AgentTag />{task.claimedAt && <ActiveTime since={task.claimedAt} />}</span>
      main = (
        <StopWork
          work={work}
          busy={busy}
          off={why}
          onStop={run('stop', () => act({ do: 'jobStop' }))}
          done={() => document.getElementById(`${named}-title`)?.focus()}
          secondary={task.runNumber !== undefined && press('restart', task.restarting ? 'Restarting…' : 'Take back',
            () => act({ do: 'jobRestart', run: task.runNumber }),
            { variant: 'outline', off: task.restarting ? 'Restart requested' : null },
          )}
        />
      )
      break
    case 'lead':
      facts = task.since ? <LeadFor since={task.since} /> : 'lead is deciding'
      main = press('take', 'Take over', () => act({ do: 'takeOver' }), { variant: 'outline' })
      break
    case 'needs':
      facts = task.hold && task.asked === undefined ? `held: ${task.hold}` : 'asks you'
      factsWhole = facts as string
      if (preview && task.asked === undefined) main = <Button size="sm" variant="outline" aria-expanded={diffOpen} onClick={() => setDiffOpen(!diffOpen)}>View diff</Button>
      else if (task.asked === undefined) main = <Button size="sm" variant="outline" onClick={() => actions.openTask(task.id)}>Open the thread</Button>
      break
    case 'checkFailed':
      facts = <>attempt {task.attempt} of {task.attempts}{task.check ? <> · <code className="font-mono">{task.check}</code></> : null}</>
      if (task.check) factsWhole = `attempt ${task.attempt} of ${task.attempts} · ${task.check}`
      note = task.retry ? null : cantRetry(work.closed)
      main = press('retry', 'Retry', () => act({ do: 'jobRetry' }), { off: note })
      break
    case 'stopped':
      facts = task.exit !== undefined ? `exit ${task.exit}` : task.stalled ? 'stalled' : 'stopped'
      note = task.retry ? null : task.claimUntil
        ? `Claim expires at ${new Date(task.claimUntil).toLocaleTimeString()}. ${work.paused ? 'Queue paused.' : 'The host can then retry.'}`
        : cantRetry(work.closed)
      main = press('retry', 'Restart', () => act({ do: 'jobRetry' }), { variant: 'outline', off: note })
      break
    case 'waiting':
      facts = 'waits its turn'
      break
    case 'done':
      facts = task.branch ? <code className="font-mono select-all">{task.branch}</code> : 'brought in'
      // A read, not an action: on with the host down too. Review remains available while the host is down.
      note = task.branch ? null : "The host hasn’t seen this task’s branch yet, so there is no diff to show."
      main = (
        <Button size="sm" variant="outline" disabled={note !== null} title={note ?? undefined} aria-describedby={note !== null ? `${named}-off` : undefined} aria-expanded={diffOpen} onClick={() => setDiffOpen(!diffOpen)}>
          {diffOpen ? 'Hide diff' : 'View diff'}
        </Button>
      )
      break
  }

  if (task.state === 'done') return (
    <li className="work-task px-4 py-2.5" data-task={task.id} data-state={task.state} aria-labelledby={`${named}-id ${named}-title ${named}-state`}>
      <div className="flex min-w-0 items-center gap-2">
        <StateDot state="done" title />
        <span id={`${named}-state`} className="sr-only">Done</span>
        <button id={`${named}-id`} className="min-h-(--ks-control-md) pointer-coarse:min-w-(--tap) font-mono text-xs text-muted-foreground hover:text-foreground hover:underline" onClick={()=>actions.openTask(task.id)} title={`Open #${task.id}’s thread`}>#{task.id}</button>
        <button type="button" className="flex min-h-(--ks-control-md) min-w-0 flex-1 items-center gap-2 rounded-md pl-2 pr-1.5 text-left text-sm font-medium hover:bg-hover" aria-expanded={expanded} aria-controls={`${named}-report`} onClick={()=>setExpanded(!expanded)}>
          <span id={`${named}-title`} className={cn("min-w-0 flex-1",expanded?"break-words":"truncate")} title={task.title}>{task.title}</span>
          <ChevronRight className={cn("size-3.5 shrink-0 text-muted-foreground motion-safe:transition-transform",expanded&&"rotate-90")} aria-hidden />
        </button>
        <div role="group" aria-label={`What to do with #${task.id}`}>{main}</div>
      </div>
      {note && <p className="off mt-1 text-xs text-muted-foreground" id={`${named}-off`}>{note}</p>}
      <div hidden={!expanded} id={`${named}-report`} className="space-y-2 py-2 pl-4 text-sm">
        <TaskStats task={task.id} />
        {task.branch && <div className="flex items-center gap-1.5 text-xs text-muted-foreground"><GitBranch className="size-3.5 shrink-0"/>{facts}</div>}
        <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{task.report || task.line}</p>
        <Button size="sm" variant="ghost" onClick={()=>actions.openTask(task.id)}>Open thread</Button>
      </div>
      {task.branch && <DiffView channel={work.channel} job={work.id} task={task.id} onRevise={actions.revise} open={diffOpen} onClose={() => setDiffOpen(false)} />}
    </li>
  )

  return (
    <li className="work-task flex flex-col gap-1.5 px-4 py-3" data-task={task.id} data-state={task.state} aria-labelledby={`${named}-id ${named}-title ${named}-state`}>
      <div className="flex min-w-0 items-center gap-2">
        <StateDot state={task.state} />
        <button type="button" id={`${named}-id`} className="relative font-mono text-xs text-muted-foreground transition-colors duration-150 ease-out before:absolute before:-inset-x-1.5 before:-inset-y-2 hover:text-foreground hover:underline" onClick={() => actions.openTask(task.id)} title={`Open #${task.id}’s thread`}>#{task.id}</button>
        <span id={`${named}-title`} dir="auto" tabIndex={-1} title={task.title} className="min-w-0 flex-1 truncate text-sm font-medium">{task.title}</span>
        <span id={`${named}-state`} className="state flex-none text-xs font-medium text-muted-foreground">{taskLabel(task)}</span>
      </div>
      <p dir="auto" className={cn('line m-0 line-clamp-2 text-sm [overflow-wrap:anywhere]', !compact && 'min-h-[2lh]', compact || task.state === 'waiting' || task.state === 'lead' ? 'text-muted-foreground' : 'text-foreground/90')}>
        {task.line}
      </p>
      {!compact && <div className="facts flex h-5 min-w-0 items-center text-xs text-muted-foreground tabular-nums"><span className="min-w-0 truncate" title={factsWhole}>{facts}</span></div>}
      {compact && <TaskStats task={task.id} />}
      {task.state === 'needs' && task.asked !== undefined && <Question key={task.asked} work={work} task={task} actions={actions} />}
      {(!compact || why) && <div className="flex h-8 items-center gap-2" role="group" aria-label={`What to do with #${task.id}`}>
        {main}
        {/* Why an action is off, in words on the card, not only in a tooltip. */}
        {(why ?? note) && <span id={`${named}-off`} className="off line-clamp-2 min-w-0 text-xs leading-tight text-muted-foreground">{why ?? note}</span>}
      </div>}
      {preview && !compact && <DiffView channel={work.channel} asked={task.asked} key={task.state} job={work.id} task={task.id} onRevise={actions.revise} open={diffOpen} onClose={() => setDiffOpen(false)} />}
    </li>
  )
}

/** Why Retry or Restart can do nothing for a task (`retry` null). */
const cantRetry = (closed: boolean): string => (closed ? 'This work was stopped: start it again as new work.' : 'Nothing to restart: its claim lapses and the host starts it again, or it was canceled.')

/**
 * Stop is the whole work's: it says so, and asks once more before it closes the work. The safe answer takes the place
 * the first button had, and the focus, so a double click keeps the work running; Escape keeps it running too.
 */
function StopWork({ work, busy, off, onStop, done, secondary }: { secondary: ReactNode; work: Pick<WorkSummary, 'title' | 'tasks'>; busy: string | null; off: string | null; onStop: () => Promise<void>; done: () => void }) {
  const [sure, setSure] = useState(false)
  const keep = useRef<HTMLButtonElement>(null)
  const stop = useRef<HTMLButtonElement>(null)
  const back = useRef(false)
  useEffect(() => {
    if (sure) keep.current?.focus()
    else if (back.current) {
      back.current = false
      stop.current?.focus()
    }
  }, [sure])
  const cancel = () => {
    back.current = true
    setSure(false)
  }
  if (!sure) return <><Button ref={stop} size="sm" variant="outline" disabled={off !== null || busy !== null} title={off ?? undefined} onClick={() => setSure(true)}>Stop work</Button>{secondary}</>
  return (
    <span className="contents" onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); cancel() } }}>
      <Button ref={keep} size="sm" variant="outline" disabled={busy !== null} onClick={cancel}>Keep it running</Button>
      <Button size="sm" variant="destructive" isLoading={busy === 'stop'} disabled={off !== null || busy !== null} onClick={() => void onStop().finally(() => {
          // The buttons change under the focus once it is stopped: it lands on the card's title, not on the page.
          setSure(false)
          done()
        })}>
        Stop all {work.tasks.length === 1 ? 'of it' : `${work.tasks.length} tasks`}
      </Button>
    </span>
  )
}

/**
 * The escalated question (spec section 6): what was sent up, lead's options with where each leads and lead's pick, what
 * stays blocked and who hears the answer. Picking an option and Answer (or ⌘Enter) answers and unblocks; Ask lead
 * asks lead again, in the work thread, without unblocking.
 */
function Question({ work, task, actions }: { work: Pick<WorkSummary, 'questions' | 'thread' | 'channel' | 'id'>; task: WorkTask; actions: WorkActions }) {
  const escalation = task.escalation ?? null
  // An approval hold (a worker's "ready to merge") is approved, not answered.
  const approval = task.hold === 'awaiting_approval'
  const options = escalation?.options ?? []
  const [diffOpen, setDiffOpen] = useState(false)
  const [showNote, setShowNote] = useState(!approval)
  const [picked, setPicked] = useState<string>(escalation?.pick != null ? String(escalation.pick) : '')
  const [text, setText] = useState('')
  const [busy, setBusy] = useState<'answer' | 'ask' | null>(null)
  const field = useId()
  const letter = (at: number) => String.fromCharCode(65 + at)
  const answerText = (): string => {
    const chosen = picked === '' ? null : options[Number(picked)]
    const words = text.trim()
    if (approval && !chosen) return words ? `Approved.\n\n${words}` : 'Approved.'
    if (!chosen) return words
    return `${approval ? 'Approved.\n\n' : ''}${letter(Number(picked))}. ${chosen.label}${words ? `\n\n${words}` : ''}`
  }
  const off = actions.off
  const canAnswer = off === null && busy === null && answerText() !== '' && task.asked !== undefined
  const answer = async () => {
    if (!canAnswer) return
    setBusy('answer')
    try {
      await actions.answer(task.id, answerText(), task.asked!)
    } finally {
      setBusy(null)
    }
  }
  const canAsk = actions.askLead !== null && work.questions === 'lead'
  const ask = async () => {
    if (!actions.askLead) return
    setBusy('ask')
    try {
      await actions.askLead(task.id, text.trim() || `Look at #${task.id}'s question again: what would you pick, and why?`)
      setText('')
    } finally {
      setBusy(null)
    }
  }
  const controls = (
    <div className={cn('question flex flex-col gap-2', !approval && 'rounded-md border border-warning/40 bg-card p-2.5')} role="group" aria-label={`Needs your answer on #${task.id}`}>
      {escalation?.question && <p className="m-0 text-sm font-medium break-words">{escalation.question}</p>}
      {escalation?.reason && <p className="reason m-0 text-xs text-muted-foreground">Sent to you: {escalation.reason}.</p>}
      {options.length > 0 && (
        <RadioGroup value={picked} onValueChange={(value) => setPicked(String(value))} aria-label="lead’s options" className="gap-1.5">
          {options.map((option, at) => (
            <Label key={at} className="flex items-start gap-2 text-sm font-normal">
              <RadioGroupItem value={String(at)} className="mt-0.5" />
              <span className="min-w-0 break-words">
                <b className="font-semibold">{letter(at)}</b> {option.label}{option.leadsTo ? <span className="text-muted-foreground">: {option.leadsTo}</span> : null}
                {escalation?.pick === at && <span className="ms-1.5 text-xs text-muted-foreground">(lead&rsquo;s pick)</span>}
              </span>
            </Label>
          ))}
        </RadioGroup>
      )}
      {showNote && <>
      <Label htmlFor={field} className="sr-only">{approval ? `Approve #${task.id}…` : `Your answer to #${task.id}`}</Label>
      <Textarea
        autoFocus={approval}
        id={field}
        rows={2}
        value={text}
        placeholder={approval ? 'Approve… with a note (optional)' : options.length > 0 ? 'Add a note (optional)' : 'Your answer'}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !composing(event.nativeEvent)) {
            event.preventDefault()
            void answer()
          }
        }}
      />
      </>}
      {!approval && <p className="receiver m-0 text-xs text-foreground/80">Blocks #{task.id}. {off ? `The answer will wait on the board.` : `Once answered, #${task.id} returns to the queue.`}</p>}
      <div className="flex flex-wrap items-center gap-2">
        {approval && !diffOpen && <Button size="sm" variant="outline" aria-expanded={false} onClick={()=>setDiffOpen(true)}>View diff</Button>}
        <Button size="sm" disabled={!canAnswer} isLoading={busy === 'answer'} title={off ?? undefined} onClick={() => void answer()}>
          {approval ? 'Approve' : picked !== '' && options[Number(picked)] ? `Answer ${letter(Number(picked))}` : 'Answer'}
        </Button>
        {approval && !showNote && <Button size="sm" variant="ghost" onClick={() => setShowNote(true)}>Add note</Button>}
        {canAsk && <Button size="sm" variant="outline" disabled={off !== null || busy !== null} isLoading={busy === 'ask'} title={off ?? undefined} onClick={() => void ask()}>Ask lead</Button>}
      </div>
    </div>
  )
  return diffOpen ? <DiffView channel={work.channel} job={work.id} asked={task.asked} task={task.id}
    onRevise={actions.revise} open onClose={()=>setDiffOpen(false)} approval={controls} /> : controls
}
