// What the work view shows of each work and each of its tasks (spec section 7): one state per task, with the line
// that says why, read from the job's record of its runs (the supervisor's registry) plus the task as the board has it
// now, never from presence. A line is a worker's or the board's words, so it goes through redact(), and the run logs
// in the jobs folder are never read: the page gets one line from the thread, the hold or the result.
import { execFile } from 'node:child_process'
import { statSync } from 'node:fs'
import { join } from 'node:path'
import { actorKind, type Board, type Message, type Task } from '@openmuster/muster'
import { stateDir } from './activity.ts'
import { titleOf } from './brief.ts'
import { hostRunsWork, hostUrl } from './host-record.ts'
import { boardJobs, boardOf, taskBranch, type Job, type JobTask } from './jobs.ts'
import { parseEscalation, type Escalation } from './lead.ts'
import { askIndex, ASKED, type Ask } from './questions.ts'
import { redact } from './redact.ts'
import { APPROVAL, routeOf } from './routing.ts'

type Env = Record<string, string | undefined>

export type WorkTaskState = 'working' | 'lead' | 'needs' | 'checkFailed' | 'stopped' | 'waiting' | 'done'

/** A work's state is its most urgent task's, in this order. */
export const URGENCY: readonly WorkTaskState[] = ['needs', 'checkFailed', 'stopped', 'lead', 'working', 'waiting', 'done']

export type WorkTask = {
  runNumber?: number
  restarting?: boolean
  id: number
  title: string
  state: WorkTaskState
  worker?: string
  approved?: boolean
  claimedAt?: string
  claimUntil?: string
  /** One line, redacted: the worker's latest, the question, the check's output, the failure or the result. */
  line: string
  report?: string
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
  /** Needs you: what the host sent up, lead's options and pick or the host's reason, redacted. Null when it was for an earlier question. */
  escalation?: Escalation | null
  /** Stopped and Check failed: what Retry or Restart does, as the jobRetry action takes it; null when it can do nothing. */
  retry?: 'stall' | 'reopen' | null
}

export type WorkSummary = { add?: { worker: string; budget: number; timeout: string; brief?: string }; combinedPending?:boolean; provider?: Job['provider']; access?: Job['access']; paused?: boolean; approvedAt?: string; budget?: number; spent?: number; id: string; title: string; channel: string; thread: number | null; closed: boolean; questions: 'lead' | 'owner'; state: WorkTaskState; tasks: WorkTask[] }

/** What the rail draws of a work. */
export type WorkBrief = Pick<WorkSummary, 'id' | 'title' | 'state' | 'thread'> & {channel?:string; alerts?:string[]; pendingDiffs?:number[]; attention?:number; active?:boolean}

/** `hostDown`: no host runs approved work, so nothing starts or stops by itself, and the page's work actions are off. */
export type WorkAll = { hostDown: boolean; jobs: WorkSummary[] }
/** GET /api/jobs: the rail's list. */
export type WorkList = { hostDown: boolean; jobs: WorkBrief[] }
/** GET /api/jobs?id=: one work in full, or null when it isn't this board's. */
export type WorkDetail = { hostDown: boolean; job: WorkSummary | null }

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
  approved?: boolean
  refusal?: string
  worker: string | null
  /** The runner's latest report of a failing check. */
  report: string | null
  /** The host's latest escalation to the owner, parsed. */
  escalation: Escalation | null
}

export const NOTHING_SAID: Said = { worker: null, report: null, escalation: null }

/** An escalation as the page may show it: every word of it redacted. */
const redactedEscalation = (escalation: Escalation): Escalation => ({
  question: escalation.question === null ? null : redact(escalation.question),
  reason: escalation.reason === null ? null : redact(escalation.reason),
  options: escalation.options.map((option) => ({ label: redact(option.label), leadsTo: redact(option.leadsTo) })),
  pick: escalation.pick,
})

/** `askedAt`: when the question the task waits on now was asked; an escalation posted before it was for an earlier one. */
export function saidOf(messages: Message[], worker: string, owner: string, id: number, askedAt: string | null = null, claimedAt?: string): Said {
  const said: Said = { ...NOTHING_SAID }
  for (const message of messages) {
    if (message.deleted) continue
    const mine = message.by.principal === owner
    if (mine && message.by.profile === worker) {
      // Muster can post this diagnostic before claiming and deduplicates it across retries.
      if (message.labels?.refused === 'sandbox_unavailable') said.refusal = 'Last reported issue: the worker couldn’t start its sandbox.'
      if (REPORT.test(message.text)) said.report = message.text
      else if (!claimedAt || message.at >= claimedAt) {
        const refused = /^mu run refused to start on this task \(([^)]+)\)/.exec(message.text)
        if (refused) {
          said.worker = refused[1] === 'sandbox_unavailable'
            ? 'The worker couldn’t start its sandbox. No changes were made by this run.'
            : 'The worker couldn’t start. Open the task thread for details.'
        } else if (!/^The worktree of .* is kept on the runner|^\s*(?:mu |git |\$ |Show with:)/i.test(message.text)) {
          said.worker = message.text
        }
      }
    }
    if (mine && message.by.profile === null && (askedAt === null || message.at >= askedAt)) {
      if (askedAt && /^approved[.!]?($|\s)/i.test(message.text.trim())) said.approved = true
      const found = parseEscalation(message.text, id)
      if (found) said.escalation = redactedEscalation(found)
    }
  }
  return said
}

/**
 * One task's state. Total: every board state and run record gives one. In order: a settled task (done, failed,
 * canceled) says how it ended; work that was stopped stops the rest; a hold wins over a run's exit (a run that ends
 * in a block exits 1, which is no crash), and goes to lead or the owner as the routing rule says; a stall, a task
 * waiting on others or not yet started; and a claimed task works while the run recorded for it lives.
 */
export function taskState(input: { job: Job; entry: JobTask; task: Task | null; title: string; ask: Ask | null; claimedAt?: string; live: boolean; said: Said; served: string | null; now: number }): WorkTask {
  const { job, entry, task, title, ask, live, said, now } = input
  const id = entry.id
  const run = job.runs[id]
  const dispatch=job.dispatch?.[id]
  const seat=job.crew?.seats[job.tasks.indexOf(entry)]
  const base = { id, title: dispatch ? title+' · '+dispatch.name+(dispatch.tip&&seat?.command?' · ✓ '+seat.command:'') : title }
  const exit = run?.exit !== undefined ? { exit: run.exit } : {}
  if (!task) return { ...base, state: 'stopped', line: `#${id} isn't on the board` }
  if (task.state === 'completed') {
    // The branch the host recorded, else the one the serve's address names, else none: a thread never names it.
    const branch = job.branches?.[id]?.branch ?? (input.served ? taskBranch(input.served, id) : null)
    return { ...base, state: 'done', line: lineOf(task.result) || 'Done', ...(task.result ? {report:redact(task.result)} : {}), ...(branch ? { branch } : {}) }
  }
  if (task.state === 'canceled') return { ...base, state: 'stopped', line: 'Canceled', retry: null }
  if (task.state === 'failed') {
    // jobRetry clears a stall first, then reopens a failed task; neither in work that was stopped.
    const retry = job.closed ? null : run?.stalled ? 'stall' : 'reopen'
    if (task.failKind === 'verify_failed') {
      return { ...base, state: 'checkFailed', line: said.report ? excerptOf(said.report) : lineOf(task.reason), attempt: task.check?.failed ?? 0, attempts: task.check?.attempts ?? 0, check: entry.check, retry }
    }
    return { ...base, state: 'stopped', line: lineOf(task.reason) || 'Failed', retry, ...exit }
  }
  if (job.closed) return { ...base, state: 'stopped', line: 'The work was stopped: nothing more of it runs', retry: null }
  if (task.state === 'blocked') {
    const kind = task.hold?.kind ?? ''
    // The kind is the blocker's own word, shown as it is redacted; the routing below reads it as written.
    const shownKind = redact(kind)
    const reason = lineOf(task.hold?.reason)
    const asking = (kind === ASKED || kind === APPROVAL) && ask !== null && ask.kind === kind
    if (!asking) return { ...base, state: 'needs', line: reason || `Held: ${shownKind}`, hold: shownKind }
    // An agent's question goes where the routing rule says; a person's hold (the host's, the owner's) is the owner's.
    if (actorKind(ask.by) === 'agent' && routeOf({ kind, job, taskId: id, askedAt: ask.at, now }) === 'lead') return { ...base, state: 'lead', line: reason || 'lead is deciding', since: ask.at }
    return { ...base, state: 'needs', line: reason || lineOf(said.worker) || (kind === APPROVAL ? 'Waits for your approval' : 'Asks you something'), asked: ask.seq, escalation: said.escalation, ...(kind === APPROVAL ? { hold: kind } : {}) }
  }
  if (run?.stalled) return { ...base, state: 'stopped', line: job.provider ? 'Codex launch limit reached. Restart authorizes one more launch.' : 'Its runs kept ending with nothing done: the host stopped starting it', stalled: true, retry: 'stall', ...exit }
  if (task.state === 'waiting') return { ...base, state: 'waiting', line: `Waiting on ${task.needs.map((need) => `#${need}`).join(', ')}` }
  const approved = ask?.kind === APPROVAL && said.approved ? { approved: true } : {}
  if (dispatch && (dispatch.error || dispatch.until<now)) return {...base,state:'needs',line:(dispatch.error||'Worker disconnected')+' · Reassign in Settings → Machines',hold:'remote'}
  if (task.state === 'ready') {
    if(seat?.machine)return {...base,state:'waiting',line:job.paused?'Queue paused':seat.after&&seat.after>now?'Scheduled for '+new Date(seat.after).toLocaleString():'Waiting for a paired '+seat.engine+' worker'}
    if (live) return { ...base, ...approved, state: 'working', worker: entry.worker, line: approved.approved ? 'Resuming after review' : 'Starting worker' }
    return { ...base, ...approved, state: 'waiting', line: job.paused ? 'Paused until you resume' : 'Waiting for a worker' }
  }
  // Claimed: working while its recorded run lives. A run recorded and gone left its claim behind.
  // Its claim lapses with its lease, and the host starts it again then: nothing for Restart to do meanwhile.
  if (run && (run.state === 'exited' || !live)) return { ...base, state: 'stopped', line: lineOf(said.worker) || said.refusal || 'Run ended. Open the task thread for details.', claimUntil: task.claim?.until, retry: null, ...exit }
  const progress = task.verifying ? (task.check ? 'Running checks' : 'Importing changes')
    : lineOf(said.worker) || (approved.approved ? 'Finalizing the reviewed changes' : 'Task claimed')
  return { ...base, ...approved, ...(run?.state === 'running' ? { runNumber: run.run, restarting: !!run.restart } : {}), state: 'working', worker: entry.worker, claimedAt: input.claimedAt, line: progress }
}

/** A work's state: its most urgent task's. A work with no tasks is done. */
export const workState = (tasks: WorkTask[]): WorkTaskState => URGENCY.find((state) => tasks.some((task) => task.state === state)) ?? 'done'

/** How many threads are read at once. */
export const READS_AT_ONCE = 6

/** `read` over `items`, at most `limit` at once, the answers in the items' order. */
export async function readThreads<T, U>(items: readonly T[], read: (item: T) => Promise<U>, limit = READS_AT_ONCE): Promise<U[]> {
  const out = new Array<U>(items.length)
  let next = 0
  const lane = async (): Promise<void> => {
    while (next < items.length) {
      const at = next++
      out[at] = await read(items[at]!)
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, lane))
  return out
}

/**
 * Which of these runs still live, as the supervisor's alive() decides (the pid exists and is a `mu run` of its task),
 * with one `ps` for them all, never blocking the page's server. If `ps` can't say, a run that exists counts as alive.
 */
export async function liveRuns(runs: { pid: number; task: number }[]): Promise<Set<string>> {
  const key = (run: { pid: number; task: number }) => `${run.pid}:${run.task}`
  const exist = runs.filter((run) => {
    if (!(run.pid > 0)) return false
    try {
      process.kill(run.pid, 0)
      return true
    } catch {
      return false
    }
  })
  if (exist.length === 0) return new Set()
  const listed = await new Promise<string | null>((done) => {
    execFile('ps', ['-o', 'pid=,command=', '-p', exist.map((run) => run.pid).join(',')], { encoding: 'utf8', timeout: 5_000 }, (error, out) => done(error && !out ? null : out))
  })
  if (listed === null) return new Set(exist.map(key))
  const commands = new Map<number, string>()
  for (const line of listed.split('\n')) {
    const found = /^\s*(\d+)\s+(.*)$/.exec(line)
    if (found) commands.set(Number(found[1]), found[2]!)
  }
  return new Set(exist.filter((run) => new RegExp(`(^|\\s)run ${run.task}(\\s|$)`).test(commands.get(run.pid) ?? '')).map(key))
}

/** Every work on this board, the latest first, each task's state read now. */
async function readWork(team: Board, env: Env, now: number): Promise<WorkSummary[]> {
  const here = await boardOf(team)
  const jobs = boardJobs(here, env)
  if (jobs.length === 0) return []
  const owner = (await team.whoami()).principal
  const served = hostUrl(env)
  const costs = await team.budgets().then(result => new Map(result.budgets.map(b => [b.channel, b.spent]))).catch(() => new Map<string, number>())
  const index = await askIndex(team)
  const read = (id: number) => team.readThread({ id }).catch(() => null)
  const running = jobs.flatMap((job) => job.tasks.flatMap(({ id }) => {
    const run = job.runs[id]
    return run?.state === 'running' && run.pid !== null ? [{ pid: run.pid, task: id }] : []
  }))
  const live = await liveRuns(running)
  const ids = [...new Set(jobs.flatMap((job) => [...job.tasks.map((entry) => entry.id), ...(job.thread !== undefined ? [job.thread] : [])]))]
  const threads = new Map(ids.map((id, at) => [id, at] as const))
  const read_ = await readThreads(ids, read)
  const thread = (id: number) => read_[threads.get(id)!] ?? null
  return jobs.map((job) => {
    let first: string | null = null
    const tasks = job.tasks.map((entry) => {
      const found = thread(entry.id)
      const text = found?.message.text ?? ''
      first ??= titleOf(text)
      const run = job.runs[entry.id]
      const ask = index.asked.get(entry.id) ?? null
      const said = found ? saidOf([found.message, ...found.replies], entry.worker, owner, entry.id, ask?.at ?? null, index.claimed.get(entry.id)) : NOTHING_SAID
      return taskState({ job, entry, claimedAt: index.claimed.get(entry.id), task: found?.task ?? null, title: lineOf(titleOf(text)) || `#${entry.id}`, ask, live: run?.pid != null && live.has(`${run.pid}:${entry.id}`), said, served, now })
    })
    const root = job.thread !== undefined ? thread(job.thread) : null
    const title = lineOf(root ? titleOf(root.message.text) : first) || job.channel
    const add = !job.provider && !job.closed && job.access === 'sandboxed' && job.tasks[0] && job.tasks.every(t => !t.stage)
      ? { worker: job.tasks[0].worker, budget: job.budget, timeout: job.timeout, brief: job.brief && redact(job.brief) }
      : undefined
    return { add, combinedPending: !!job.provider && !job.swarmReview?.approvedAt && tasks.every(t=>t.state==='done'), provider: job.provider, access: job.access, paused: !!job.paused && !job.closed, approvedAt: job.approvedAt, budget: job.budget * job.tasks.length, spent: costs.get(job.channel), id: job.id, title, channel: job.channel, thread: job.thread ?? job.tasks[0]?.id ?? null, closed: job.closed, questions: job.questions, state: workState(tasks), tasks }
  })
}

/** How long a read is used again while neither the board nor the jobs folder has moved. */
const FRESH_MS = 2_000
const reads = new Map<string, { key: string; at: number; value: Promise<WorkSummary[]> }>()

/** When the jobs folder last changed: a job saved is a file renamed into it. */
const jobsStamp = (env: Env): string => {
  try {
    return String(statSync(join(stateDir(env), 'jobs')).mtimeMs)
  } catch {
    return 'none'
  }
}

/**
 * Every work on this board, read at most once in FRESH_MS while the board's head and the jobs folder stay where they
 * were, and once for asks made together: the page polls, and the rail and the view ask at once. Whether the host
 * runs is read each time.
 */
export async function workList(team: Board, env: Env = process.env, now: number = Date.now()): Promise<WorkAll> {
  const hostDown = !hostRunsWork(env)
  const key = `${await team.head()}:${jobsStamp(env)}`
  const place = stateDir(env)
  const known = reads.get(place)
  if (known && known.key === key && Date.now() - known.at < FRESH_MS) return { hostDown, jobs: await known.value }
  const value = readWork(team, env, now)
  reads.set(place, { key, at: Date.now(), value })
  value.catch(() => {
    if (reads.get(place)?.value === value) reads.delete(place)
  })
  return { hostDown, jobs: await value }
}

/** The rail's list. */
export const briefsOf = (all: WorkAll): WorkList => ({hostDown:all.hostDown,jobs:all.jobs.map(work=>{
  const {id,title,state,thread,channel,tasks,spent,budget}=work
  const alerts:string[]=[]
  const pendingDiffs=tasks.filter(t=>t.state==='needs' && t.hold===APPROVAL).map(t=>t.id)
  if(work.combinedPending) alerts.push('Combined review')
  if(!work.closed && !work.provider && budget && spent && spent>=budget*0.8) alerts.push('Budget '+Math.floor(100*spent/budget)+'% used')
  if(tasks.some(t=>t.state==='checkFailed')) alerts.push('Check failed')
  if(tasks.some(t=>t.state==='stopped' && t.retry)) alerts.push('Worker stopped')
  if(tasks.some(t=>t.state==='needs' && !t.asked)) alerts.push('Intervention required')
  return {id,title,state,thread,channel,attention:tasks.filter(t=>t.state==='needs'&&t.asked!==undefined).length,
    active:tasks.some(t=>t.state==='working'||t.state==='lead'),...(alerts.length?{alerts}:{}),...(pendingDiffs.length?{pendingDiffs}:{})}
})})

/** One work, in full. */
export const detailOf = (all: WorkAll, id: string): WorkDetail => ({ hostDown: all.hostDown, job: all.jobs.find((job) => job.id === id) ?? null })
