// The supervisor keeps approved work going without a courier: one `mu run <id>` per ready task of an open job,
// and again when that task turns ready after a question is answered. muster has no `task.unblocked`: an answer
// shows as `task.ready`, and that is what relaunches a task. Only a stored job decides what runs and how (see
// run-args.ts), never the thread. A run's exit is recorded and nothing more: a run that ends in a block exits 1,
// which is normal (spec section 13), and a crash fails its task on the board, so nothing is retried on exit.
// muster announces a claim given back or lapsed with `task.released`, `task.expired`, or nothing at all, so those
// count as ready too, and a sweep every two minutes picks up whatever turned ready unannounced. A task whose runs
// keep ending with no progress (three in a row neither blocking nor completing it) is no longer relaunched.
//
// `--trust-check` is decided when a run starts, and only for the exact check the owner approved (run-args.ts
// `trusted`). Words from outside that land in the thread while such a run is going end that run, mark the task in the
// job for good, and relaunch it without trust (spec section 12.2). A task the board can't be read for while its run
// trusts its check has that run ended and relaunched once without trust, but isn't marked: a full-access one is held
// for the owner with that reason, and runs again as before once approved.
//
// Full access never runs beside words from outside (spec section 3). A full-access task whose thread has any is not
// launched, nor relaunched: it is marked for good, held for the owner (an approval hold of the owner's, with the
// reason) and said so in its thread. Every full-access run is watched for outside text, check or no check; when some
// lands, the run is ended, and its task is held for the owner in place of a relaunch.
//
// Runs outlive the host. Each `mu run` is started detached, in a process group of its own, with its output
// appended to a log file in the jobs folder, so a host that restarts or stops leaves its runs working. stop()
// stops launching and drops the queue and kills nothing; the next start() reconciles what it finds: a recorded
// run whose process is gone is marked exited, one still alive is watched until it ends, a ready task is
// launched, and a task still claimed by a run that is gone is released and launched once.
//
// A worker that is done blocks its task `awaiting_approval`, "ready to merge: branch …", and lead or the owner
// approves it, which relaunches the worker to complete the task and bring its branch in. A worker never approves
// itself: muster refuses that from its token (`task_not_owned`), and should the board ever record a move out of an
// approval hold by the task's worker profile, the host blocks it again as the owner and says so in the thread, and
// no run starts meanwhile. Once a task completes, its branch is diffed against the base in the owner's repository,
// and guarded files there are flagged in its thread before the owner merges. Merging stays the owner's.
//
// A Plan runs stage by stage (lib/stages.ts). muster readies stage n+1 once stage n has completed; before the first
// task of stage n+1 is launched, the host merges stage n's branches into `parade/<job>/stage-<n>`, records it in the
// job, and the task starts from the commit merged (never the branch by name), while the branch is still at it. A merge that stops (a conflict, guarded files, a branch missing, a stage
// branch of the owner's) holds every ready task of stage n+1 for the owner as `needs_input`, escalated so lead never
// takes it, with the reason in the hold: no agent resolves it, and nothing of stage n+1 runs. The owner's answer
// launches the task again, which merges again; once it merges, the rest of the stage held with it is let go.
import { CODEX_LAUNCHES } from './card-rules.ts'
import { type ChildProcess, execFile, execFileSync, spawn as spawnChild } from 'node:child_process'
import { closeSync, mkdirSync, openSync, readdirSync } from 'node:fs'
import { constants } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Board, BoardEvent, FeedEvent } from '@openmuster/muster'
import { GIT, GIT_ENV, isGuardedName } from './guard-match.ts'
import { updateJob } from './job-write.ts'
import { boardOf, jobOfTask, jobsDir, loadJob, openJobs, pruneLogs, stageBranch, taskBranch, type Job } from './jobs.ts'
import { unnamed } from './lead.ts'
import { APPROVAL } from './routing.ts'
import { runArgs } from './run-args.ts'
import { workspace } from './workspace.ts'
import { mergeStage, SAFE } from './stages.ts'
import { tokenId, workerEnv, type Served } from './serve.ts'
import { eventOutsideInTask, threadOutside, validWorker } from './trust.ts'

/**
 * Starts `mu` with the argv after `mu` and exactly this env. `run.log` is the file its output is appended to.
 * `pid` is 0 when nothing could be started; `exited` then resolves too.
 */
export type Spawn = (argv: string[], env: Record<string, string>, run?: { log: string }) => { pid: number; exited: Promise<number> }

export type Supervisor = { start(): Promise<void>; onEvent(e: BoardEvent): void; stop(): Promise<void>; live(): number[] }

type Env = Record<string, string | undefined>

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const MAX_RUNS = 3
/** How often a run that a previous host started is checked for: it isn't this process's child, so nothing says when it ends. */
const ADOPTED_POLL_MS = 2_000
const RELEASE_TIMEOUT_MS = 30_000
const SETTLED: ReadonlySet<string> = new Set(['completed', 'failed', 'canceled'])
/** How often every open job's idle tasks are read for one that turned ready with no event: a lapsed lease says nothing. */
const SWEEP_MS = 120_000
/** How long a run asked to stop gets before its process group is killed. */
const KILL_AFTER_MS = 5_000
/** Runs in a row that end with no progress before a task is no longer relaunched. */
const STALL_RUNS = 3
/** Why the host holds a task again when its worker cleared its own approval hold. */
export const SELF_APPROVED = "the worker can't approve its own merge"
/** Why the host holds a full-access task for the owner in place of running it. */
export const FULL_OUTSIDE = 'full access never runs with words from outside in its thread'
/** Why the host holds a full-access task for the owner when the board couldn't be read to look at its trusted check. */
export const FULL_UNREAD = 'the board could not be read to look at its check while it ran with full access'
/** How many events one read of a task's log takes. */
const PAGE = 1000
/** The most guarded file names a note lists, and the most characters of each: a message holds 10,000, and the flag must get through. */
const NAMES_SHOWN = 20
const NAME_SHOWN = 200
/** The most characters of a hold's reason: muster's. */
const REASON_MAX = 1000

/**
 * What a run gets of the host's environment, besides the served board. A real Claude worker may need the API
 * key and its base URL; MUSTER_CONFIG keeps a run's claim and log where the host's `mu serve` and the release
 * below look for them. Nothing else of the host's reaches a worker.
 */
const RUN_ENV = ['PATH', 'HOME', 'USER', 'LOGNAME', 'SHELL', 'TMPDIR', 'LANG', 'LC_ALL', 'TERM', 'ANTHROPIC_API_KEY', 'ANTHROPIC_BASE_URL', 'MUSTER_CONFIG']

/**
 * The real spawn: `mu` detached and unref'd, in `cwd`, its stdout and stderr appended to the run's log. `cwd` must be
 * outside any repository: muster refuses a `mu run` that finds its own program inside the tree it would work in
 * (`program_in_tree`), and parade's `mu` sits in this repository's node_modules.
 */
export function muSpawn(opts: { mu: string; cwd: string }): Spawn {
  return (argv, env, run) => {
    const out = run ? openSync(run.log, 'a', 0o600) : 'ignore'
    let child: ChildProcess
    try {
      child = spawnChild(opts.mu, argv, { cwd: opts.cwd, env: env as NodeJS.ProcessEnv, detached: true, stdio: ['ignore', out, out] })
    } finally {
      // The child has its own copy of the file; the host keeps no handle on a run that may outlive it.
      if (typeof out === 'number') closeSync(out)
    }
    child.unref()
    const exited = new Promise<number>((resolve) => {
      child.once('exit', (code: number | null, signal: NodeJS.Signals | null) => resolve(code ?? 128 + (signal ? constants.signals[signal] : 0)))
      child.once('error', () => resolve(127))
    })
    return { pid: child.pid ?? 0, exited }
  }
}

/**
 * Whether a recorded pid is still the run of this task. A pid outlives its process in the record and may since name
 * another one, so its command line must be a `mu run` of the task. If `ps` can't say, it counts as alive: a run left
 * alone ends by itself, where a second run of the same task would be a duplicate.
 */
export function alive(pid: number, task: number): boolean {
  if (!(pid > 0)) return false
  try {
    process.kill(pid, 0)
  } catch {
    // ESRCH: gone. EPERM: another user's process, so not a run this host started.
    return false
  }
  try {
    const command = execFileSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8', timeout: 5_000 })
    return new RegExp(`(^|\\s)run ${task}(\\s|$)`).test(command)
  } catch {
    return true
  }
}

const message = (error: unknown): string => (error instanceof Error ? error.message : String(error))

export function supervisor(opts: {
  team: Board
  served: Served
  spawn?: Spawn
  env?: Env
  maxRuns?: number
  worktreeRoot: string
  guard: string
  log?: (line: string) => void
  /** The `mu` to run, as an absolute path. Default: this repository's node_modules/.bin/mu. */
  mu?: string
  /** How often to look for tasks that turned ready unannounced. Default: two minutes. */
  sweepMs?: number
  /** A run's end is recorded: with the id of the serve token it was started with, when its record has one. */
  onRunEnded?: (token: string | undefined) => void
}): Supervisor {
  const env = opts.env ?? process.env
  const max = opts.maxRuns ?? MAX_RUNS
  const log = opts.log ?? (() => {})
  const mu = opts.mu ?? join(ROOT, 'node_modules', '.bin', 'mu')
  const spawn = opts.spawn ?? muSpawn({ mu, cwd: opts.worktreeRoot })
  const { team } = opts

  /** The variables in RUN_ENV that the host has, and the served board with its owner token, from which `mu run` makes the run's own. */
  const runEnv = (): Record<string, string> => ({
    ...Object.fromEntries(RUN_ENV.flatMap((name) => (env[name] === undefined ? [] : [[name, env[name]!]]))),
    ...workerEnv(opts.served),
  })

  // Every task the supervisor has taken on, whether queued, starting or running, is in `held`, and it is added there
  // synchronously, before any await, so two events for the same task in quick succession launch it once.
  const held = new Set<number>()
  const queue: number[] = []
  /** The tasks taking a slot: starting (no pid yet) or running. */
  const running = new Map<number, number | null>()
  const watching = new Map<number, { job: string; run: number }>()
  /** Runs a previous host started, watched by polling. */
  const adopted = new Map<number, { pid: number; job: string; run: number }>()
  /** Tasks that turned ready again while their run was still going, or being finished: the answer can land before `mu run` exits. */
  const again = new Set<number>()
  /** Tasks whose run has ended and that finish() is still deciding on: still held, so nothing launches them meanwhile. */
  const finishing = new Set<number>()
  /** Events before start() has looked at the records: until then a live run from a previous host isn't known. */
  const early: BoardEvent[] = []
  /** Running tasks whose run has `--trust-check`: outside text in their thread ends the run. */
  const trusted = new Set<number>()
  /** Running tasks of full-access jobs: outside text in their thread ends the run, and the task is held for the owner. */
  const full = new Set<number>()
  /**
   * Tasks whose trusted run was ended because the board couldn't be read for their check: their next launch runs
   * without `--trust-check`, or holds a full-access one for the owner, once. Not the job's `outside` flag: one failed
   * read doesn't distrust a task for good.
   */
  const unread = new Set<number>()
  /** Running tasks this supervisor asked to stop: their end is no sign of a stall, and they are relaunched. */
  const killed = new Set<number>()
  /** Running tasks seen blocked or completed during their run. */
  const progressed = new Set<number>()
  /** Per task, the runs in a row that ended with no progress. */
  const idle = new Map<number, number>()
  /** Tasks no longer relaunched: their record says `stalled`. */
  const stalled = new Set<number>()
  /** Tasks whose last move out of a hold is being looked at for a worker approving itself: one look at a time per task. */
  const vetting = new Map<number, Promise<boolean>>()
  /** Completed tasks' branches looked at for guarded files and settled (the owner told, or nothing to tell), by job, task and tip. */
  const looked = new Set<string>()
  /** Those looks under way, by the same key, so two callers wait on one. */
  const flagging = new Map<string, Promise<boolean>>()
  /** Open jobs that stay open until a completed task's look settles: the sweep looks again. */
  const unflagged = new Set<string>()
  const paused = new Set<string>()
  /** A Plan's stage merges under way, by job and stage, so the tasks of the next stage wait on one merge. */
  const merging = new Map<string, Promise<boolean>>()
  const pending = new Set<Promise<unknown>>()
  /** The board this supervisor runs work on, as jobs name it (boardOf): read at start(), before any job is. */
  let here = ''
  /** The open job on this board that holds a task. */
  const jobOf = (id: number): Job | null => jobOfTask(here, id, env)
  let started = false
  let stopped = false
  let poll: NodeJS.Timeout | null = null
  let sweep: NodeJS.Timeout | null = null

  const track = (work: Promise<unknown>): void => {
    const settled = work.catch((error: unknown) => log(`supervisor: ${message(error)}`)).finally(() => pending.delete(settled))
    pending.add(settled)
  }

  const logsDir = (): string => {
    const dir = join(jobsDir(env), 'logs')
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    return dir
  }

  const pump = (): void => {
    const limit = workspace(env)?.maxRuns ?? max
    while (!stopped && queue.length > 0 && running.size < limit) {
      const id = queue.shift()!
      running.set(id, null)
      track(launch(id))
    }
  }

  const want = (id: number): void => {
    if (stopped || stalled.has(id)) return
    if (held.has(id)) {
      if (running.has(id) || finishing.has(id)) again.add(id)
      return
    }
    held.add(id)
    queue.push(id)
    pump()
  }

  const drop = (id: number): void => {
    running.delete(id)
    held.delete(id)
    again.delete(id)
    pump()
  }

  let owner: Promise<string> | null = null
  const principal = (): Promise<string> => {
    owner ??= team.whoami().then((me) => me.principal)
    owner.catch(() => (owner = null))
    return owner
  }

  /**
   * Whether a task's thread holds words from outside, which keeps `--trust-check` off (spec section 12.2), by
   * lib/trust.ts's rule: ours are the board's, the owner's, lead's and that task's own run's words, and another task's
   * run is a stranger here. When it can't be read, it counts as outside.
   */
  const outsideText = async (id: number): Promise<boolean> => {
    try {
      return await threadOutside(team, id, await principal(), jobOf(id)?.tasks.find((t) => t.id === id)?.worker)
    } catch {
      return true
    }
  }

  /** Ends a run: SIGTERM to its process group, which has `mu` give back its claim, and SIGKILL if it is still going after 5 s. */
  const kill = (id: number): void => {
    const pid = running.get(id)
    if (!pid || pid <= 0) return
    killed.add(id)
    const signal = (name: NodeJS.Signals): void => {
      try {
        process.kill(-pid, name)
      } catch {
        // The group is gone already.
      }
    }
    signal('SIGTERM')
    setTimeout(() => {
      if (running.get(id) === pid) signal('SIGKILL')
    }, KILL_AFTER_MS).unref()
  }

  const CHECK_MOVED = "its check on the board isn't the command approved at Start"
  const BOARD_UNREAD = 'the board could not be read to look at its check'

  /**
   * Whether a task's check on the board is no longer the command its job approved (`verify`), which a run's
   * `--trust-check` stands on (I3): `moved` when it isn't, `unread` when the board couldn't be read, null when it is.
   * muster 0.3.1-alpha.20 sets a check only when a task is made, so this is a backstop for a board that lets one change.
   */
  const checkMoved = async (id: number): Promise<'moved' | 'unread' | null> => {
    const entry = jobOf(id)?.tasks.find((t) => t.id === id)
    if (!entry) return 'moved'
    try {
      const read = await team.task(id)
      const onBoard = read?.check && 'command' in read.check ? read.check.command : null
      return typeof entry.verify !== 'string' || onBoard !== entry.verify ? 'moved' : null
    } catch {
      return 'unread'
    }
  }

  /**
   * Ends a trusted run whose task's check moved: relaunched without trust, its check then waits for the owner. One
   * whose task couldn't be read is ended too, and its next run goes without trust, but it isn't marked for good.
   */
  const recheck = async (id: number, job: string): Promise<void> => {
    if (!trusted.has(id)) return
    const seen = await checkMoved(id)
    if (seen === 'moved') await distrust(id, job, CHECK_MOVED)
    else if (seen === 'unread') await distrust(id, job, BOARD_UNREAD, false)
  }

  /** Words posted or edited in the thread of a task whose run has trust or full access: if they are from outside, that run ends. */
  async function outsideArrived(id: number, e: BoardEvent): Promise<void> {
    const job = jobOf(id)
    if (!job) return
    const said = (e as FeedEvent).message
    let outside: boolean
    try {
      outside = eventOutsideInTask(e, await principal(), id, job.tasks.find((t) => t.id === id)?.worker) || (said !== undefined && (said.untrusted ?? null) !== null)
    } catch {
      outside = true
    }
    if (outside) await distrust(id, job.id)
  }

  /**
   * Marks the task for good, so no run of it gets trust or full access again, and ends its run. A trusted run of a
   * sandboxed job is relaunched without trust; a full-access one isn't relaunched: launch() holds it for the owner.
   * With `mark` false the task isn't marked: only its next launch goes without trust, or is held if it has full access.
   */
  async function distrust(id: number, job: string, why = 'words from outside in its thread', mark = true): Promise<void> {
    const wasTrusted = trusted.delete(id)
    const wasFull = full.delete(id)
    if (!wasTrusted && !wasFull) return
    log(wasFull
      ? `#${id}: ${why} while it runs with full access: stopping the run; it is held for the owner, not started again`
      : `#${id}: ${why} while its run trusts its check: stopping the run, to relaunch it without trust`)
    if (!mark) {
      unread.add(id)
      return kill(id)
    }
    try {
      await updateJob(job, (fresh) => {
        fresh.outside = [...new Set([...(fresh.outside ?? []), id])]
      }, env)
    } finally {
      // The run ends even if the mark couldn't be written: a run with trust must not go on beside outside text.
      kill(id)
    }
  }

  /**
   * Gives back a claim whose run is gone. The board lets only the claim's holder release it, with the claim's token,
   * and that token is kept in muster's config by the `mu` that claimed: so this is `mu tasks release` as the worker,
   * over the served board, with the same config the runs use.
   */
  const release = (id: number, profile: string): Promise<void> =>
    new Promise((resolve, reject) => {
      execFile(mu, ['tasks', 'release', String(id), '--as', profile, '--url', opts.served.url], { cwd: opts.worktreeRoot, env: runEnv() as NodeJS.ProcessEnv, encoding: 'utf8', timeout: RELEASE_TIMEOUT_MS }, (error, _out, stderr) =>
        error ? reject(new Error(stderr.trim() || error.message)) : resolve(),
      )
    })

  /**
   * Whether a task's last hold was an approval hold and the move that ended it, `task.ready` or `task.waiting`, was
   * by the task's worker profile, as the board's log records who wrote it. The text of the hold never decides.
   */
  async function selfApproved(id: number, worker: string): Promise<boolean> {
    let block: BoardEvent | null = null
    let cleared: BoardEvent | null = null
    let after = 0
    for (;;) {
      const page = await team.events({ after, filter: { re: id, types: ['task.blocked', 'task.ready', 'task.waiting'] }, limit: PAGE })
      for (const e of page.events) {
        if (e.data.id !== id) continue
        if (e.type === 'task.blocked') {
          block = e
          cleared = null
        } else if (block && !cleared && e.data.from === 'blocked') cleared = e
      }
      after = page.cursor
      if (page.events.length < PAGE) break
    }
    return block?.data.kind === APPROVAL && cleared?.by.profile === worker
  }

  /**
   * Looks at how a task last left a hold, and if its worker approved itself, blocks it again as the owner and says
   * so in its thread. Resolves true when it was the worker's own approval: no run is started for it. The host's
   * block is the task's last hold then, and the owner's, so a second look finds nothing and nothing loops.
   */
  const vet = (id: number, worker: string): Promise<boolean> => {
    // A clear that lands during a look may be after its read: it gets a look of its own, once that one is done. A
    // launch that waited on a look that blocked the task again starts nothing, whatever the next look finds.
    const looking = vetting.get(id)
    if (looking) return looking.catch(() => false).then((self) => vet(id, worker).then((again) => self || again))
    const work = (async () => {
      if (!(await selfApproved(id, worker))) return false
      log(`#${id}: its worker cleared its own approval hold: blocking it again for the owner`)
      try {
        await team.taskBlock({ id, kind: APPROVAL, reason: SELF_APPROVED })
      } catch (error) {
        log(`#${id}: couldn't block it again (${message(error)}); it is not started`)
        await team.reply({ to: id, text: unnamed(`${SELF_APPROVED}, and it couldn't be held again for the owner (${message(error).slice(0, NAME_SHOWN)}): no run starts for it until the owner approves.`) }).catch((noted: unknown) => log(`#${id}: nor could that be said in its thread: ${message(noted)}`))
        return true
      }
      await team.reply({ to: id, text: unnamed(`${SELF_APPROVED}: it waits for the owner's approval again. Merging into the main branch stays the owner's.`) })
      return true
    })().finally(() => vetting.delete(id))
    vetting.set(id, work)
    return work
  }

  /** The task's branch as `mu run --task-worktree` names it: the board by the start of a hash of its address, the one runs are given. */
  const branchOf = (id: number): string => taskBranch(opts.served.url, id)

  /** Git in the owner's repository as check-guard runs it: nothing of the host's git config or environment, no replace refs, SAFE's settings. */
  const ownerGit = (repo: string, args: string[]): Promise<{ code: number; out: string; err: string }> =>
    new Promise((resolve) => {
      execFile(GIT, ['-C', repo, ...SAFE, ...args], { encoding: 'utf8', env: GIT_ENV as NodeJS.ProcessEnv, maxBuffer: 1 << 28, timeout: 60_000 }, (error, out, err) => {
        const code = error ? (typeof error.code === 'number' ? error.code : -1) : 0
        resolve({ code, out, err: err.trim() || (error ? error.message : '') })
      })
    })

  /**
   * Looks at a completed task's branch, as muster brought it into the owner's repository, at its tip now: a reopened
   * task whose branch moved is looked at again. Resolves true once that look is settled (the owner was told what it
   * found, or there was nothing to tell), and false when it must be tried again, by the sweep: nothing is lost to one
   * failed post. Nothing is merged.
   */
  async function flagGuarded(job: Job, id: number): Promise<boolean> {
    const branch = branchOf(id)
    const at = await ownerGit(job.repo, ['rev-parse', '--verify', '--quiet', '--end-of-options', `refs/heads/${branch}^{commit}`])
    // `--verify --quiet` says nothing and exits 1 for a ref that isn't there; anything else is git failing.
    const tip = at.code === 0 ? at.out.trim() : null
    // The branch and its tip as the host found them, for the diff view: never a branch a thread names.
    if (tip !== null && job.branches?.[id]?.tip !== tip) {
      try {
        await updateJob(job.id, (fresh) => {
          if (fresh.branches?.[id]?.tip === tip && fresh.branches[id]!.branch === branch) return
          fresh.branches = { ...fresh.branches, [id]: { branch, tip } }
        }, env)
      } catch (error) {
        log(`#${id}: couldn't record ${branch} at ${tip} for the diff view, and tries again: ${message(error)}`)
        return false
      }
    }
    const key = `${job.id}:${id}:${tip ?? (at.code === 1 && at.out.trim() === '' ? 'none' : 'unknown')}`
    if (looked.has(key) || (tip !== null && job.guarded?.[id]?.tip === tip)) return true
    const running = flagging.get(key)
    if (running) return running
    const work = look(job, id, branch, tip, at)
      .then(() => {
        looked.add(key)
        return true
      }, (error: unknown) => {
        log(`#${id}: the look at ${branch} for guarded files didn't settle, and is tried again: ${message(error)}`)
        return false
      })
      .finally(() => flagging.delete(key))
    flagging.set(key, work)
    return work
  }

  /** One look: diff the tip against the base, and tell the owner in the thread before the job records it. Throws to be tried again. */
  async function look(job: Job, id: number, branch: string, tip: string | null, at: { code: number; out: string; err: string }): Promise<void> {
    const say = (text: string) => team.reply({ to: id, text: unnamed(text) })
    if (tip === null && at.code === 1 && at.out.trim() === '') {
      log(`#${id}: completed, and no branch ${branch} found in ${job.repo}`)
      return void (await say(`no branch found: ${branch} isn't in the repository, so what this task changed, guarded files included, is for the owner to review before merging.`))
    }
    const diff = tip === null ? at : await ownerGit(job.repo, ['diff', '--name-only', '--no-renames', '-z', '--end-of-options', job.base, tip, '--'])
    if (tip === null || diff.code !== 0) {
      log(`#${id}: couldn't diff ${branch} against the base in ${job.repo}, so its guarded files are unknown: ${diff.err}`)
      return void (await say(`couldn't tell whether ${branch} changes guarded files (git: ${diff.err.split('\n')[0]!.slice(0, NAME_SHOWN)}); review it before merging.`))
    }
    // Matched by name as a disk would fold it, and kept as committed.
    const names = [...new Set(diff.out.split('\0').filter((name) => name !== '' && isGuardedName(name)))].sort()
    if (names.length === 0) return
    // As JSON strings: a name is the worker's, and may hold anything, control characters included.
    log(`#${id}: ${branch} changes guarded files: ${names.map((name) => JSON.stringify(name)).join(', ')}`)
    // The job keeps every name in full; the note shows a few, each cut short, so it always fits in a message.
    const shown = names.slice(0, NAMES_SHOWN).map((name) => JSON.stringify(name.length > NAME_SHOWN ? `${name.slice(0, NAME_SHOWN)}…` : name)).join(', ')
    const more = names.length > NAMES_SHOWN ? ` and ${names.length - NAMES_SHOWN} more` : ''
    // Told first, outside the job's write, and recorded after: a post that fails leaves nothing recorded, to try again.
    await say(`${branch}: this branch changes guarded files: ${shown}${more}; review before merging.`)
    await updateJob(job.id, (fresh) => {
      if (fresh.guarded?.[id]?.tip === tip) return
      fresh.guarded = { ...fresh.guarded, [id]: { tip, names } }
    }, env)
  }

  /** How a hold for a Plan's stage begins: the host lets go of exactly these once the stage merges. */
  const stageHeld = (stage: number): string => `Stage ${stage} of this work: `

  /**
   * A stage's hold reason, `why` given the names as listed, within what muster takes (REASON_MAX): as many names as fit,
   * up to NAMES_SHOWN, as JSON strings, a long one cut in its middle so its file name stays, then how many more.
   */
  function stageReason(stage: number, why: (names: string) => string, names: readonly string[] = []): string {
    const short = (name: string, cut: number): string => (name.length > cut ? `${name.slice(0, 20)}…${name.slice(-(cut - 21))}` : name)
    const said = (listed: string): string => `${stageHeld(stage)}${unnamed(why(listed))}`
    for (const cut of [NAME_SHOWN, 60]) {
      for (let shown = Math.min(names.length, NAMES_SHOWN); shown >= 1; shown--) {
        const listed = names.slice(0, shown).map((name) => JSON.stringify(short(name, cut))).join(', ') + (names.length > shown ? ` and ${names.length - shown} more` : '')
        if (said(listed).length <= REASON_MAX) return said(listed)
      }
    }
    const text = said(names.length > 0 ? `${names.length} files` : '')
    return text.length <= REASON_MAX ? text : `${text.slice(0, REASON_MAX - 1)}…`
  }

  /**
   * Whether stage `stage` of a Plan is merged, so the next stage may start from its branch: recorded in the job, or
   * merged now. One merge at a time per stage; the next stage's tasks all wait on it.
   */
  const stageMerged = (job: string, stage: number): Promise<boolean> => {
    const key = `${job}:${stage}`
    const going = merging.get(key)
    if (going) return going
    const work = mergeOnce(job, stage).finally(() => merging.delete(key))
    merging.set(key, work)
    return work
  }

  async function mergeOnce(id: string, stage: number): Promise<boolean> {
    const job = loadJob(id, env)
    if (!job || job.closed) return false
    const branch = stageBranch(job.id, stage)
    const recorded = job.stages?.[stage]
    if (recorded) {
      // The next stage starts from the branch by name: it must still be the commit that was merged and looked at.
      const at = await ownerGit(job.repo, ['rev-parse', '--verify', '--quiet', '--end-of-options', `refs/heads/${recorded.branch}^{commit}`])
      if (at.code === 0 && at.out.trim() === recorded.tip) {
        // A stage held since (its branch moved, then put back) is let go with the task the owner answered.
        await letGo(job, stage)
        return true
      }
      log(`${job.id}: ${recorded.branch} is ${at.code === 0 ? `at ${at.out.trim()}` : 'gone'}, not at ${recorded.tip} as merged`)
      await holdStage(job, stage, stageReason(stage, () => `${recorded.branch} ${at.code === 0 ? 'moved' : 'is gone'} since parade merged it at ${recorded.tip}, so stage ${stage + 1} doesn't start from it. Put it back at that commit, then answer, or cancel the rest of the work.`))
      return false
    }
    // muster readied the next stage when this one completed; a task of it reopened since is not merged from.
    for (const task of job.tasks.filter((t) => (t.stage ?? 1) === stage)) {
      const state = (await team.task(task.id))?.state
      if (state !== 'completed') {
        await holdStage(job, stage, stageReason(stage, () => `#${task.id} is ${state ?? 'not on the board'}, not completed, so it isn't merged into ${branch}. Answer once it is completed to start stage ${stage + 1}, or cancel the rest of the work.`))
        return false
      }
    }
    let merged: Awaited<ReturnType<typeof mergeStage>>
    try {
      merged = await mergeStage(job.repo, job, stage, { root: opts.worktreeRoot, branchOf })
    } catch (error) {
      log(`${job.id}: stage ${stage} couldn't be merged: ${message(error)}`)
      await holdStage(job, stage, stageReason(stage, () => `it couldn't be merged into ${branch} (${message(error).slice(0, NAME_SHOWN)}). Answer to try again, or cancel the rest of the work.`))
      return false
    }
    if ('branch' in merged) {
      await updateJob(job.id, (fresh) => {
        fresh.stages = { ...fresh.stages, [stage]: { branch: merged.branch, tip: merged.tip } }
      }, env)
      log(`${job.id}: stage ${stage} merged into ${merged.branch} at ${merged.tip}; stage ${stage + 1} starts from it`)
      await letGo(job, stage)
      return true
    }
    if ('conflict' in merged) {
      log(`${job.id}: stage ${stage} conflicts in ${merged.conflict.map((name) => JSON.stringify(name)).join(', ')}`)
      await holdStage(job, stage, stageReason(stage, (names) => `its branches conflict in ${names}, so stage ${stage + 1} doesn't start. Merge them into ${branch} yourself, then answer to start stage ${stage + 1}.`, merged.conflict))
    } else if ('guarded' in merged) {
      log(`${job.id}: stage ${stage} changes guarded files: ${merged.guarded.map((name) => JSON.stringify(name)).join(', ')}`)
      const from = merged.tasks.length > 0 ? merged.tasks.map((task) => `#${task}`).join(', ') : branch
      await holdStage(job, stage, stageReason(stage, (names) => `its branches change guarded files: ${names}, so stage ${stage + 1} doesn't start from them. A stage before the last can't change guarded files: cancel the work, or take those changes out of ${from} and answer.`, merged.guarded))
    } else {
      log(`${job.id}: stage ${stage} isn't merged: ${merged.held}`)
      const { held } = merged
      await holdStage(job, stage, stageReason(stage, () => held))
    }
    return false
  }

  /**
   * Holds every ready task of the stage after `stage` for the owner: escalated first, so lead never takes the question,
   * then held as `needs_input` with the reason. Nothing of that stage runs until the owner answers.
   */
  async function holdStage(job: Job, stage: number, reason: string): Promise<void> {
    const next: number[] = []
    for (const task of job.tasks.filter((t) => (t.stage ?? 1) === stage + 1)) {
      if ((await team.task(task.id))?.state === 'ready') next.push(task.id)
    }
    if (next.length === 0) return
    await updateJob(job.id, (fresh) => {
      for (const id of next) if (!fresh.escalated.includes(id)) fresh.escalated.push(id)
    }, env)
    for (const id of next) {
      try {
        await team.taskBlock({ id, kind: 'needs_input', reason })
        log(`#${id}: held for the owner: ${reason.slice(0, NAME_SHOWN)}`)
      } catch (error) {
        log(`#${id}: couldn't be held for the owner (${message(error)}); it is not started`)
      }
    }
  }

  /** The tasks of the stage after `stage` that the host held for it, let go now that it merged. */
  async function letGo(job: Job, stage: number): Promise<void> {
    const next = job.tasks.filter((t) => (t.stage ?? 1) === stage + 1).map((t) => t.id)
    // The stage's question is settled for all of it: none of it is the owner's to answer any more.
    if (loadJob(job.id, env)?.escalated.some((id) => next.includes(id))) {
      await updateJob(job.id, (fresh) => {
        fresh.escalated = fresh.escalated.filter((id) => !next.includes(id))
      }, env)
    }
    for (const task of job.tasks.filter((t) => (t.stage ?? 1) === stage + 1)) {
      const now = await team.task(task.id)
      if (now?.state !== 'blocked' || now.hold?.kind !== 'needs_input' || !now.hold.reason?.startsWith(stageHeld(stage))) continue
      await team.taskUnblock({ id: task.id }).catch((error: unknown) => log(`#${task.id}: couldn't be let go after stage ${stage} merged: ${message(error)}`))
    }
  }

  /**
   * A full-access task with words from outside in its thread: marked for good, held for the owner with the reason, and
   * said so in its thread, in place of a run. The hold is the owner's approval hold, so it shows as the owner's to
   * settle; approving it only brings it back here. Cancel it, or start the work again sandboxed.
   */
  async function holdFull(id: number, job: string): Promise<void> {
    log(`#${id}: ${FULL_OUTSIDE}: not started, and held for the owner`)
    await updateJob(job, (fresh) => {
      fresh.outside = [...new Set([...(fresh.outside ?? []), id])]
      if (!fresh.escalated.includes(id)) fresh.escalated.push(id)
    }, env)
    await team.taskBlock({ id, kind: APPROVAL, reason: `${FULL_OUTSIDE}: cancel it, or start it again as sandboxed work` })
    await team.reply({ to: id, text: unnamed(`Not started: ${FULL_OUTSIDE}, and this one has some. It is held for the owner: cancel it, or start the work again sandboxed. Approving it only brings it back here.`) })
  }

  /**
   * A full-access task whose trusted run was ended because the board couldn't be read: held for the owner with that
   * reason, and not marked for good, so approving it runs it again as before.
   */
  async function holdUnread(id: number, job: string): Promise<void> {
    log(`#${id}: ${FULL_UNREAD}: not started again, and held for the owner`)
    await updateJob(job, (fresh) => {
      if (!fresh.escalated.includes(id)) fresh.escalated.push(id)
    }, env)
    await team.taskBlock({ id, kind: APPROVAL, reason: `${FULL_UNREAD}: approve it to run again, or cancel it` })
    await team.reply({ to: id, text: unnamed(`Stopped: ${FULL_UNREAD}, so its run was ended. It is held for the owner: approve it to run again, or cancel it.`) })
  }

  async function launch(id: number): Promise<void> {
    const box: { run?: { pid: number; exited: Promise<number> }; number: number; job: string; refuse?: true } = { number: 0, job: '' }
    try {
      const job = jobOf(id)
      if (job?.paused) paused.add(job.id)
      if (!job || job.paused || job.crew?.seats[job.tasks.findIndex(t=>t.id===id)]?.machine) return drop(id)
      box.job = job.id
      const read = await team.task(id)
      const state = read?.state
      // The check as the board has it now: trust is given only for the exact command approved at Start.
      const onBoard = read?.check && 'command' in read.check ? read.check.command : null
      if (state !== 'ready') {
        log(`#${id} is ${state ?? 'not on the board'}, not ready: not started`)
        return drop(id)
      }
      const worker = job.tasks.find((t) => t.id === id)?.worker ?? ''
      if (!validWorker(worker)) {
        log(`#${id}: its card names "${worker}" as the worker, which isn't one of config.work.workers or is an agent's profile: not started`)
        return drop(id)
      }
      // However it came to be launched (an event, the sweep, a restart), a task its worker approved runs no further.
      if (await vet(id, worker)) return drop(id)
      // A Plan's later stage starts only from the stage before, merged.
      const stage = job.tasks.find((t) => t.id === id)?.stage ?? 1
      if (stage > 1 && !(await stageMerged(job.id, stage - 1))) return drop(id)
      const outside = (job.outside ?? []).includes(id) || (await outsideText(id))
      if (stopped) return drop(id)
      if (job.access === 'full' && outside) {
        unread.delete(id)
        await holdFull(id, job.id)
        return drop(id)
      }
      // Its last run was ended because the board couldn't be read: this launch alone goes without trust, or is held.
      const unreadOnce = unread.has(id)
      if (job.access === 'full' && unreadOnce) {
        unread.delete(id)
        await holdUnread(id, job.id)
        return drop(id)
      }
      // The run number is taken and the run started inside the job's write, so the record and the run agree.
      await updateJob(job.id, (fresh) => {
        const entry = fresh.tasks.find((t) => t.id === id)
        // stop() may have come while this write waited its turn.
        if (fresh.paused) paused.add(fresh.id)
        if (stopped || fresh.closed || fresh.paused || !entry) return
        if (fresh.runs[id]?.stalled) {
          stalled.add(id)
          return
        }
        // Persist the ceiling across host restarts. Replacing the record on spawn consumes one owner retry.
        const last = fresh.runs[id]
        if (fresh.provider === 'codex' && last && last.run >= CODEX_LAUNCHES && !last.retryGranted) {
          last.stalled = true
          stalled.add(id)
          return
        }
        box.number = (last?.run ?? 0) + 1
        // The flag is read again here: outside text may have been recorded since.
        const isOutside = outside || (fresh.outside ?? []).includes(id)
        if (fresh.access === 'full' && isOutside) {
          box.refuse = true
          return
        }
        const argv = runArgs(fresh, entry, { outside: isOutside || unreadOnce, onBoard, guard: opts.guard, worktreeRoot: opts.worktreeRoot })
        unread.delete(id)
        if (unreadOnce && entry.check) log(`#${id}: its last run was ended because ${BOARD_UNREAD}: this run goes without --trust-check`)
        else if (entry.check && !isOutside && !argv.includes('--trust-check')) log(`#${id}: its check on the board isn't the command approved at Start: it runs without --trust-check, and its check waits for the owner`)
        box.run = spawn(argv, runEnv(), { log: join(logsDir(), `${fresh.id}-${id}-${box.number}.log`) })
        const token = tokenId(opts.served.token)
        fresh.runs[id] = { pid: box.run.pid > 0 ? box.run.pid : null, run: box.number, state: 'running', ...(token ? { token } : {}) }
        running.set(id, box.run.pid > 0 ? box.run.pid : null)
        if (argv.includes('--trust-check')) trusted.add(id)
        else trusted.delete(id)
        if (fresh.access === 'full') full.add(id)
        else full.delete(id)
      }, env)
      if (box.refuse) {
        await holdFull(id, job.id)
        return drop(id)
      }
    } catch (error) {
      log(`#${id} ${box.run ? 'started, but its run could not be recorded' : 'not started'}: ${message(error)}`)
    }
    const run = box.run
    if (!run) return drop(id)
    running.set(id, run.pid > 0 ? run.pid : null)
    watching.set(id, { job: box.job, run: box.number })
    log(`#${id} run ${box.number} started (pid ${run.pid}) for ${box.job}`)
    void run.exited.then((code) => track(finish(id, box.job, box.number, code)))
    // Words posted between reading the thread and the start would have found no watched run to stop: read it once more.
    if (trusted.has(id) || full.has(id)) track(outsideText(id).then((outside) => (outside ? distrust(id, box.job) : undefined)))
    // And its check, which launch() read before the start.
    if (trusted.has(id)) track(recheck(id, box.job))
  }

  /**
   * A run ended: record it, relaunch if its task turned ready meanwhile or this supervisor stopped it, and close the job
   * if that was its last task. A run that neither blocked nor completed its task counts toward a stall.
   */
  async function finish(id: number, job: string, run: number, code: number | null): Promise<void> {
    log(`#${id} run ${run} exited ${code ?? 'with a code nobody saw (started by an earlier host)'}`)
    // The slot is free at once, but the task stays held until its end is decided and recorded: a sweep or a ready
    // event meanwhile only notes it (`again`), so no run starts past a stall or onto a claim still being given back.
    running.delete(id)
    watching.delete(id)
    adopted.delete(id)
    trusted.delete(id)
    full.delete(id)
    finishing.add(id)
    const endedByUs = killed.delete(id)
    const moved = progressed.delete(id)
    // After stop() the record is left for the next start() to reconcile.
    if (stopped) {
      finishing.delete(id)
      held.delete(id)
      again.delete(id)
      return
    }
    pump()
    let relaunch = false
    try {
      const task = await team.task(id)
      let state = task?.state
      // A run killed before `mu` could give back its claim (SIGKILL, or a SIGTERM during its setup) leaves it held,
      // and this supervisor knows that run is gone: it gives the claim back, as start() does for a dead run.
      if (endedByUs && state === 'claimed') {
        const profile = task?.claim?.by.profile ?? loadJob(job, env)?.tasks.find((t) => t.id === id)?.worker
        if (profile) {
          await release(id, profile).then(() => (state = 'ready'), (error: unknown) => log(`#${id}: its stopped run left its claim, and it couldn't be released: ${message(error)}`))
        }
      }
      log(`#${id} is ${state ?? 'not on the board'} after run ${run}`)
      const quiet = endedByUs || moved || state === 'blocked' || state === 'completed' ? 0 : (idle.get(id) ?? 0) + 1
      idle.set(id, quiet)
      const stall = quiet >= STALL_RUNS
      if (stall) stalled.add(id)
      let token: string | undefined
      let ended = false
      await updateJob(job, (fresh) => {
        const record = fresh.runs[id]
        if (!record || record.run !== run) return
        record.state = 'exited'
        if (code !== null) record.exit = code
        if (stall) record.stalled = true
        token = record.token
        ended = true
      }, env)
      if (ended) opts.onRunEnded?.(token)
      if (stall) log(`#${id} STALLED: ${quiet} runs in a row ended without blocking or completing it. It is not relaunched; look at its run logs.`)
      // Ready signals seen during the run or while finishing count; launch() reads the board before it starts anything.
      else relaunch = again.has(id) || (endedByUs && state === 'ready')
    } finally {
      finishing.delete(id)
      held.delete(id)
      again.delete(id)
      if (relaunch) want(id)
      pump()
    }
    await closeIfDone(job)
  }

  /**
   * A Plan's task that failed or was canceled: the later stages wait on it for ever, so they are canceled, and the work
   * thread (the task's own, for a job with none) says so once. Their states, as they are after. Only what isn't settled
   * yet is canceled, so a second look cancels and says nothing.
   */
  async function cancelLater(job: Job, states: (string | undefined)[]): Promise<(string | undefined)[]> {
    const stageOf = (at: number): number => job.tasks[at]!.stage ?? 1
    const ended = job.tasks.findIndex((_, at) => (states[at] === 'failed' || states[at] === 'canceled') && job.tasks.some((_, later) => stageOf(later) > stageOf(at)))
    if (ended < 0) return states
    const stage = stageOf(ended)
    const after = [...states]
    let canceled = 0
    for (const [at, task] of job.tasks.entries()) {
      if (stageOf(at) <= stage || (after[at] !== undefined && SETTLED.has(after[at]!))) continue
      try {
        await team.taskCancel({ id: task.id })
        after[at] = 'canceled'
        canceled++
      } catch (error) {
        log(`#${task.id}: couldn't be canceled after #${job.tasks[ended]!.id} of stage ${stage} ended: ${message(error)}`)
      }
    }
    if (canceled === 0) return after
    const last = Math.max(...job.tasks.map((_, at) => stageOf(at)))
    const which = last === stage + 1 ? `Stage ${stage + 1}` : `Stages ${stage + 1}–${last}`
    const line = `${which} won't run: #${job.tasks[ended]!.id} ${states[ended] === 'failed' ? 'failed' : 'was canceled'}. Its later tasks were canceled.`
    log(`${job.id}: ${line}`)
    await team.reply({ to: job.thread ?? job.tasks[ended]!.id, text: line }).catch((error: unknown) => log(`${job.id}: couldn't say so in its thread: ${message(error)}`))
    return after
  }

  async function closeIfDone(id: string): Promise<void> {
    const job = loadJob(id, env)
    if (!job || job.closed) return
    const states = stopped ? [] : await cancelLater(job, await Promise.all(job.tasks.map((t) => team.task(t.id).then((task) => task?.state))))
    if (stopped) return
    // Before the job can close: a completed task's branch is looked at however its end was seen, by event or by its
    // run, and a look that didn't settle keeps the job open for the sweep to look again.
    let unsettled = false
    for (const [at, entry] of job.tasks.entries()) {
      if (states[at] === 'completed' && !stopped && !(await flagGuarded(job, entry.id))) unsettled = true
    }
    if (unsettled) unflagged.add(id)
    else unflagged.delete(id)
    if (stopped || unsettled || !states.every((state) => state !== undefined && SETTLED.has(state))) return
    const saved = await updateJob(id, (fresh) => {
      // The owner may have added work while we inspected the original tasks.
      if (fresh.tasks.length === job.tasks.length) fresh.closed = true
    }, env)
    if (!saved?.closed) return
    log(`${id} closed: every task is completed, failed or canceled`)
    // Its run logs from more than a week ago go; the recent ones stay to be read.
    const pruned = pruneLogs(id, env)
    if (pruned > 0) log(`${id}: deleted ${pruned} run log${pruned === 1 ? '' : 's'} older than 7 days`)
  }

  const checkRuns = (): void => {
    for (const [id, run] of adopted) {
      if (alive(run.pid, id)) continue
      adopted.delete(id)
      track(finish(id, run.job, run.run, null))
    }
    // Only the supervisor owning this exact run can honor a restart request.
    for (const [id, watched] of watching) {
      if (killed.has(id)) continue
      const job = loadJob(watched.job, env)
      if (!job || job.closed || job.board !== here) continue
      const run = job.runs[id]
      if (run?.restart === true && run.run === watched.run && run.state === 'running' && run.pid === running.get(id)) kill(id)
    }
  }

  /** The task's question has been settled: it is no longer escalated to the owner. Done in the job's write queue. */
  async function unescalate(id: number): Promise<void> {
    const job = jobOf(id)
    if (!job?.escalated.includes(id)) return
    await updateJob(job.id, (fresh) => {
      fresh.escalated = fresh.escalated.filter((task) => task !== id)
    }, env)
  }

  const onEvent = (e: BoardEvent): void => {
    if (stopped) return
    if (!started) {
      early.push(e)
      return
    }
    if (e.type === 'message.posted' || e.type === 'message.edited') {
      if (typeof e.thread === 'number' && (trusted.has(e.thread) || full.has(e.thread))) track(outsideArrived(e.thread, e))
      return
    }
    const id = e.data.id
    if (!e.type.startsWith('task.') || typeof id !== 'number') return
    // Escalation is for one question: a task that leaves blocked, however, takes it with it, so the next one starts fresh.
    if (e.data.from === 'blocked' && e.data.state !== 'blocked') track(unescalate(id))
    // Any change to a task with a trusted run: its check is read again, and a check that moved ends the run.
    if (trusted.has(id)) {
      const job = jobOf(id)
      if (job) track(recheck(id, job.id))
    }
    if ((e.type === 'task.blocked' || e.type === 'task.completed') && running.has(id)) progressed.add(id)
    // muster says a task is ready again in more ways than `task.ready`; launch() reads the board before it starts anything.
    const ready =
      e.type === 'task.ready' || e.type === 'task.released' || e.type === 'task.expired' ||
      ((e.type === 'task.created' || e.type === 'task.reopened') && e.data.state === 'ready')
    const settled = e.type === 'task.completed' || e.type === 'task.failed' || e.type === 'task.canceled'
    const cleared = (e.type === 'task.ready' || e.type === 'task.waiting') && e.data.from === 'blocked'
    if (!ready && !settled && !cleared) return
    const job = jobOf(id)
    if (!job) return
    const worker = job.tasks.find((t) => t.id === id)?.worker
    // A worker that cleared a hold itself isn't relaunched until the host has looked whether it approved itself.
    if (cleared && worker !== undefined && e.by.profile === worker) {
      track(vet(id, worker).then((self) => (self || !ready ? undefined : want(id))))
      return
    }
    if (!ready && !settled) return
    if (ready) want(id)
    else track(closeIfDone(job.id))
  }

  /** Every open job's tasks that nothing holds, read from the board: those that read ready are launched. Jobs kept open by a look that didn't settle are looked at again. */
  async function sweepOnce(): Promise<void> {
    for (const job of [...unflagged]) {
      if (stopped) return
      await closeIfDone(job)
    }
    for (const job of openJobs(here, env)) {
      if (job.paused) { paused.add(job.id); continue }
      for (const { id } of job.tasks) {
        if (stopped) return
        // `pnpm job retry` clears a stall in the record and nothing else: the task is taken up again from here.
        if (stalled.has(id) && !job.runs[id]?.stalled) {
          stalled.delete(id)
          idle.delete(id)
          log(`#${id}: its stall was cleared; it may run again`)
        }
        if (held.has(id) || stalled.has(id)) continue
        if ((await team.task(id))?.state === 'ready') want(id)
      }
    }
  }

  /** Each open job's tasks as the board has them now: the dead runs marked exited, ready tasks launched, dead claims released. */
  async function reconcile(jobs: ReturnType<typeof openJobs>, gone: Map<string, Map<number, number | null>>): Promise<void> {
    for (const job of jobs) {
      const dead = gone.get(job.id)
      if (dead) {
        await updateJob(job.id, (fresh) => {
          for (const [id, pid] of dead) {
            const record = fresh.runs[id]
            if (record?.state === 'running' && record.pid === pid) record.state = 'exited'
          }
        }, env)
      }
      for (const entry of job.tasks) {
        if (adopted.has(entry.id)) {
          // Outside text may have come while no host was watching, and its event is behind us: read the thread, as
          // launch() does after a start, and end a trusted or full-access run that now has some.
          if ((trusted.has(entry.id) || full.has(entry.id)) && (await outsideText(entry.id))) await distrust(entry.id, job.id)
          // Its check may have moved while no host watched, as launch() reads it before a start.
          await recheck(entry.id, job.id)
          // Answered while no host was watching: its ready event is behind us, so it is relaunched when its run ends.
          if ((await team.task(entry.id))?.state === 'ready') again.add(entry.id)
          continue
        }
        if (held.has(entry.id)) continue
        const task = await team.task(entry.id)
        if (stopped) return
        if (task?.state === 'ready') want(entry.id)
        // Only a claim this host's record says a run held, and that run is gone. Any other claim isn't ours to give
        // back: it lapses with its lease, and the sweep finds the task ready then.
        else if (task?.state === 'claimed' && dead?.has(entry.id) && !held.has(entry.id)) {
          // Held while the release runs, so an event meanwhile doesn't launch it beside this.
          held.add(entry.id)
          try {
            await release(entry.id, task.claim?.by.profile ?? entry.worker)
            log(`#${entry.id} was claimed by a run that is gone: released`)
            queue.push(entry.id)
            pump()
          } catch (error) {
            held.delete(entry.id)
            log(`#${entry.id} is claimed by a run that is gone, and couldn't be released, so it is left as it is: ${message(error)}`)
          }
        }
      }
      await closeIfDone(job.id)
    }
  }

  return {
    async start() {
      stopped = false
      started = false
      here = await boardOf(team)
      // openJobs skips what it can't read, so one bad file doesn't hide the rest; it is said here, as it is never run.
      for (const name of readdirSync(jobsDir(env)).filter((n) => n.endsWith('.json')).sort()) {
        if (!loadJob(name.slice(0, -'.json'.length), env)) log(`supervisor: ${name} can't be read as a job, so nothing in it is run`)
      }
      const jobs = openJobs(here, env)
      for (const job of jobs) if (job.paused) paused.add(job.id)
      // First, before any await: which recorded runs still live. They take their slots and are watched, never relaunched.
      const gone = new Map<string, Map<number, number | null>>()
      for (const job of jobs) {
        for (const { id, check } of job.tasks) {
          const record = job.runs[id]
          if (record?.stalled) stalled.add(id)
          if (record?.state !== 'running' || running.has(id)) continue
          if (record.pid !== null && alive(record.pid, id)) {
            adopted.set(id, { pid: record.pid, job: job.id, run: record.run })
            running.set(id, record.pid)
            watching.set(id, { job: job.id, run: record.run })
            held.add(id)
            // Whether it was given --trust-check isn't recorded: one that could have been is treated as if it was.
            if (check !== null && !(job.outside ?? []).includes(id)) trusted.add(id)
            if (job.access === 'full') full.add(id)
            log(`#${id} run ${record.run} is still going (pid ${record.pid})`)
          } else {
            if (!gone.has(job.id)) gone.set(job.id, new Map())
            gone.get(job.id)!.set(id, record.pid)
          }
        }
      }
      if (!stopped && !poll) {
        poll = setInterval(checkRuns, ADOPTED_POLL_MS)
        poll.unref()
      }
      // Events wait until the reconcile below is done: a stale ready event replayed earlier could launch a task the
      // loop then skips, and that launch would drop it as not ready, leaving a dead run's claim in place.
      try {
        await reconcile(jobs, gone)
      } finally {
        started = true
        for (const e of early.splice(0)) onEvent(e)
      }
      if (!stopped && !sweep) {
        // One sweep at a time: a slow board must not pile them up.
        let sweeping = false
        const interval = opts.sweepMs ?? SWEEP_MS
        let next = Date.now() + interval
        sweep = setInterval(() => {
          if (sweeping) return
          // Only re-read held jobs between regular sweeps. Resume never waits two minutes.
          let resumed = false
          for (const id of paused) {
            const job = loadJob(id, env)
            if (job?.paused && !job.closed) continue
            paused.delete(id)
            if (job && !job.closed) resumed = true
          }
          if (!resumed && Date.now() < next) return
          next = Date.now() + interval
          sweeping = true
          track(sweepOnce().finally(() => (sweeping = false)))
        }, Math.min(interval, 1500))
        sweep.unref()
      }
    },

    onEvent,

    async stop() {
      // Live runs go on, and their ends aren't recorded here: the next start() finds them, alive or exited.
      stopped = true
      for (const id of queue.splice(0)) held.delete(id)
      if (poll) clearInterval(poll)
      poll = null
      if (sweep) clearInterval(sweep)
      sweep = null
      await Promise.allSettled([...pending])
    },

    live: () => [...running.values()].filter((pid): pid is number => pid !== null && pid > 0),
  }
}
