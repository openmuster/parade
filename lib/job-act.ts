// The work view's actions on running work (spec section 7), each the owner's act: Stop (the whole work), Retry (a
// stalled or failed task), Accept anyway (the owner's unblock of a `verify_failed` hold) and Take over (lead's question
// sent to the owner now). app/api/act asks for the key for each, always; each is refused while no host runs work, as
// a click then would change a file nobody reads, and each acts only on a job of this board and a task in it.
import type { Board } from '@openmuster/muster'
import { Refusal } from './act.ts'
import { hostRunsWork } from './host-record.ts'
import { clearStall, stopJob } from './job-control.ts'
import { updateJob } from './job-write.ts'
import { boardOf, loadJob, type Job } from './jobs.ts'
import { askIndex, ASKED } from './questions.ts'
import { APPROVAL } from './routing.ts'

type Env = Record<string, string | undefined>

/** The actions that change work, which app/api/act takes only with the key. */
export const WORK_ACTS: ReadonlySet<string> = new Set(['jobPause', 'jobResume', 'jobStop', 'jobRetry', 'checkAccept', 'takeOver'])

export const WORK_DOWN = "parade's host isn't running work, so nothing was changed. Reconnect in agent settings, then try again."

/** The hold `checkAccept` releases: a check that failed, held for the owner to accept or not. */
export const CHECK_HOLD = 'verify_failed'

/** The job named, on this board: anything else, an id that isn't one included, is no job here. */
async function jobOf(team: Board, value: unknown, env: Env): Promise<Job> {
  const job = typeof value === 'string' ? loadJob(value, env) : null
  if (!job || job.board !== (await boardOf(team))) throw new Refusal('not_found', 'No such work on this board.')
  return job
}

function taskOf(job: Job, value: unknown): number {
  if (typeof value !== 'number' || !job.tasks.some((entry) => entry.id === value)) throw new Refusal('not_found', `That task isn't part of this work.`)
  return value
}

const open = (job: Job): void => {
  if (job.closed) throw new Refusal('closed', 'This work was stopped: nothing more of it runs. Start it again as new work.')
}

/** Does one of WORK_ACTS as the owner, and says what changed. */
export async function workAct(team: Board, ask: Record<string, unknown>, env: Env): Promise<unknown> {
  if (!hostRunsWork(env)) throw new Refusal('down', WORK_DOWN)
  const job = await jobOf(team, ask.job, env)
  if (ask.do === 'jobPause' || ask.do === 'jobResume') {
    const paused = ask.do === 'jobPause'
    const saved = await updateJob(job.id, fresh => {
      open(fresh)
      fresh.paused = paused
    }, env)
    if (!saved) throw new Refusal('not_found', 'Work no longer available.')
    return { paused }
  }
  if (ask.do === 'jobStop') return stopJob(job.id, env)
  const id = taskOf(job, ask.task)
  const task = await team.task(id)
  switch (ask.do) {
    case 'jobRetry': {
      open(job)
      if (job.runs[id]?.stalled) {
        await clearStall(job.id, id, env)
        return { id, retried: 'stall' }
      }
      if (task?.state === 'failed') {
        // muster starts its check's attempts again; the host launches it on `task.reopened`.
        await team.taskReopen({ id })
        return { id, retried: 'reopened' }
      }
      throw new Refusal('not_stuck', `#${id} isn't stalled or failed: there is nothing to retry.`)
    }
    case 'checkAccept': {
      open(job)
      if (task?.state !== 'blocked' || task.hold?.kind !== CHECK_HOLD) {
        throw new Refusal('not_held', task?.state === 'failed' && task.failKind === CHECK_HOLD
          ? `#${id}'s check used all its attempts, and the board failed the task: there is no hold to accept it from. Retry it, or look at its work in its thread.`
          : `#${id} isn't held on a failed check.`)
      }
      return team.taskUnblock({ id })
    }
    case 'takeOver': {
      open(job)
      const kind = task?.state === 'blocked' ? task.hold?.kind : undefined
      const asked = (kind === ASKED || kind === APPROVAL) && (await askIndex(team)).asked.get(id)?.kind === kind
      if (!asked || job.questions !== 'lead' || job.escalated.includes(id)) throw new Refusal('not_asking', `#${id} isn't waiting on lead.`)
      await updateJob(job.id, (fresh) => {
        if (!fresh.escalated.includes(id)) fresh.escalated.push(id)
      }, env)
      return { id, escalated: true }
    }
    default:
      throw new Refusal('invalid', 'Not something this page does.')
  }
}
