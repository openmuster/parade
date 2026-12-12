// GET /api/jobs/diff?job=<job>&task=<id> → { branch, base, tip, files, patch, cut, commands } (lib/job-diff.ts): what a
// completed or approval-blocked task changed, for the owner to review before merging it by hand (spec section 9). Always asks for the key, on
// this machine too, as GET /api/jobs does: a diff is the owner's code. Only the job and the task are read from the
// query; the branch is the one the host recorded in the job (or its serve's address names), never one a thread
// names, and the range is from the job's record. Nothing is
// merged: there is no write here, and GET is all this route takes.
import { target, unreviewable } from '@/lib/review'
import { team } from '@/lib/board'
import { refused } from '@/lib/guard'
import { changeSummary, jobDiff, NotFound } from '@/lib/job-diff'
import { hostUrl } from '@/lib/host-record'
import { boardOf, loadJob, taskBranch } from '@/lib/jobs'
import { failed, ok } from '@/lib/respond'
import { APPROVAL } from '@/lib/routing'

export const dynamic = 'force-dynamic'

const missing = (message: string): Response => Response.json({ error: { reason: 'missing', message } }, { status: 404, headers: { 'cache-control': 'no-store' } })

export async function GET(request: Request): Promise<Response> {
  const no = refused(request, { keyAlways: true })
  if (no) return no
  try {
    const query = new URL(request.url).searchParams
    const since = query.get('since') || undefined
    const id = query.get('job') ?? ''
    const said = query.get('task') ?? ''
    // loadJob takes only a job id's shape, so no id names a path.
    const job = /^\d{1,9}$/.test(said) ? loadJob(id) : null
    if (!job || job.board !== (await boardOf(team))) return missing('No such work on this board.')
    const task = Number(said)
    if (!job.tasks.some((entry) => entry.id === task)) return missing(`#${task} isn't a task of this work.`)
    // A single board read avoids fetching every job's threads, budgets and running processes.
    const currentTask = await team.task(task)
    const preview = !job.closed && currentTask?.state === 'blocked' && currentTask.hold?.kind === APPROVAL
    if (!preview && currentTask?.state !== 'completed') return missing(`#${task} is not ready for review.`)
    // The branch the host recorded, else the one its serve's address names: never one a thread names.
    const served = hostUrl(process.env)
    const branch = job.branches?.[task]?.branch ?? (served ? taskBranch(served, task) : null)
    if (!branch) return missing("The host hasn't seen this task's branch yet: start parade's host, and it looks.")
    if (!new RegExp(`^muster/[0-9a-f]{8}/${task}$`).test(branch)) return missing(`#${task}'s branch isn't one parade can name.`)
    if (query.get('summary') === '1') return ok(await changeSummary(job, task, branch, preview ? 'preview' : 'review'))
    const context = Number(query.get('context') || 3)
    if (![3, 25, 100, 1000].includes(context)) return missing('Invalid context size.')
    if (preview) {
      try {
        return ok(await jobDiff(job, task, branch, 'preview', since, context))
      } catch (error) {
        if (error instanceof NotFound) return missing('No committed diff is available yet. The worker may still be publishing its branch. Retry once it has finished.')
        throw error
      }
    }
    const diff = await jobDiff(job, task, branch, 'review', since, context)
    if (!since && job.branches?.[task]?.tip === diff.tip) {
      const current = target(job)
      const previous = job.reviews?.[task]
      diff.review = {
        repo: job.repo, ref: job.ref, target: current,
        reason: unreviewable(diff) ?? (!current ? 'Open the original target branch in this project before merging.' : undefined),
        decision: previous?.tip === diff.tip ? previous.decision : undefined,
      }
    }
    return ok(diff)
  } catch (error) {
    if (error instanceof NotFound) return missing(error.message)
    return failed(error)
  }
}
