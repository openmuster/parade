// Lead, the coordinator of approved work. Inside a job whose card says "questions: lead first", a worker's question
// or approval hold wakes lead (the one wake not started by the owner: docs/02-agents/01-how-an-agent-is-woken.md).
// Lead can't write to the owner's tasks (muster answers `task_not_owned`), so it only decides, in a fenced
// `parade-lead` block in its reply, and the host applies that decision as the owner, under caps kept in the job
// file. Lead read a worker's words to decide, so its reply is steerable: the host acts on it only in the thread of
// a task that is waiting on lead right now, once per block, and sends anything touchy to the owner instead.
import { actorKind, command, type Board, type Duration, type Message, type Watch, type WatchContext } from '@openmuster/muster'
import { config } from '../parade.config.ts'
import { updateJob } from './job-write.ts'
import { boardOf, jobOfTask, type Job } from './jobs.ts'
import { askIndex, ASKED, type Ask } from './questions.ts'
import { stateDir } from './activity.ts'
import { APPROVAL, ESCALATE_AFTER, routeOf } from './routing.ts'
import { LEAD, outsideInTask, ownRunMessages, validWorker } from './trust.ts'
import type { Decision } from './wake.ts'

type Env = Record<string, string | undefined>

export { LEAD }
/** Lead's answers applied per task, and per job, before the owner is asked instead. */
export const TASK_CAP = 3
export const JOB_CAP = 20

export type LeadReply =
  | { do: 'answer'; text: string }
  | { do: 'approve'; text: string }
  | { do: 'escalate'; question: string; options: { label: string; leadsTo: string }[]; pick: number | null; blocks: number[] }

/** A question about any of these is the owner's to answer, whatever lead says. */
export const SENSITIVE = /\b(scope|dependenc|repo|network|secret|credential|token|permission|budget|access)\w*/i

const FENCE = /^```parade-lead[ \t]*\r?\n([\s\S]*?)\r?\n```[ \t]*$/gm

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const words = (value: unknown): value is string => typeof value === 'string' && value.trim() !== ''

/**
 * Lead's decision, from the one `parade-lead` block in its reply. Null when there is none, more than one (lead may
 * be quoting a worker's), or it isn't exactly one of the three shapes: an escalation has 2 to 4 options and a pick,
 * counted from 0, that is one of them or null.
 */
export function parseLeadReply(text: string): LeadReply | null {
  const blocks = [...text.matchAll(FENCE)]
  if (blocks.length !== 1) return null
  let value: unknown
  try {
    value = JSON.parse(blocks[0]![1]!)
  } catch {
    return null
  }
  if (!isObject(value)) return null
  if (value.do === 'answer' || value.do === 'approve') return words(value.text) ? { do: value.do, text: value.text.trim() } : null
  if (value.do !== 'escalate') return null
  const { question, options, pick, blocks: held } = value
  if (!words(question) || !Array.isArray(options) || options.length < 2 || options.length > 4) return null
  if (!options.every((option) => isObject(option) && words(option.label) && words(option.leadsTo))) return null
  if (pick !== null && !(typeof pick === 'number' && Number.isInteger(pick) && pick >= 0 && pick < options.length)) return null
  if (!Array.isArray(held) || !held.every((id) => typeof id === 'number' && Number.isInteger(id) && id > 0)) return null
  return {
    do: 'escalate',
    question: question.trim(),
    options: (options as { label: string; leadsTo: string }[]).map((option) => ({ label: option.label.trim(), leadsTo: option.leadsTo.trim() })),
    pick: pick as number | null,
    blocks: held as number[],
  }
}

/**
 * Words the host posts as the owner on lead's or a worker's behalf name nobody: a mention there would wake an agent on
 * the owner's word. muster settles `@[id]` and a plain `@handle` alike, so every run of `@` before `[` goes, and every
 * other `@` becomes a fullwidth `＠`, which no handle starts with.
 */
export const unnamed = (text: string): string => text.replace(/@+\[/g, '[').replaceAll('@', '\uFF20')

/** What the owner is told when the host, not lead, sends a question up. */
const escalation = (taskId: number, reason: string): string => `Needs your answer on #${taskId}: ${reason}. The question is above in this thread.`

/** Lead's escalation in the fixed shape: one question, its options with where each leads, lead's pick, what stays blocked. */
function formatted(reply: Extract<LeadReply, { do: 'escalate' }>, taskId: number): string {
  const options = reply.options.map((option, index) => `${String.fromCharCode(65 + index)}. ${option.label}: ${option.leadsTo}${reply.pick === index ? " (lead's pick)" : ''}`)
  const blocks = reply.blocks.length > 0 ? reply.blocks : [taskId]
  return unnamed(`Needs your answer, from lead: ${reply.question}\n\n${options.join('\n')}\n\nBlocks ${blocks.map((id) => `#${id}`).join(', ')}.`)
}

/** Why lead's answers have run out, if they have. Counted in the job file, which no agent can write. */
function capReason(job: Job, taskId: number): string | null {
  if ((job.answers[taskId] ?? 0) >= TASK_CAP) return `lead has answered this task ${TASK_CAP} times`
  if (Object.values(job.answers).reduce((sum, count) => sum + count, 0) >= JOB_CAP) return `lead has answered ${JOB_CAP} times in this job`
  return null
}

/** Why a question is the owner's whatever lead would say, if it is. */
function autoReason(input: { job: Job; taskId: number; question: string; outside: boolean }): string | null {
  if (input.outside) return 'the thread has words from outside in it'
  if (input.question.trim() === '') return "the worker didn't say what it asks"
  const named = input.question.match(SENSITIVE)
  if (named) return `it is about scope, access, secrets or money ("${named[0]}")`
  return capReason(input.job, input.taskId)
}

/**
 * What the host does with lead's reply: apply it as the owner, or send the question to the owner with the reason.
 * `kind`, the hold the task is under: an approval only releases an approval hold, and an answer only a question.
 */
export function decideLead(input: { reply: LeadReply | null; job: Job; taskId: number; question: string; outside: boolean; kind?: string }): { apply: 'answer' | 'approve'; text: string } | { escalate: string } {
  const { reply, taskId } = input
  if (reply === null) return { escalate: escalation(taskId, "lead couldn't phrase this") }
  if (reply.do === 'escalate') return { escalate: formatted(reply, taskId) }
  const reason = autoReason(input)
  if (reason) return { escalate: escalation(taskId, reason) }
  if (input.kind !== undefined) {
    if (reply.do === 'approve' && input.kind !== APPROVAL) return { escalate: escalation(taskId, `lead tried to approve it, but #${taskId} asks a question`) }
    if (reply.do === 'answer' && input.kind === APPROVAL) return { escalate: escalation(taskId, `lead tried to answer it, but #${taskId} waits for approval`) }
  }
  return { apply: reply.do, text: reply.text }
}

/** The blocks a decision was applied to, by state folder, job, task and place in the log: one decision each. */
const decided = new Set<string>()

/** The block a task waits on now, for lead or the owner, and its thread; null when it waits on nothing. */
async function currentBlock(team: Board, id: number): Promise<{ ask: Ask; read: Awaited<ReturnType<Board['readThread']>> } | null> {
  const ask = (await askIndex(team)).asked.get(id)
  if (!ask) return null
  const read = await team.readThread({ id }).catch(() => null)
  const task = read?.task
  if (!read || !task || task.state !== 'blocked' || task.hold?.kind !== ask.kind) return null
  // A person's hold, of either kind, is the owner's own: never lead's to settle.
  if (actorKind(ask.by) !== 'agent') return null
  return { ask, read }
}

/**
 * Applies a decision as the owner: an answer or approval is the owner's `answer`, attributed to lead and counted in
 * the job; an escalation marks the job, so the question routes to the owner, and says so in the thread. Done inside
 * the job's write queue, with the job as it is now: a task already escalated, or past its caps by now, is not
 * answered. With `block`, it acts only while the task still waits on that block, and only once for it.
 */
export async function applyLead(team: Board, job: Job, taskId: number, decision: ReturnType<typeof decideLead>, opts: { env?: Env; kind?: string; block?: { read: Board; seq: number }; log?: (line: string) => void } = {}): Promise<void> {
  const log = opts.log ?? ((line: string) => void process.stderr.write(`parade: lead: ${line}\n`))
  // Never expected: unnamed() leaves nothing muster settles as a mention. Said loudly if it ever does.
  const named = (message: Message | undefined): void => {
    if (message && message.mentions.length > 0) log(`WARNING: the host's message ${message.id} in #${taskId} names ${message.mentions.join(', ')}: it was meant to name nobody`)
  }
  const said: { text: string | null } = { text: null }
  const key = opts.block ? `${stateDir(opts.env)}:${job.id}:${taskId}:${opts.block.seq}` : null
  await updateJob(job.id, async (fresh) => {
    if (fresh.escalated.includes(taskId)) return
    if (key !== null && decided.has(key)) return
    if (opts.block && (await currentBlock(opts.block.read, taskId))?.ask.seq !== opts.block.seq) return
    let todo = decision
    const cap = 'apply' in todo ? capReason(fresh, taskId) : null
    if (cap) todo = { escalate: escalation(taskId, cap) }
    if ('escalate' in todo) {
      fresh.escalated.push(taskId)
      said.text = unnamed(todo.escalate)
    } else {
      const answered = await team.taskAnswer({ ids: [taskId], text: `lead answered: ${unnamed(todo.text)}`, kind: todo.apply === 'approve' ? APPROVAL : ASKED })
      const done = answered.answered.find((entry) => entry.task.id === taskId)
      named(done?.reply)
      if (done) fresh.answers[taskId] = (fresh.answers[taskId] ?? 0) + 1
    }
    if (key !== null) decided.add(key)
  }, opts.env)
  // After the job is saved: should this fail, the question is still the owner's, and shows as one.
  if (said.text !== null) named(await team.reply({ to: taskId, text: said.text }))
}

/**
 * What lead's answer is checked against: the question (the hold's reason, or else the last words the task's own run
 * wrote in its thread) and whether the thread holds words from outside, by lib/trust.ts's rule. A task whose card
 * names a worker parade doesn't run as counts as outside.
 */
async function factsOf(team: Board, job: Job, id: number, block: NonNullable<Awaited<ReturnType<typeof currentBlock>>>): Promise<{ question: string; outside: boolean }> {
  const owner = (await team.whoami()).principal
  const worker = job.tasks.find((task) => task.id === id)?.worker
  const ownRun = await ownRunMessages(team, id, worker)
  const messages: Message[] = [block.read.message, ...block.read.replies].filter((message) => !message.deleted)
  const reason = block.read.task?.hold?.reason?.trim() ?? ''
  const question = reason || (messages.filter((message) => ownRun.has(message.id)).at(-1)?.text ?? '')
  const outside = (job.outside ?? []).includes(id) || worker === undefined || !validWorker(worker) || messages.some((message) => outsideInTask(message, owner, ownRun))
  return { question, outside }
}

/**
 * Whether `lib/wake.ts`, started with `PARADE_WAKE_REASON=asked`, may wake lead on this thread: it is lead being
 * woken, the thread is a task in a job whose questions go to lead, the task waits on a question or approval, routing
 * still gives it to lead, and nothing from outside is in the thread. Anything else wakes no one.
 */
export async function askedDecision(team: Board, thread: number, profile: string, env: Env, now: number): Promise<Decision> {
  if (profile !== LEAD || env.PARADE_WAKE_AS !== LEAD) return { wake: false, why: 'a question wakes lead and no other agent' }
  const job = jobOfTask(await boardOf(team), thread, env)
  if (!job || job.questions !== 'lead') return { wake: false, why: 'it is not a task in work whose questions go to lead' }
  const block = await currentBlock(team, thread)
  if (!block) return { wake: false, why: 'the task is not waiting on a question' }
  if (routeOf({ kind: block.ask.kind, job, taskId: thread, askedAt: block.ask.at, now }) !== 'lead') return { wake: false, why: "the question is the owner's now" }
  if ((await factsOf(team, job, thread, block)).outside) return { wake: false, why: 'the thread has words from outside in it' }
  return { wake: true, on: block.read.message }
}

export type LeadOptions = {
  /** The host's own board, for reads and for the timer, which outlives the run that set it. Default: the run's. */
  team?: () => Board
  env?: Env
  now?: () => number
  /** How the 10-minute timer is set. Default: an unref'd setTimeout. */
  schedule?: (run: () => Promise<void>, ms: number) => void
  log?: (line: string) => void
}

/**
 * Lead's two watchers. `parade-lead-ask`: a worker blocked a task in a lead-first job; the host sends it to the
 * owner itself when it must (outside text, a touchy question, the caps), else wakes lead on the task's thread and
 * sets a timer for when lead's time is up. `parade-lead-reply`: lead replied in such a thread; the host applies its
 * decision, if the reply is one it may act on. Neither has an `as`: what they write is the owner's.
 */
export function leadWatchers(opts: LeadOptions & { wake: { script: () => string; pass: string[] } }): Record<string, Watch> {
  const env = opts.env ?? process.env
  const now = opts.now ?? Date.now
  const log = opts.log ?? ((line: string) => void process.stderr.write(`parade: lead: ${line}\n`))
  /** The block lead was last woken for, per task. Lost on a restart, which leaves the question to the owner. */
  const wokenFor = new Map<number, number>()
  const schedule = opts.schedule ?? ((run: () => Promise<void>, ms: number) => void setTimeout(() => void run().catch((error: unknown) => log(String(error))), Math.max(0, ms)).unref())

  /** Lead's time is up: if the task still waits on the same block and nothing was decided, the owner is asked. */
  const quiet = (team: Board, id: number, seq: number) => async (): Promise<void> => {
    const job = jobOfTask(await boardOf(team), id, env)
    if (!job || job.questions !== 'lead') return
    await applyLead(team, job, id, { escalate: escalation(id, "lead didn't answer within 10 minutes") }, { env, log, block: { read: team, seq } })
  }

  async function asked(context: WatchContext): Promise<void> {
    const { event } = context
    const id = (event.data as { id?: unknown }).id
    const kind = (event.data as { kind?: unknown }).kind
    if (typeof id !== 'number' || (kind !== ASKED && kind !== APPROVAL)) return
    // A person's hold, of either kind, is the owner's own.
    if (actorKind(event.by) !== 'agent') return
    const team = opts.team?.() ?? context.board
    const job = jobOfTask(await boardOf(team), id, env)
    if (!job || job.questions !== 'lead') return
    if (routeOf({ kind, job, taskId: id, askedAt: event.at, now: now() }) !== 'lead') return
    const block = await currentBlock(team, id)
    // Moved on, or blocked again since: a later block is an event of its own.
    if (!block || block.ask.seq !== event.seq) return
    const facts = await factsOf(team, job, id, block)
    const reason = autoReason({ job, taskId: id, ...facts })
    if (reason) return applyLead(context.board, job, id, { escalate: escalation(id, reason) }, { env, log, block: { read: team, seq: event.seq } })
    // Set before the wake, which may take as long as a session does.
    schedule(quiet(team, id, event.seq), Date.parse(event.at) + ESCALATE_AFTER - now())
    wokenFor.set(id, event.seq)
    await command([
      '/usr/bin/env', `MUSTER_PROFILE=${LEAD}`, `PARADE_WAKE_AS=${LEAD}`, 'PARADE_WAKE_REASON=asked',
      process.execPath, opts.wake.script(), String(id),
    ], { env: opts.wake.pass })(context)
  }

  async function replied(context: WatchContext): Promise<void> {
    const { event } = context
    if (event.type !== 'message.posted' || !event.message || typeof event.thread !== 'number') return
    const team = opts.team?.() ?? context.board
    const id = event.thread
    const ignore = (why: string): void => log(`reply ${event.message!.id} in #${id} ignored: ${why}`)
    // Who wrote it is the board's word, never the text's.
    if (event.by.profile !== LEAD || event.by.principal !== (await team.whoami()).principal) return ignore('not by lead')
    const job = jobOfTask(await boardOf(team), id, env)
    if (!job || job.questions !== 'lead') return ignore('not in a task of work whose questions go to lead')
    if (job.escalated.includes(id)) return ignore('the question is the owner\'s')
    const block = await currentBlock(team, id)
    if (!block) return ignore('the task is not waiting')
    if (event.seq < block.ask.seq) return ignore('written before the task asked')
    // Lead answers the block it was woken for: a reply to an earlier one that lands after a new block isn't this one's.
    if (wokenFor.get(id) !== block.ask.seq) return ignore('lead was not woken for the block the task waits on now')
    // Too late: the owner is shown the question once lead's time is up, whether or not the timer said so.
    if (routeOf({ kind: block.ask.kind, job, taskId: id, askedAt: block.ask.at, now: now() }) !== 'lead') return ignore('lead\'s time is up: the question is the owner\'s')
    const facts = await factsOf(team, job, id, block)
    const decision = decideLead({ reply: parseLeadReply(event.message.text), job, taskId: id, ...facts, kind: block.ask.kind })
    await applyLead(context.board, job, id, decision, { env, log, kind: block.ask.kind, block: { read: team, seq: block.ask.seq } })
  }

  return {
    'parade-lead-ask': { tail: { types: ['task.blocked'], kinds: [ASKED, APPROVAL] }, timeout: config.wakeTimeout as Duration, run: asked },
    'parade-lead-reply': { tail: { types: ['message.posted'], by: LEAD }, timeout: '2m', run: replied },
  }
}
