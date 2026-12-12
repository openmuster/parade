// The work view's actions on running work (spec section 7), each the owner's act: Stop (the whole work), Retry (a
// stalled or failed task), Accept anyway (the owner's unblock of a `verify_failed` hold) and Take over (lead's question
// sent to the owner now). app/api/act asks for the key for each, always; each is refused while no host runs work, as
// a click then would change a file nobody reads, and each acts only on a job of this board and a task in it.
import type { Board } from '@openmuster/muster'
import { Refusal } from './act.ts'
import { hostRunsWork } from './host-record.ts'
import { clearStall, stopJob } from './job-control.ts'
import { updateJob } from './job-write.ts'
import { CONTROL_BUT_NEWLINE, withBrief } from './card-rules.ts'
import { validWorker } from './trust.ts'
import { channelRefusal } from './start-refusals.ts'
import { boardOf, JOB_LABEL, loadJob, type Job } from './jobs.ts'
import { askIndex, ASKED } from './questions.ts'
import { APPROVAL } from './routing.ts'

type Env = Record<string, string | undefined>

/** The actions that change work, which app/api/act takes only with the key. */
export const WORK_ACTS: ReadonlySet<string> = new Set(['jobPause', 'jobResume', 'jobAdd', 'jobRestart', 'jobStop', 'jobRetry', 'checkAccept', 'takeOver'])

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
  if (ask.do === 'jobAdd') {
    const text = ask.text
    if (typeof text !== 'string' || !text.trim() || CONTROL_BUT_NEWLINE.test(text)) throw new Refusal('invalid', 'Enter a task without control characters.')
    const why = await channelRefusal(team, job.channel, env)
    if (why) throw new Refusal('channel', why)
    let added: number | undefined
    try {
      await updateJob(job.id, async fresh => {
        open(fresh)
        const worker = fresh.tasks[0]?.worker
        if (fresh.board !== job.board || fresh.channel !== job.channel || fresh.access !== 'sandboxed' || fresh.provider || !worker || !validWorker(worker) || fresh.tasks.some(t => t.stage !== undefined)) {
          throw new Refusal('unsupported', 'Only standard sandboxed work without stages can take an extra task.')
        }
        if (fresh.tasks.length !== ask.count) throw new Refusal('changed', 'The task list changed. Review it before adding another task.')
        // Keep the channel budget unchanged. Publish the approval before the ready event.
        const created = await team.taskCreate({
          channel: fresh.channel, text: withBrief(text.trim(), fresh.brief),
          labels: { [JOB_LABEL]: fresh.id }, hold: { kind: 'starting' },
        })
        added = created.task.id
        fresh.tasks.push({ id: added, worker, check: null, verify: null })
        if (fresh.outside?.length) fresh.outside.push(added)
      }, env)
    } catch (error) {
      if (added) await team.taskCancel({ id: added }).catch(() => undefined)
      throw error
    }
    if (!added) throw new Refusal('not_found', 'Work no longer available.')
    try {
      await team.taskUnblock({ id: added })
    } catch (error) {
      const current = await team.task(added)
      if (current?.state === 'blocked' && current.hold?.kind === 'starting') {
        await team.taskCancel({ id: added })
        throw new Refusal('start_failed', `Could not start #${added}. The task was called off.`)
      }
      throw error
    }
    return { id: added }
  }
  const id = taskOf(job, ask.task)
  const task = await team.task(id)
  switch (ask.do) {
    case 'jobRestart': {
      const updated = await updateJob(job.id, async fresh => {
        open(fresh)
        const run = fresh.runs[id]
        if (fresh.board !== job.board || !run?.pid || run.state !== 'running' || run.run !== ask.run || (await team.task(id))?.state !== 'claimed') {
          throw new Refusal('changed', 'That run has ended. Check the current task.')
        }
        run.restart = true
      }, env)
      if (!updated) throw new Refusal('not_found', 'Work no longer available.')
      return { id, restarting: true }
    }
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
