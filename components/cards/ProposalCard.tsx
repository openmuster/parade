'use client'

import { useEffect, useId, useState } from 'react'
import { CornerDownLeft } from 'lucide-react'
import { LIMITS, parseProposal, PROPOSAL_TAG, type Proposal } from '@/lib/proposal'
import { proposalToCard } from '@/lib/proposal'
import type { WorkCard } from '@/lib/work-type'
import { cn } from '@/lib/utils'
import { Button } from '@/components/parade/button'
import { Card, CardContent, CardFooter, CardHeader } from '@keystoneui/react/card'
import { DescriptionList, DescriptionListDetails, DescriptionListItem, DescriptionListTerm } from '@keystoneui/react/description-list'
import { Field, FieldLabel } from '@keystoneui/react/field'
import { Input } from '@keystoneui/react/input'
import { NativeSelect, NativeSelectOption } from '@keystoneui/react/native-select'
import { Textarea } from '@keystoneui/react/textarea'
import { StartSheet, type Started } from '../StartSheet'

const TYPE_NAMES = { task: 'Task', goal: 'Goal', plan: 'Plan' } as const

/** What the card's owner may do from it: Start (or why not), and ask lead in the thread. */
export type ProposalActions = {
  /** Null when Start may be pressed; else why not, in the owner's words. */
  started?: boolean
  cantStart: string | null
  /** Posts a reply to lead in the work thread: null when it was refused. */
  ask: (text: string) => Promise<unknown>
  onStarted: (started: Started) => void
}

/** A proposal's fields as lead's block holds them, for checking an edit by the same rules (parseProposal). */
const asBlock = (proposal: Proposal): string => {
  const { suggestSplit: _split, stages: _stages, ...value } = proposal
  return `\`\`\`${PROPOSAL_TAG}\n${JSON.stringify(value)}\n\`\`\``
}

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`

/**
 * Lead's proposal (spec section 2), as a card: what the work is, one row per task with its check verbatim, who answers
 * questions, access, hosts, repo and base, budget and time limit, and lead's estimate marked as one. "Details" shows each
 * task's full text. Edit changes values here only, checked by the rules lead's block is read by; Start opens the Start
 * sheet for the card as edited, and the server says what will run. Ask lead posts the owner's words to lead in the
 * thread. More than 4 tasks are grouped into stages, the later ones folded; more than 8 suggest splitting the work.
 */
export function ProposalCard(props: { proposal: Proposal; channel: string; thread: number; actions?: ProposalActions }) {
  const [shown, setShown] = useState(props.proposal)
  const [editing, setEditing] = useState(false)
  // Hosts and budget as typed, read once the edit is done: "a.com," and "2." are on the way to a value, not one.
  const [raw, setRaw] = useState<Raw>({ hosts: '', budget: '' })
  const [details, setDetails] = useState(false)
  const [asking, setAsking] = useState(false)
  const [sheet, setSheet] = useState<WorkCard | null>(null)
  const ids = useId()
  // Lead edited its message: the card starts again from what it says now.
  useEffect(() => setShown(props.proposal), [props.proposal])
  const checked = parseProposal(asBlock(shown))
  const wrong = 'error' in checked ? checked.error : null
  const proposal = 'error' in checked ? shown : checked
  const n = proposal.tasks.length
  // While Edit is open, typed values aren't applied yet: Start waits for Done, so it never starts from them.
  const why = props.actions?.cantStart ?? (editing ? 'Press Done to apply the edit before you start.' : wrong ? `The edit isn’t valid: ${wrong}.` : null)
  const full = proposal.access === 'full'

  const set = (change: Partial<Proposal>) => setShown((now) => ({ ...now, ...change }))
  const setTask = (at: number, change: Partial<Proposal['tasks'][number]>) => setShown((now) => ({ ...now, tasks: now.tasks.map((task, index) => (index === at ? { ...task, ...change } : task)) }))

  const row = (at: number) => {
    const task = proposal.tasks[at]!
    return (
      <li key={at} className="flex flex-col gap-0.5 py-1.5" data-task={at}>
        <div className="flex flex-wrap items-baseline gap-x-2">
          <span className="text-muted-foreground tabular-nums">{at + 1}.</span>
          <span className="min-w-0 font-medium wrap-anywhere">{task.title}</span>
          <span className="min-w-0 text-xs text-muted-foreground wrap-anywhere">as {task.worker}</span>
          {task.waitsOn.length > 0 && <span className="text-xs text-muted-foreground">waits on {task.waitsOn.map((on) => on + 1).join(', ')}</span>}
        </div>
        {editing ? (
          <Field className="ps-5">
            <Input aria-label={`Task ${at + 1} title`} value={task.title} onChange={event => setTask(at, { title: event.target.value })} />
            <Textarea aria-label={`Task ${at + 1} instructions`} value={task.text} onChange={event => setTask(at, { text: event.target.value })} />
            {at > 0 && <fieldset className="flex flex-wrap gap-2 text-xs">
              <legend>Wait for</legend>
              {proposal.tasks.slice(0, at).map((_, index) => <label key={index}>
                <input type="checkbox" checked={task.waitsOn.includes(index)} onChange={event => setTask(at, {
                  waitsOn: event.target.checked ? [...task.waitsOn, index] : task.waitsOn.filter(i => i !== index),
                })} /> Task {index + 1}
              </label>)}
            </fieldset>}
            <FieldLabel htmlFor={`${ids}-check-${at}`} className="text-xs">Check for task {at + 1}</FieldLabel>
            <Input id={`${ids}-check-${at}`} size="sm" className="font-mono" value={task.check ?? ''} placeholder="no check" autoComplete="off" spellCheck={false} onChange={(event) => setTask(at, { check: event.target.value === '' ? null : event.target.value })} />
          </Field>
        ) : (
          <div className="ps-5 text-xs">
            {task.check ? <>check: <code className="break-all">{task.check}</code></> : <span className="text-muted-foreground">no check</span>}
          </div>
        )}
        {details && <p className="ps-5 text-sm whitespace-pre-wrap wrap-anywhere" data-slot="task-text">{task.text}</p>}
      </li>
    )
  }

  return (
    <Card size="xs" variant="outline" data-slot="proposal-card" data-full={full ? '' : undefined} className={cn('my-2 max-w-xl gap-2 bg-raise/50 whitespace-normal', full && 'border-destructive')} aria-label={`lead’s proposal: ${proposal.title}`} role="group">
      <CardHeader className="flex flex-col gap-0.5">
        <span className="text-xs text-muted-foreground">Lead’s proposal · {TYPE_NAMES[proposal.type]} · {plural(n, 'task')}{proposal.estimate !== null && <> · about ${proposal.estimate} (lead’s estimate)</>}</span>
        <span dir="auto" className="font-semibold text-balance wrap-anywhere">{proposal.title}</span>
        {props.actions?.started && <span className="text-xs text-muted-foreground">Original proposal · already started. See work details for approved settings.</span>}
        {proposal.suggestSplit && <span role="note" className="text-sm text-warn">More than 8 tasks: consider splitting this into smaller pieces of work.</span>}
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        {proposal.stages && !editing ? (
          proposal.stages.map((stage, index) => {
            const label = `Stage ${index + 1} · ${stage.length === 1 ? '1 task' : `${stage.length} in parallel`}`
            return index === 0 ? (
              <section key={index} aria-label={label}>
                <h4 className="text-xs font-medium text-muted-foreground">{label}</h4>
                <ol className="divide-y">{stage.map(row)}</ol>
              </section>
            ) : (
              <details key={index} aria-label={label}>
                <summary className="cursor-pointer py-1.5 text-xs font-medium text-muted-foreground">{label}</summary>
                <ol className="divide-y">{stage.map(row)}</ol>
              </details>
            )
          })
        ) : (
          <ol className="divide-y">{proposal.tasks.map((_, at) => row(at))}</ol>
        )}
        {editing ? (
          <>
          <Button size="sm" variant="outline" disabled={n >= LIMITS.tasks} onClick={() => set({
            type: 'plan', stages: null, tasks: [...proposal.tasks, { title: '', text: '', worker: proposal.tasks[0]!.worker, waitsOn: [], check: null }],
          })}>Add task</Button>
          {n > 1 && <Button size="sm" variant="ghost" onClick={() => set({ stages: null, tasks: proposal.tasks.slice(0,-1) })}>Remove last task</Button>}
          <Settings proposal={proposal} set={set} raw={raw} setRaw={(change) => setRaw((now) => ({ ...now, ...change }))} />
          </>
        ) : (
          <DescriptionList size="sm">
            <Item term="Questions go to">{proposal.questions === 'lead' ? 'lead first' : 'me'}</Item>
            <Item term="Access"><span className={cn(full && 'font-medium text-destructive')}>{full ? 'Full access' : 'Sandboxed'}</span></Item>
            <Item term="Hosts"><span className="wrap-anywhere">{proposal.hosts.length ? proposal.hosts.join(', ') : 'board only'}</span></Item>
            <Item term="Repo"><span className="font-mono break-all">{proposal.repo}</span> at <span className="font-mono break-all">{proposal.base}</span></Item>
            <Item term="Budget">${proposal.budget} a task · ${Number((proposal.budget * n).toFixed(2))} total</Item>
            <Item term="Time limit">{proposal.timeout}</Item>
          </DescriptionList>
        )}
        {why && props.actions && !props.actions.started && <p className="text-sm text-pretty text-muted-foreground" role="note">{why}</p>}
      </CardContent>
      {props.actions && !props.actions.started && (
        <CardFooter className="flex flex-col items-stretch gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <Button size="sm" variant={full ? 'destructive' : 'default'} disabled={why !== null} onClick={(event) => { event.stopPropagation(); setSheet(proposalToCard(proposal, props.channel, props.thread)) }}>Start</Button>
            <Button size="sm" variant="outline" aria-pressed={editing} onClick={() => {
              if (editing) set({ hosts: raw.hosts.split(/[\s,]+/).filter(Boolean), budget: raw.budget.trim() === '' ? Number.NaN : Number(raw.budget) })
              else setRaw({ hosts: shown.hosts.join(', '), budget: String(shown.budget) })
              setEditing(!editing)
            }}>{editing ? 'Done' : 'Edit'}</Button>
            <Button size="sm" variant="outline" aria-expanded={asking} onClick={() => setAsking((now) => !now)}>Ask lead</Button>
            <span className="flex-1" />
            <Button size="sm" variant="ghost" tone="quiet" aria-expanded={details} onClick={() => setDetails((now) => !now)}>Details</Button>
          </div>
          {asking && <AskLead ask={props.actions.ask} done={() => setAsking(false)} />}
          <StartSheet card={sheet} onClose={() => setSheet(null)} onStarted={(started) => { setSheet(null); props.actions!.onStarted(started) }} />
        </CardFooter>
      )}
    </Card>
  )
}

function Item(props: { term: string; children: React.ReactNode }) {
  return (
    <DescriptionListItem>
      <DescriptionListTerm className="shrink-0">{props.term}</DescriptionListTerm>
      <DescriptionListDetails className="min-w-0 wrap-anywhere">{props.children}</DescriptionListDetails>
    </DescriptionListItem>
  )
}

/** Hosts and budget as the owner types them. */
type Raw = { hosts: string; budget: string }

/** The card's settings as fields, changed here only. Hosts and budget are kept as typed (`raw`) until Done. */
function Settings(props: { proposal: Proposal; set: (change: Partial<Proposal>) => void; raw: Raw; setRaw: (change: Partial<Raw>) => void }) {
  const { proposal, set } = props
  const id = useId()
  return (
    <div className="grid grid-cols-2 gap-2">
      <Field>
        <FieldLabel htmlFor={`${id}-questions`}>Questions go to</FieldLabel>
        <NativeSelect id={`${id}-questions`} size="sm" value={proposal.questions} onChange={(event) => set({ questions: event.target.value as Proposal['questions'] })}>
          <NativeSelectOption value="lead">lead first</NativeSelectOption>
          <NativeSelectOption value="owner">me</NativeSelectOption>
        </NativeSelect>
      </Field>
      <Field>
        <FieldLabel htmlFor={`${id}-access`}>Access</FieldLabel>
        <NativeSelect id={`${id}-access`} size="sm" value={proposal.access} onChange={(event) => set({ access: event.target.value as Proposal['access'] })}>
          <NativeSelectOption value="sandboxed">Sandboxed</NativeSelectOption>
          <NativeSelectOption value="full">Full access</NativeSelectOption>
        </NativeSelect>
      </Field>
      <Field className="col-span-2">
        <FieldLabel htmlFor={`${id}-hosts`}>Hosts</FieldLabel>
        <Input id={`${id}-hosts`} size="sm" className="font-mono" value={props.raw.hosts} autoComplete="off" spellCheck={false} onChange={(event) => props.setRaw({ hosts: event.target.value })} />
      </Field>
      <Field className="col-span-2">
        <FieldLabel htmlFor={`${id}-repo`}>Repo</FieldLabel>
        <Input id={`${id}-repo`} size="sm" className="font-mono" value={proposal.repo} autoComplete="off" spellCheck={false} onChange={(event) => set({ repo: event.target.value })} />
      </Field>
      <Field>
        <FieldLabel htmlFor={`${id}-base`}>Base</FieldLabel>
        <Input id={`${id}-base`} size="sm" className="font-mono" value={proposal.base} autoComplete="off" spellCheck={false} onChange={(event) => set({ base: event.target.value })} />
      </Field>
      <Field>
        <FieldLabel htmlFor={`${id}-budget`}>Budget, $ a task</FieldLabel>
        <Input id={`${id}-budget`} size="sm" inputMode="decimal" value={props.raw.budget} autoComplete="off" onChange={(event) => props.setRaw({ budget: event.target.value })} />
      </Field>
      <Field>
        <FieldLabel htmlFor={`${id}-timeout`}>Time limit</FieldLabel>
        <Input id={`${id}-timeout`} size="sm" className="font-mono" value={proposal.timeout} autoComplete="off" spellCheck={false} onChange={(event) => set({ timeout: event.target.value })} />
      </Field>
    </div>
  )
}

/** Free words to lead, posted in the work thread: "merge 3 and 4". Enter sends, Shift+Enter is a new line. */
function AskLead(props: { ask: (text: string) => Promise<unknown>; done: () => void }) {
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const send = async () => {
    if (text.trim() === '' || sending) return
    setSending(true)
    const answer = await props.ask(text.trim())
    setSending(false)
    if (answer !== null) {
      setText('')
      props.done()
    }
  }
  return (
    <div className="flex items-end gap-1.5">
      <Textarea
        autoFocus
        aria-label="Ask lead"
        placeholder="Ask lead to change it: merge 3 and 4"
        value={text}
        disabled={sending}
        className="min-h-10"
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
          event.preventDefault()
          void send()
        }}
      />
      <Button size="sm" isLoading={sending} disabled={text.trim() === ''} onClick={() => void send()}>
        Send <CornerDownLeft data-icon="inline-end" />
      </Button>
    </div>
  )
}
