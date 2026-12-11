// What the work view shows of each work and each of its tasks (spec section 7): one state per task, with the line
// that says why, read from the job's record of its runs (the supervisor's registry) plus the task as the board has it
// now, never from presence. A line is a worker's or the board's words, so it goes through redact(), and the run logs
// in the jobs folder are never read: the page gets one line from the thread, the hold or the result.
import { actorKind, type Board, type Message, type Task } from '@openmuster/muster'
import { titleOf } from './brief.ts'
import { hostRunsWork, hostUrl } from './host-record.ts'
import { boardJobs, boardOf, taskBranch, type Job, type JobTask } from './jobs.ts'
import { parseEscalation, type Escalation } from './lead.ts'
import { askIndex, ASKED, type Ask } from './questions.ts'
import { redact } from './redact.ts'
import { APPROVAL, routeOf } from './routing.ts'
import { alive } from './supervisor.ts'

type Env = Record<string, string | undefined>

export type WorkTaskState = 'working' | 'lead' | 'needs' | 'checkFailed' | 'stopped' | 'waiting' | 'done'

/** A work's state is its most urgent task's, in this order. */
export const URGENCY: readonly WorkTaskState[] = ['needs', 'checkFailed', 'stopped', 'lead', 'working', 'waiting', 'done']

export type WorkTask = {
  id: number
  title: string
  state: WorkTaskState
  /** One line, redacted: the worker's latest, the question, the check's output, the failure or the result. */
  line: string
  /** Check failed: which attempt failed last, of how many, and the command the owner approved. */
  attempt?: number
  attempts?: number
  check?: string | null
  /** Stopped: the code its last run exited with, when the host saw it. */
  exit?: number
  /** Stopped: the supervisor gave up relaunching it (`pnpm job retry` clears it). */
  stalled?: true
  /** Done: the branch its work was brought in on. */
  branch?: string
  /** Lead deciding: since when (ISO). */
  since?: string
  /** Needs you: the block an answer answers (its place in the log), when it asks something. */
  asked?: number
  /** Needs you: the kind of a hold that asks nothing (a runner's or the host's), to be settled in its thread. */
  hold?: string
  /** Needs you: what the host sent up, lead's options and pick or the host's reason. */
  escalation?: Escalation | null
}

export type WorkSummary = { id: string; title: string; channel: string; thread: number | null; closed: boolean; questions: 'lead' | 'owner'; state: WorkTaskState; tasks: WorkTask[] }

/** `hostDown`: no host runs approved work, so nothing starts or stops by itself, and the page's work actions are off. */
export type WorkList = { hostDown: boolean; jobs: WorkSummary[] }

/** How long a line runs. */
const LINE = 200

/** The first line that says something, redacted, cut to LINE. */
export const lineOf = (text: string | null | undefined): string => {
  const first = redact(text ?? '').split('\n').find((line) => line.trim() !== '')?.trim() ?? ''
  return first.length > LINE ? `${first.slice(0, LINE - 1)}…` : first
}

/** The runner's report of a check that failed: `check failed (attempt n of m): …`, with the output fenced after it. */
const REPORT = /^check failed \(attempt \d+ of \d+\)/

/** What a failing check said last: the last line of the output the runner fenced in its report, else its first line. */
export function excerptOf(report: string): string {
  const fenced = /```\n([\s\S]*?)\n```/.exec(report)?.[1]
  const lines = redact(fenced ?? '').split('\n').filter((line) => line.trim() !== '')
  return lineOf(lines.at(-1) ?? report)
}

/** What a task's thread says, read once, for the line. Only the worker's words and the owner's own (the host's posts). */
export type Said = {
  /** The worker's latest message. */
  worker: string | null
  /** The runner's latest report of a failing check. */
  report: string | null
  /** The host's latest escalation to the owner, parsed. */
  escalation: Escalation | null
  /** A branch named in the thread, for a done task when no host says its serve's address. */
  branch: string | null
}

export const NOTHING_SAID: Said = { worker: null, report: null, escalation: null, branch: null }

export function saidOf(messages: Message[], worker: string, owner: string, id: number): Said {
  const said: Said = { ...NOTHING_SAID }
  const branch = new RegExp(`\\bmuster/[0-9a-f]{8}/${id}\\b`)
  for (const message of messages) {
    if (message.deleted) continue
    const mine = message.by.principal === owner
    if (mine && message.by.profile === worker) {
      if (REPORT.test(message.text)) said.report = message.text
      else said.worker = message.text
    }
    if (mine && message.by.profile === null) said.escalation = parseEscalation(message.text, id) ?? said.escalation
    const named = branch.exec(message.text)?.[0]
    if (named && mine) said.branch = named
  }
  return said
}

/**
 * One task's state. Total: every board state and run record gives one. In order: a settled task (done, failed,
 * canceled) says how it ended; work that was stopped stops the rest; a hold wins over a run's exit (a run that ends
 * in a block exits 1, which is no crash), and goes to lead or the owner as the routing rule says; a stall, a task
 * waiting on others or not yet started; and a claimed task works while the run recorded for it lives.
 */
export function taskState(input: { job: Job; entry: JobTask; task: Task | null; title: string; ask: Ask | null; live: boolean; said: Said; served: string | null; now: number }): WorkTask {
  const { job, entry, task, title, ask, live, said, now } = input
  const id = entry.id
  const run = job.runs[id]
  const base = { id, title }
  const exit = run?.exit !== undefined ? { exit: run.exit } : {}
  if (!task) return { ...base, state: 'stopped', line: `#${id} isn't on the board` }
  if (task.state === 'completed') {
    const branch = input.served ? taskBranch(input.served, id) : said.branch
    return { ...base, state: 'done', line: lineOf(task.result) || 'Done', ...(branch ? { branch } : {}) }
  }
  if (task.state === 'canceled') return { ...base, state: 'stopped', line: 'Canceled' }
  if (task.state === 'failed') {
    if (task.failKind === 'verify_failed') {
      return { ...base, state: 'checkFailed', line: said.report ? excerptOf(said.report) : lineOf(task.reason), attempt: task.check?.failed ?? 0, attempts: task.check?.attempts ?? 0, check: entry.check }
    }
    return { ...base, state: 'stopped', line: lineOf(task.reason) || 'Failed', ...exit }
  }
  if (job.closed) return { ...base, state: 'stopped', line: 'The work was stopped: nothing more of it runs' }
  if (task.state === 'blocked') {
    const kind = task.hold?.kind ?? ''
    const reason = lineOf(task.hold?.reason)
    const asking = (kind === ASKED || kind === APPROVAL) && ask !== null && ask.kind === kind
    if (!asking) return { ...base, state: 'needs', line: reason || `Held: ${kind}`, hold: kind }
    // An agent's question goes where the routing rule says; a person's hold (the host's, the owner's) is the owner's.
    if (actorKind(ask.by) === 'agent' && routeOf({ kind, job, taskId: id, askedAt: ask.at, now }) === 'lead') return { ...base, state: 'lead', line: reason || 'lead is deciding', since: ask.at }
    return { ...base, state: 'needs', line: reason || lineOf(said.worker) || (kind === APPROVAL ? 'Waits for your approval' : 'Asks you something'), asked: ask.seq, escalation: said.escalation, ...(kind === APPROVAL ? { hold: kind } : {}) }
  }
  if (run?.stalled) return { ...base, state: 'stopped', line: 'Its runs kept ending with nothing done: the host stopped starting it', stalled: true, ...exit }
  if (task.state === 'waiting') return { ...base, state: 'waiting', line: `Waiting on ${task.needs.map((need) => `#${need}`).join(', ')}` }
  if (task.state === 'ready') return live ? { ...base, state: 'working', line: 'Starting' } : { ...base, state: 'waiting', line: "Ready: parade's host starts it" }
  // Claimed: working while its recorded run lives. A run recorded and gone left its claim behind.
  if (run && (run.state === 'exited' || !live)) return { ...base, state: 'stopped', line: lineOf(said.worker) || 'Its run ended', ...exit }
  return { ...base, state: 'working', line: lineOf(said.worker) || (task.verifying ? 'Checking' : 'Working') }
}

/** A work's state: its most urgent task's. A work with no tasks is done. */
export const workState = (tasks: WorkTask[]): WorkTaskState => URGENCY.find((state) => tasks.some((task) => task.state === state)) ?? 'done'

/** Every work on this board, the latest first, each task's state read now. */
export async function workList(team: Board, env: Env = process.env, now: number = Date.now()): Promise<WorkList> {
  const hostDown = !hostRunsWork(env)
  const here = await boardOf(team)
  const jobs = boardJobs(here, env)
  if (jobs.length === 0) return { hostDown, jobs: [] }
  const owner = (await team.whoami()).principal
  const served = hostUrl(env)
  const index = await askIndex(team)
  const read = (id: number) => team.readThread({ id }).catch(() => null)
  const out: WorkSummary[] = []
  for (const job of jobs) {
    const tasks: WorkTask[] = []
    let first: string | null = null
    for (const entry of job.tasks) {
      const thread = await read(entry.id)
      const text = thread?.message.text ?? ''
      first ??= titleOf(text)
      const run = job.runs[entry.id]
      const live = run?.state === 'running' && run.pid !== null && alive(run.pid, entry.id)
      const said = thread ? saidOf([thread.message, ...thread.replies], entry.worker, owner, entry.id) : NOTHING_SAID
      tasks.push(taskState({ job, entry, task: thread?.task ?? null, title: lineOf(titleOf(text)) || `#${entry.id}`, ask: index.asked.get(entry.id) ?? null, live, said, served, now }))
    }
    const root = job.thread !== undefined ? await read(job.thread) : null
    const title = lineOf(root ? titleOf(root.message.text) : first) || job.channel
    out.push({ id: job.id, title, channel: job.channel, thread: job.thread ?? null, closed: job.closed, questions: job.questions, state: workState(tasks), tasks })
  }
  return { hostDown, jobs: out }
}
