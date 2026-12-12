// Lead's proposal (spec section 2): lead answers a work thread's root with one fenced `parade-proposal` block of JSON,
// which the page draws as a card the owner can edit and then Start. Lead read the owner's words and may have read
// others', so the block is untrusted text: it is read strictly here, field by field as lib/job-start.ts reads a card
// (lib/card-rules.ts), and anything else is shown as the text it is. A proposal is only ever shown: nothing here
// writes to the board, and nothing runs until the owner presses Start on the sheet, where the server checks the card
// again (readCardValue, and the worker against parade's own) and states what will run.
import type { Card } from './job-start.ts'
import { CONTROL, CONTROL_BUT_NEWLINE, DURATION, HOST, PROFILE } from './card-rules.ts'
import type { WorkType } from './work-type.ts'

export const PROPOSAL_TAG = 'parade-proposal'

export type ProposalTask = { title: string; text: string; worker: string; check: string | null; waitsOn: number[] }

export type Proposal = {
  type: WorkType
  title: string
  tasks: ProposalTask[]
  questions: 'lead' | 'owner'
  access: 'sandboxed' | 'full'
  hosts: string[]
  /** A full path. */
  repo: string
  base: string
  /** USD, per task's run. */
  budget: number
  timeout: string
  /** Lead's guess of the cost in USD, or null: an estimate, never a figure muster measured. */
  estimate: number | null
  /** More than SPLIT_ABOVE tasks: the card suggests splitting the work. */
  suggestSplit: boolean
  /** More than STAGES_ABOVE tasks: the task indexes by how deep they wait (stage 1 waits on nothing). Else null. */
  stages: number[][] | null
}

/** Above this many tasks the card suggests splitting the work. */
export const SPLIT_ABOVE = 8
/** Above this many tasks the card groups them into stages. */
export const STAGES_ABOVE = 4

/** The most a proposal holds, so a card stays readable and a block can't be made to hang the page. */
export const LIMITS = { tasks: 50, title: 200, text: 20_000, check: 2_000, hosts: 20, dollars: 10_000 }

/** Characters, as a person counts them: code points, not UTF-16 units. */
const chars = (text: string): number => [...text].length

const KEYS = ['type', 'title', 'tasks', 'questions', 'access', 'hosts', 'repo', 'base', 'budget', 'timeout', 'estimate']
const TASK_KEYS = ['title', 'text', 'worker', 'check', 'waitsOn']

/** The whole message, blank lines around it aside: one block, and no word outside it. */
const WHOLE = new RegExp(`^\\s*\`\`\`${PROPOSAL_TAG}[ \\t]*\\r?\\n([\\s\\S]*?)\\r?\\n\`\`\`\\s*$`)

/** Whether a message holds a proposal block, well formed or not: one by lead is drawn as the card, or as its text with why. */
export const hasProposal = (text: string): boolean => text.includes(`\`\`\`${PROPOSAL_TAG}`)

class Wrong extends Error {}
const wrong = (why: string): never => {
  throw new Wrong(why)
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** The keys `value` must have, all of them and no other. */
function exactly(value: Record<string, unknown>, keys: string[], what: string): void {
  const missing = keys.filter((key) => !(key in value))
  if (missing.length) wrong(`${what} has no ${missing.join(', ')}`)
  const extra = Object.keys(value).filter((key) => !keys.includes(key))
  if (extra.length) wrong(`${what} has fields parade doesn't know: ${extra.join(', ')}`)
}

/** Text on one line, with no control character: what the card and the sheet show as it is. At most `max` characters. */
function line(value: unknown, what: string, max: number = LIMITS.text): string {
  if (typeof value !== 'string' || value.trim() === '') wrong(`${what} must be text`)
  if (CONTROL.test(value as string)) wrong(`${what} has a control character or a line break`)
  if (chars(value as string) > max) wrong(`${what} is over ${max} characters`)
  return value as string
}

/** A number of dollars: finite, at most LIMITS.dollars. */
const dollars = (value: unknown, above: number): boolean => typeof value === 'number' && Number.isFinite(value) && value > above && value <= LIMITS.dollars

/** How deep each task waits: 0 for none, else one more than the deepest it waits on (all earlier, so already known). */
function depths(tasks: readonly { waitsOn?: readonly number[] }[]): number[] {
  const depth: number[] = []
  for (const { waitsOn = [] } of tasks) depth.push(waitsOn.length === 0 ? 0 : 1 + Math.max(...waitsOn.map((at) => depth[at]!)))
  return depth
}

/**
 * The tasks' indexes by stage: stage n holds the tasks n deep. Each waits on earlier tasks only. A stage runs once the
 * whole stage before it is done (muster's `taskPlanStages`), so a task may wait on more than it named.
 */
export function stagesOf(tasks: readonly { waitsOn?: readonly number[] }[]): number[][] {
  const stages: number[][] = []
  depths(tasks).forEach((depth, at) => (stages[depth] ??= []).push(at))
  return stages
}

function read(text: string): Proposal {
  const block = WHOLE.exec(text)
  if (!block) wrong(`a proposal is one \`${PROPOSAL_TAG}\` block and nothing else`)
  if (block![1]!.includes('```')) wrong('a proposal has no fence inside it')
  let value: unknown
  try {
    value = JSON.parse(block![1]!)
  } catch {
    wrong("its JSON doesn't parse")
  }
  if (!isObject(value)) wrong('a proposal is a JSON object')
  const proposal = value as Record<string, unknown>
  exactly(proposal, KEYS, 'the proposal')
  if (proposal.type !== 'task' && proposal.type !== 'goal' && proposal.type !== 'plan') wrong('its type must be task, goal or plan')
  const title = line(proposal.title, 'its title', LIMITS.title)
  const repo = line(proposal.repo, 'its repo', LIMITS.check)
  if (!repo.startsWith('/')) wrong('its repo must be a full path')
  const base = line(proposal.base, 'its base', LIMITS.title)
  if (proposal.access !== 'sandboxed' && proposal.access !== 'full') wrong('its access must be sandboxed or full')
  if (proposal.questions !== 'lead' && proposal.questions !== 'owner') wrong('its questions must go to lead or owner')
  if (!Array.isArray(proposal.hosts) || !proposal.hosts.every((host) => typeof host === 'string' && HOST.test(host))) wrong('its hosts must be a list of host names')
  if ((proposal.hosts as unknown[]).length > LIMITS.hosts) wrong(`it names more than ${LIMITS.hosts} hosts`)
  if (!dollars(proposal.budget, 0)) wrong(`its budget must be a number of dollars above 0, at most ${LIMITS.dollars}`)
  if (typeof proposal.timeout !== 'string' || !DURATION.test(proposal.timeout)) wrong('its timeout must be a duration such as 45m')
  if (proposal.estimate !== null && !(proposal.estimate === 0 || dollars(proposal.estimate, 0))) wrong(`its estimate must be a number of dollars, at most ${LIMITS.dollars}, or null`)
  if (!Array.isArray(proposal.tasks) || proposal.tasks.length === 0) wrong('it must have at least one task')
  if ((proposal.tasks as unknown[]).length > LIMITS.tasks) wrong(`it has more than ${LIMITS.tasks} tasks: split the work`)
  if (proposal.type !== 'plan' && (proposal.tasks as unknown[]).length !== 1) wrong(`a ${proposal.type} is exactly one task: more is a plan`)
  const tasks = (proposal.tasks as unknown[]).map((entry, at): ProposalTask => {
    const what = `task ${at + 1}`
    if (!isObject(entry)) wrong(`${what} must be an object`)
    const task = entry as Record<string, unknown>
    exactly(task, TASK_KEYS, what)
    const taskTitle = line(task.title, `${what}'s title`, LIMITS.title)
    if (typeof task.text !== 'string' || task.text.trim() === '') wrong(`${what} has no text`)
    if (CONTROL_BUT_NEWLINE.test(task.text as string)) wrong(`${what}'s text has a control character`)
    if (chars(task.text as string) > LIMITS.text) wrong(`${what}'s text is over ${LIMITS.text} characters`)
    if (typeof task.worker !== 'string' || !PROFILE.test(task.worker)) wrong(`${what}'s worker must be a profile name`)
    if (task.check !== null && (typeof task.check !== 'string' || task.check.trim() === '')) wrong(`${what}'s check must be a command, or null`)
    if (typeof task.check === 'string' && CONTROL.test(task.check)) wrong(`${what}'s check has a control character or a line break`)
    if (typeof task.check === 'string' && chars(task.check) > LIMITS.check) wrong(`${what}'s check is over ${LIMITS.check} characters`)
    const waits = task.waitsOn
    if (!Array.isArray(waits) || !waits.every((on) => typeof on === 'number' && Number.isInteger(on) && on >= 0 && on < at)) wrong(`${what} may wait only on earlier tasks, by their index from 0`)
    return { title: taskTitle, text: task.text as string, worker: task.worker as string, check: task.check as string | null, waitsOn: [...new Set(waits as number[])] }
  })
  return {
    type: proposal.type as WorkType,
    title,
    tasks,
    questions: proposal.questions as 'lead' | 'owner',
    access: proposal.access as 'sandboxed' | 'full',
    hosts: proposal.hosts as string[],
    repo,
    base,
    budget: proposal.budget as number,
    timeout: proposal.timeout as string,
    estimate: proposal.estimate as number | null,
    suggestSplit: tasks.length > SPLIT_ABOVE,
    stages: tasks.length > STAGES_ABOVE ? stagesOf(tasks) : null,
  }
}

/** Lead's proposal from a message that is one `parade-proposal` block and nothing else, or what is wrong with it. */
export function parseProposal(text: string): Proposal | { error: string } {
  try {
    return read(text)
  } catch (error) {
    if (error instanceof Wrong) return { error: error.message }
    throw error
  }
}

/**
 * The card the Start sheet is asked for: the proposal's settings, in the work's channel, naming the work thread it was
 * proposed in; each task's text is its title, a blank line, and its text, and what it waits on, when it waits.
 */
export function proposalToCard(proposal: Proposal, channel: string, thread?: number): Card {
  return {
    title: proposal.title,
    channel,
    ...(thread === undefined ? {} : { thread }),
    repo: proposal.repo,
    base: proposal.base,
    access: proposal.access,
    hosts: proposal.hosts,
    budget: proposal.budget,
    timeout: proposal.timeout,
    questions: proposal.questions,
    tasks: proposal.tasks.map((task) => ({ text: `${task.title}\n\n${task.text}`, worker: task.worker, check: task.check, ...(task.waitsOn.length > 0 ? { waitsOn: task.waitsOn } : {}) })),
  }
}

/** Only a valid proposal by the owner's lead supersedes a previous proposal. */
export function latestProposal(messages: readonly {id:number; deleted?:boolean; text:string; by:{principal:string;profile:string|null}}[], owner:string) {
  return messages.reduce((latest,m) => !m.deleted && m.by.principal === owner && m.by.profile === 'parade-lead' &&
    m.id > latest && hasProposal(m.text) && !('error' in parseProposal(m.text)) ? m.id : latest, 0)
}
