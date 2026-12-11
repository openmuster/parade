// Every change to a job file goes through here, so two writers in the host (the supervisor recording a run,
// lead counting an answer) never write a stale copy over a fresh one: each change loads the file as the last
// change left it, applies itself, and saves, one at a time per job. Within the host that is a queue; across processes
// (`pnpm job stop` and `retry` write a job's file beside the host: scripts/job.ts) it is a lockfile,
// `jobs/<id>.lock`, made with O_EXCL and holding its writer's pid, held only around one load, change and save. A lock
// whose pid is gone, or older than 30 s, is stale and taken over, by one writer at a time (takeOver): a writer killed
// mid-change can't stop the others. A writer removes the lock only while it still holds its pid.
import { randomBytes } from 'node:crypto'
import { closeSync, linkSync, openSync, readFileSync, renameSync, rmSync, statSync, writeSync } from 'node:fs'
import { join } from 'node:path'
import { stateDir } from './activity.ts'
import { JOB_ID, jobsDir, loadJob, saveJob, type Job } from './jobs.ts'

type Env = Record<string, string | undefined>

/** A lock older than this is stale, whoever holds it. */
const STALE_MS = 30_000
/** How long a writer waits for a lock before it gives up, and how often it looks. */
const WAIT_MS = 60_000
const LOOK_MS = 5

/** Whether a pid names a live process. EPERM: alive, someone else's. */
const live = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/**
 * Moves a stale lock aside, under a name of this writer's own, so two writers can't both remove it: only one rename
 * takes it. When what was moved isn't the lock looked at (another writer took that over, and this one moved the new
 * holder's), it is linked back, which fails if a lock is there again; then the next look decides.
 *
 * A window remains with three writers: between this rename and the link back, the lock's name is free, so a third can
 * take it while the holder whose lock was moved still writes; and when the link back fails, that holder's lock is lost.
 * Two writers may then change the file at once, and one change can be lost. Nothing stays stuck: a lock left behind
 * is stale after 30 s, or at once when its pid is gone, and is taken over. Only `pnpm job` writes beside the host.
 */
function takeOver(path: string, ino: number): void {
  const aside = `${path}.${process.pid}.${randomBytes(4).toString('hex')}`
  renameSync(path, aside)
  try {
    if (statSync(aside).ino !== ino) linkSync(aside, path)
  } finally {
    rmSync(aside, { force: true })
  }
}

/** Removes the lock only while it is still this writer's: a writer stalled past 30 s may have lost it to another. */
function release(path: string): void {
  try {
    if (readFileSync(path, 'utf8') === String(process.pid)) rmSync(path, { force: true })
  } catch {
    // Already gone.
  }
}

/** Takes `jobs/<id>.lock`, waiting for a live holder and taking over a stale one, and resolves with its release. */
async function lock(id: string, env?: Env): Promise<() => void> {
  // An id that is no job's names no file to lock, and loadJob finds nothing by it.
  if (!JOB_ID.test(id)) return () => {}
  const path = join(jobsDir(env), `${id}.lock`)
  const end = Date.now() + WAIT_MS
  for (;;) {
    try {
      const fd = openSync(path, 'wx', 0o600)
      try {
        writeSync(fd, String(process.pid))
      } finally {
        closeSync(fd)
      }
      return () => release(path)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }
    try {
      const seen = statSync(path)
      const holder = Number(readFileSync(path, 'utf8'))
      // An empty file is a holder between its open and its write: not stale until it is old.
      if (Date.now() - seen.mtimeMs > STALE_MS || (holder > 0 && !live(holder))) takeOver(path, seen.ino)
    } catch {
      // Gone between the open and the look, or taken over by another: try again.
    }
    if (Date.now() > end) throw new Error(`job ${id} is locked by another writer (${path})`)
    await new Promise((resolve) => setTimeout(resolve, LOOK_MS))
  }
}

/** The last change queued per job, keyed by state folder and id, so tests with their own folders don't wait on each other. */
const queues = new Map<string, Promise<unknown>>()

/**
 * Loads the job, lets `change` modify it in place, and saves it, after every change queued before it for the same
 * job. Resolves with the job as saved, or null when there is no readable job by that id, which saves nothing. A
 * change that throws saves nothing, rejects with its error, and doesn't stop the next one.
 */
export function updateJob(id: string, change: (job: Job) => void | Promise<void>, env?: Env): Promise<Job | null> {
  const key = join(stateDir(env), id)
  const run = async (): Promise<Job | null> => {
    const release = await lock(id, env)
    try {
      const job = loadJob(id, env)
      if (!job) return null
      await change(job)
      saveJob(job, env)
      return job
    } finally {
      release()
    }
  }
  const next = (queues.get(key) ?? Promise.resolve()).then(run, run)
  queues.set(key, next)
  const forget = (): void => {
    if (queues.get(key) === next) queues.delete(key)
  }
  next.then(forget, forget)
  return next
}
