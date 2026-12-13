import { team } from '@/lib/board'
import { refused } from '@/lib/guard'
import { jobBody, jobError } from '@/lib/job-respond'
import { jobDiff } from '@/lib/job-diff'
import { updateJob } from '@/lib/job-write'
import { boardOf, JOB_ID } from '@/lib/jobs'
import { ok } from '@/lib/respond'
import { mergeReviewed, ReviewError } from '@/lib/review'

export async function POST(request: Request) {
  const no = refused(request, { keyAlways: true, write: true })
  if (no) return no
  const body = await jobBody(request, ['job', 'task', 'base', 'tip', 'head', 'decision'])
  if (body instanceof Response) return body
  const { job, task, base, tip, head, decision } = body
  if (typeof job !== 'string' || !JOB_ID.test(job) ||
      typeof task !== 'number' || !Number.isSafeInteger(task) || typeof head !== 'string' ||
      (decision !== 'merge' && decision !== 'discard' && decision !== 'restore'))
    return jobError(400, 'review', 'Invalid review.')
  try {
    const here = await boardOf(team)
    const saved = await updateJob(job, async fresh => {
      const record = fresh.branches?.[task]
      if (fresh.board !== here || !fresh.tasks.some(t => t.id === task) || !record ||
          !new RegExp('^muster/[0-9a-f]{8}/' + task + '$').test(record.branch) ||
          record.tip !== tip || (await team.task(task))?.state !== 'completed')
        throw new ReviewError('This task is no longer ready for review.')
      const diff = await jobDiff(fresh, task, record.branch)
      if (diff.tip !== tip || diff.base !== base) throw new ReviewError('The change moved. Reopen the diff.')
      const reviews = fresh.reviews ??= {}
      if (reviews[task]?.tip === tip && reviews[task]?.decision === 'merge')
        throw new ReviewError('This change has already been merged.')
      if (reviews[task]?.tip === tip && reviews[task]?.decision === 'discard' && decision === 'merge')
        throw new ReviewError('Restore this discarded change before merging.')
      if (decision === 'restore') delete reviews[task]
      else {
        if (decision === 'merge') mergeReviewed(fresh, diff, head)
        reviews[task] = { tip, decision }
      }
    })
    if (!saved) return jobError(404, 'missing', 'No such work.')
    return ok({ decision })
  } catch (e) {
    return jobError(409, 'review', e instanceof ReviewError ? e.message : 'Git could not finish this review. Check the target branch and reopen the diff.')
  }
}
