import { integrate, ReviewError } from '@/lib/review'
import { team } from '@/lib/board'
import { refused } from '@/lib/guard'
import { jobBody, jobError } from '@/lib/job-respond'
import { jobDiff } from '@/lib/job-diff'
import { updateJob } from '@/lib/job-write'
import { boardOf, loadJob, type Job } from '@/lib/jobs'
import { ok } from '@/lib/respond'
import { approve, combine, reviewSnapshot, SwarmError } from '@/lib/swarm-review'

async function snapshot(job: Job) {
  if (job.provider !== 'codex' || job.board !== await boardOf(team)) throw new SwarmError('No mixed swarm on this board.')
  return combine(job, await Promise.all(job.tasks.map(async ({ id }) => {
    const branch = job.branches?.[id]?.branch
    if (!branch || !new RegExp('^muster/[0-9a-f]{8}/' + id + '$').test(branch) || (await team.task(id))?.state !== 'completed')
      throw new SwarmError('Waiting for all completed branches. Refresh to try again.')
    const brief = (await team.readThread({ id })).message.text
    return { task: id, brief, diff: await jobDiff(job, id, branch) }
  })))
}

const running = new Set<string>()

export async function POST(request: Request) {
  const no = refused(request, { keyAlways: true, write: true })
  if (no) return no
  const body = await jobBody(request, ['job', 'action', 'digest'])
  if (body instanceof Response) return body
  const { job: id, action, digest } = body
  try {
    const job = typeof id === 'string' && loadJob(id)
    if (!job || typeof action!=='string' || !['load','review','approve','check','merge'].includes(action)) throw new SwarmError('Invalid mixed swarm request.')
    const data = { ...await snapshot(job), target:job.ref }
    const review = job.swarmReview?.digest === data.digest ? job.swarmReview : undefined
    if (action === 'load') return ok({ ...data, review })
    if (digest !== data.digest) throw new SwarmError('Changes moved. Refresh the diff.')
    if (running.has(job.id)) throw new SwarmError('Review in progress. Refresh shortly.')
    running.add(job.id)
    try {
      const result = action === 'review' && !review ? await reviewSnapshot(data,job.crew?.reviewer) : undefined
      const saved = await updateJob(job.id, async fresh => {
        if ((await snapshot(fresh)).digest !== digest) throw new SwarmError('Changes moved. Refresh the diff.')
        if (result && fresh.swarmReview?.digest !== digest) fresh.swarmReview = result
        if (action === 'approve') approve(fresh, digest)
        if (action === 'check' || action === 'merge') {
          if (!fresh.swarmReview?.pass || fresh.swarmReview.digest!==digest || fresh.swarmReview.merged) throw new SwarmError('Review the current changes first.')
          fresh.swarmReview.tree=integrate(fresh,data,action==='merge')
        }
      })
      if (!saved) throw new SwarmError('Work no longer available.')
      return ok({ ...data, review: saved.swarmReview })
    } finally { running.delete(job.id) }
  } catch (error) {
    return jobError(409, 'review', error instanceof SwarmError || error instanceof ReviewError ? error.message : 'Cannot read this swarm. Check the branches and try again.')
  }
}
