// A job is the record of what the owner approved: which tasks, in which repo, with what access, budget and
// time. Everything that later starts a worker reads this record and never the thread, so a worker can only
// be given what was on the card the owner saw. One small file per job, in the state folder.
import { workspace } from './workspace.ts'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join } from 'node:path'
import type { Board } from '@openmuster/muster'
import { config } from '../parade.config.ts'
import { stateDir } from './activity.ts'

/**
 * One task of a job. `check`: the command the owner approved. `verify`: the whole command set as the task's check on
 * the board at Start (the guard, the install and `check`, lib/run-args.ts verifyCommand), so a launch can tell the
 * approved check from one changed on the board since: only that exact command runs with `--trust-check`. Null with no
 * check; missing in a job saved before it was kept, which then never gets trust.
 */
export type JobTask = {
  id: number
  worker: string
  check: string | null
  verify?: string | null
  /**
   * The stage of a Plan the task runs in, from 1 (lib/stages.ts). A task of stage n > 1 starts from the stage before's
   * integration branch, `parade/<job>/stage-<n-1>`, once that branch is merged. Missing: stage 1, from the base.
   */
  stage?: number
}

/** A Plan's stage, merged and brought into the owner's repository: its integration branch and the commit it was at. */
export type MergedStage = { branch: string; tip: string }

/** The integration branch a Plan's stage is merged into. */
export const stageBranch = (job: string, stage: number): string => `parade/${job}/stage-${stage}`

export type Dispatch = {paths?:string[];machine:string;name:string;key:string;token:string;until:number;deadline:number;error?:string;tip?:string}
export type Job = {
  dispatch?:Record<number,Dispatch>

  /** `job-<base36 time>-<4 random>`. */
  id: string
  /**
   * The board the job's tasks are on, as boardOf() names it: task ids are a board's own, so #5 on another board is
   * another task. Every lookup of a task's job is by this board, and a job is never read for any other.
   */
  board: string
  channel: string
  brief?: string
  /** The work thread lead proposed it in (lib/work-thread.ts), when it was started from lead's proposal. */
  thread?: number
  /** Absolute path. */
  repo: string
  /** The commit the card's base named at Start. */
  base: string
  /** The base as the card named it (a branch), kept for the next work's defaults. Not part of what was approved: no cardHash. */
  ref?: string
  access: 'sandboxed' | 'full'
  /** The --allow-host values. */
  hosts: string[]
  /** USD. */
  budget: number
  /** A mu duration, e.g. '45m'. */
  timeout: string
  questions: 'lead' | 'owner'
  tasks: JobTask[]
  /** The cardHash of what was approved. */
  card: string
  /** ISO. */
  approvedAt: string
  /** Lead answers applied, per task. */
  answers: Record<number, number>
  /**
   * Per task, its latest run. `exit` is the code it exited with, when this host saw it; `stalled` means the supervisor
   * gave up relaunching it; `token`, the id of the serve token the run was started with, revoked once no live run holds it.
   */
  runs: Record<number, { pid: number | null; run: number; state: 'running' | 'exited'; exit?: number; stalled?: true; restart?: true; retryGranted?: true; token?: string }>
  /** Task ids escalated to the owner. */
  escalated: number[]
  /**
   * Task ids that count as outside for good: never `--trust-check`, never full access, and their questions never go to
   * lead. Set at Start for every task of a card whose text came from outside parade (Run it here), and by the host for a
   * task whose thread got outside text while a run had trust or full access.
   */
  outside?: number[]
  /** Per completed task, the guarded files its branch changes from the base at `tip`, once the owner has been told in its thread. */
  guarded?: Record<number, { tip: string; names: string[] }>
  /**
   * Per completed task, its branch as the host found it in the owner's repository (the name `mu run` gives it, worked
   * out from the serve's address) and the tip it was at. The diff view reads this, never a branch a thread names.
   */
  branches?: Record<number, { branch: string; tip: string }>
  /** A Plan's stages merged so far, by stage number: the next stage starts from the branch. */
  stages?: Record<number, MergedStage>
  model?: string
  provider?: 'codex'
  crew?: import('./roster-plan.ts').Crew
  ownerApproval?: boolean
  resolutions?: import("./conflicts.ts").Resolution[]
  swarmReview?: { tree?:string; merged?:string; digest: string; pass: boolean; findings: string; approvedAt?: string }
  reviews?: Record<number, { tip: string; decision: 'merge' | 'discard' }>
  paused?: boolean
  closed: boolean
}

type Env = Record<string, string | undefined>

export { hostRecord, hostRunsWork } from './host-record.ts'

/** What the New work composer starts from. `repo`: null until work has run in the channel. */
export type WorkDefaults = { repo: string | null; base: string; access: 'sandboxed'; hosts: string[]; budget: number; timeout: string; worker: string }

/** The most job files read for a channel's defaults, the latest first. */
const DEFAULTS_READ = 50

/**
 * A channel's defaults for new work: the latest work's in it, or in a work channel under it, else parade's
 * (`config.work`). Access is always sandboxed: full access is asked for each time, never carried over.
 */
export function workDefaults(channel: string, env?: Env): WorkDefaults {
  const own: WorkDefaults = { repo: null, base: 'main', access: 'sandboxed', hosts: [...config.work.hosts], budget: config.work.budget, timeout: config.work.timeout, worker: config.work.workers[0]! }
  const prefs = workspace(env)
  if (prefs) Object.assign(own, { budget: prefs.budget, timeout: prefs.timeout })
  const dir = join(stateDir(env), 'jobs')
  if (!existsSync(dir)) return own
  let latest: Job | null = null
  try {
    const names = readdirSync(dir).filter((name) => name.endsWith('.json')).sort().reverse().slice(0, DEFAULTS_READ)
    for (const name of names) {
      const job = loadJob(name.slice(0, -'.json'.length), env)
      if (!job || (job.channel !== channel && !job.channel.startsWith(`${channel}/`))) continue
      if (!latest || job.approvedAt > latest.approvedAt) latest = job
    }
  } catch {
    return own
  }
  if (!latest) return own
  return { ...own, repo: latest.repo, base: latest.ref ?? own.base, hosts: latest.hosts, budget: prefs?.budget ?? latest.budget, timeout: prefs?.timeout ?? latest.timeout }
}

/** Where each task's clone goes: PARADE_WORKTREES, or ~/scratch/parade/worktrees. */
export const worktreeRootOf = (env: Env): string => env.PARADE_WORKTREES ?? join(homedir(), 'scratch', 'parade', 'worktrees')

/** The label a job's tasks carry on the board. */
export const JOB_LABEL = 'parade.job'

/** A task's branch as `mu run --task-worktree` names it: the board by the start of a hash of the address runs are given, its serve's. */
export const taskBranch = (served: string, id: number): string => `muster/${createHash('sha256').update(served.replace(/\/$/, '')).digest('hex').slice(0, 8)}/${id}`

/** Where the jobs are kept, made if missing. Private to the owner, as a job names a repository and what may reach out. */
export function jobsDir(env?: Env): string {
  const dir = join(stateDir(env), 'jobs')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  return dir
}

/** What an id looks like. Checked before an id becomes part of a path, so no id can point outside the jobs folder. */
export const JOB_ID = /^job-[a-z0-9]+-[a-z0-9]{4}$/
const ID = JOB_ID

const boards = new WeakMap<object, Promise<string>>()

/**
 * A board's identity, as jobs record it: where muster says it is (`whoami().where`), the real path for a board in a
 * file, so the same file reached through a link (/var and /private/var on macOS) is one board. Kept per handle.
 */
export function boardOf(team: Pick<Board, 'whoami'>): Promise<string> {
  let known = boards.get(team)
  if (!known) {
    known = team.whoami().then(({ where }) => {
      if (!isAbsolute(where)) return where
      // The file may not be made yet: its folder, then, by its real path.
      for (const real of [() => realpathSync(where), () => join(realpathSync(dirname(where)), basename(where))]) {
        try {
          return real()
        } catch {}
      }
      return where
    })
    known.catch(() => boards.delete(team))
    boards.set(team, known)
  }
  return known
}

const file = (id: string, env?: Env): string => join(jobsDir(env), `${id}.json`)

/** A new job's id: the time in base 36 and four random characters, as ID wants. */
export const newJobId = (now: number = Date.now()): string => `job-${now.toString(36)}-${randomBytes(2).toString('hex')}`

/** Written to a file of its own first and then renamed, so a reader never sees half a job. */
export function saveJob(job: Job, env?: Env): void {
  if (!ID.test(job.id)) throw new Error(`not a job id: ${job.id}`)
  const path = file(job.id, env)
  const tmp = `${path}.${process.pid}.${randomBytes(3).toString('hex')}.tmp`
  writeFileSync(tmp, `${JSON.stringify(job, null, 2)}\n`, { mode: 0o600 })
  renameSync(tmp, path)
}

export function loadJob(id: string, env?: Env): Job | null {
  if (!ID.test(id)) return null
  try {
    const job = JSON.parse(readFileSync(file(id, env), 'utf8')) as Job | null
    // Valid JSON of the wrong shape is as good as no job: the callers read tasks and closed without checking.
    if (job === null || typeof job !== 'object' || job.id !== id || !Array.isArray(job.tasks) || typeof job.closed !== 'boolean') return null
    // A job that doesn't say which board it is for is no job: its task ids could name any board's tasks.
    if (typeof job.board !== 'string' || job.board === '') return null
    if (job.brief !== undefined && typeof job.brief !== 'string') return null
    // A task that isn't an object with an id would throw in jobOfTask, which reads every task of every open job.
    if (!job.tasks.every((task) => task !== null && typeof task === 'object' && typeof task.id === 'number')) return null
    // The supervisor compares it with the board's check: anything but a command or null is no job.
    if (!job.tasks.every((task) => task.verify === undefined || task.verify === null || typeof task.verify === 'string')) return null
    // The supervisor reads it to keep `--trust-check` off: anything but a list of task ids is no job.
    if (job.outside !== undefined && !(Array.isArray(job.outside) && job.outside.every((id) => typeof id === 'number'))) return null
    // The supervisor reads it to tell the owner once per tip: anything but a tip and a list of names per task is no job.
    const { guarded } = job
    const flag = (value: unknown): boolean => value !== null && typeof value === 'object' && typeof (value as { tip?: unknown }).tip === 'string' && Array.isArray((value as { names?: unknown }).names) && (value as { names: unknown[] }).names.every((name) => typeof name === 'string')
    if (guarded !== undefined && !(guarded !== null && typeof guarded === 'object' && !Array.isArray(guarded) && Object.values(guarded).every(flag))) return null
    // The supervisor bases a task on its stage: anything but a whole stage from 1 is no job.
    if (!job.tasks.every((task) => task.stage === undefined || (Number.isSafeInteger(task.stage) && task.stage >= 1))) return null
    // And on the branch of the stage before, as recorded: anything but a branch and a commit per stage is no job.
    const { stages } = job
    const merged = (value: unknown): boolean => value !== null && typeof value === 'object' && typeof (value as { branch?: unknown }).branch === 'string' && /^[0-9a-f]{40}$/.test(String((value as { tip?: unknown }).tip))
    if (stages !== undefined && !(stages !== null && typeof stages === 'object' && !Array.isArray(stages) && Object.values(stages).every(merged))) return null
    return job
  } catch {
    return null
  }
}

/** The jobs on `board` not yet closed. A file that can't be read is skipped: one bad job must not hide the others. */
export function openJobs(board: string, env?: Env): Job[] {
  const found: Job[] = []
  for (const name of readdirSync(jobsDir(env)).filter((name) => name.endsWith('.json')).sort()) {
    const job = loadJob(name.slice(0, -'.json'.length), env)
    if (job && !job.closed && job.board === board) found.push(job)
  }
  return found
}

/**
 * The job files that hold an object with no board: saved before jobs were bound to one. loadJob refuses them, so no
 * host runs them; the host names each at start rather than let it vanish. Not migrated: which board it was is unknown.
 */
export function unboundJobs(env?: Env): string[] {
  const dir = join(stateDir(env), 'jobs')
  if (!existsSync(dir)) return []
  const found: string[] = []
  let names: string[]
  try {
    names = readdirSync(dir)
  } catch {
    // A jobs folder that can't be read: the supervisor's own read says so, and stops the work.
    return []
  }
  for (const name of names.filter((name) => name.endsWith('.json')).sort()) {
    try {
      const value = JSON.parse(readFileSync(join(dir, name), 'utf8')) as unknown
      if (value !== null && typeof value === 'object' && !Array.isArray(value) && !('board' in value && typeof value.board === 'string' && value.board !== '')) found.push(name)
    } catch {
      // Not a job at all: loadJob skips it as it always did.
    }
  }
  return found
}

/** The open jobs on `board`, read without making the jobs folder: a reader that only looks must leave no trace, and none is no jobs. */
export function openJobsIfAny(board: string, env?: Env): Job[] {
  if (!existsSync(join(stateDir(env), 'jobs'))) return []
  return openJobs(board, env)
}

/**
 * `board`'s jobs, closed ones too, the latest approved first, at most `limit`: what the work view lists. Read without
 * making the jobs folder; a file that can't be read as a job is skipped, as openJobs skips it.
 */
export function boardJobs(board: string, env?: Env, limit = 30): Job[] {
  const dir = join(stateDir(env), 'jobs')
  if (!existsSync(dir)) return []
  const found: Job[] = []
  for (const name of readdirSync(dir).filter((name) => name.endsWith('.json'))) {
    const job = loadJob(name.slice(0, -'.json'.length), env)
    if (job && job.board === board) found.push(job)
  }
  return found.sort((a, b) => (a.approvedAt < b.approvedAt ? 1 : a.approvedAt > b.approvedAt ? -1 : 0)).slice(0, limit)
}

/**
 * The open job on `board` that holds a task. A state folder that can't be read is no job: the owner is asked, as
 * outside any job, and nothing is launched.
 */
export function jobOfTask(board: string, taskId: number, env?: Env): Job | null {
  try {
    return openJobsIfAny(board, env).find((job) => job.tasks.some((task) => task.id === taskId)) ?? null
  } catch {
    return null
  }
}

/** Keys in order, at every depth, so the same card is the same text whatever order it was built in. */
export const canonical = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(canonical)
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([key, inner]) => [key, canonical(inner)]))
  }
  return value
}

/** What the owner approved, as a hash: if the card changes after approval, the hash no longer matches. */
export const cardHash = (card: Omit<Job, 'id' | 'card' | 'approvedAt' | 'answers' | 'runs' | 'escalated' | 'closed'>): string => createHash('sha256').update(JSON.stringify(canonical(card))).digest('hex')

/** How long a closed job's run logs are kept. */
export const LOG_DAYS = 7

/**
 * Deletes a job's run logs (`logs/<job>-<task>-<run>.log`) last written more than LOG_DAYS ago, and says how many.
 * Called when the supervisor closes a job; `pnpm job stop` deletes nothing.
 */
export function pruneLogs(id: string, env?: Env, now: number = Date.now()): number {
  if (!ID.test(id)) return 0
  const dir = join(stateDir(env), 'jobs', 'logs')
  if (!existsSync(dir)) return 0
  let pruned = 0
  for (const name of readdirSync(dir)) {
    if (!name.startsWith(`${id}-`) || !/^\d+-\d+\.log$/.test(name.slice(id.length + 1))) continue
    const file = join(dir, name)
    try {
      if (now - statSync(file).mtimeMs <= LOG_DAYS * 86_400_000) continue
      rmSync(file, { force: true })
      pruned++
    } catch {
      // Gone already, or unreadable: nothing to prune.
    }
  }
  return pruned
}
