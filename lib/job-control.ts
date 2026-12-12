// Stopping a job and clearing a stall: what `pnpm job stop` and `pnpm job retry` do, and the work view's Stop and
// Retry. One place, so the terminal and the page do the same. Both write the job file beside the host, through
// updateJob's lock (lib/job-write.ts).
import { updateJob } from './job-write.ts'
import { loadJob } from './jobs.ts'
import { alive } from './supervisor.ts'

type Env = Record<string, string | undefined>

export type Stopped = { id: string; stopped: number[]; unstopped: { task: number; why: string }[]; runs: { task: number; run: number; pid: number }[] }

/**
 * Closes the job, so the host starts nothing more for it, and ends each run it records as live: SIGTERM to the run's
 * process group (`mu run` and the agent it started; `mu` gives the claim back on SIGTERM). Only a pid that is still
 * a `mu run` of its task (alive()) is signalled. Their clones are kept.
 */
export async function stopJob(id: string, env?: Env): Promise<Stopped> {
  await updateJob(id, (fresh) => {
    fresh.closed = true
  }, env)
  const out: Stopped = { id, stopped: [], unstopped: [], runs: [] }
  for (const [key, run] of Object.entries(loadJob(id, env)?.runs ?? {})) {
    const task = Number(key)
    if (run.state !== 'running' || run.pid === null || !alive(run.pid, task)) continue
    try {
      process.kill(-run.pid, 'SIGTERM')
      out.stopped.push(task)
      out.runs.push({ task, run: run.run, pid: run.pid })
    } catch (error) {
      out.unstopped.push({ task, why: (error as Error).message })
    }
  }
  return out
}

/** Clear the stall and grant a single launch for a capped Codex task. The supervisor consumes it under the job lock. */
export async function clearStall(id: string, task: number, env?: Env): Promise<void> {
  await updateJob(id, (fresh) => {
    const run = fresh.runs[task]
    if (!run?.stalled) return
    if (fresh.provider === 'codex') run.retryGranted = true
    delete run.stalled
  }, env)
}
