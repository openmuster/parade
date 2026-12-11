// GET /api/jobs/diff?job=<job>&task=<id> → { branch, base, tip, files, patch, cut, commands } (lib/job-diff.ts): what a
// done task changed, for the owner to review before merging it by hand (spec section 9). Always asks for the key, on
// this machine too, as GET /api/jobs does: a diff is the owner's code. Only the job and the task are read from the
// query; the branch is the one the work view names for the task, and the range is from the job's record. Nothing is
// merged: there is no write here, and GET is all this route takes.
import { team } from '@/lib/board'
import { refused } from '@/lib/guard'
import { jobDiff, NotFound } from '@/lib/job-diff'
import { boardOf, loadJob } from '@/lib/jobs'
import { failed, ok } from '@/lib/respond'
import { detailOf, workList } from '@/lib/work-state'

export const dynamic = 'force-dynamic'

const missing = (message: string): Response => Response.json({ error: { reason: 'missing', message } }, { status: 404, headers: { 'cache-control': 'no-store' } })

export async function GET(request: Request): Promise<Response> {
  const no = refused(request, { keyAlways: true })
  if (no) return no
  try {
    const query = new URL(request.url).searchParams
    const id = query.get('job') ?? ''
    const said = query.get('task') ?? ''
    // loadJob takes only a job id's shape, so no id names a path.
    const job = /^\d{1,9}$/.test(said) ? loadJob(id) : null
    if (!job || job.board !== (await boardOf(team))) return missing('No such work on this board.')
    const task = Number(said)
    if (!job.tasks.some((entry) => entry.id === task)) return missing(`#${task} isn't a task of this work.`)
    // The branch as the work view names it for this task, and only a done task's.
    const shown = detailOf(await workList(team, process.env), job.id).job?.tasks.find((entry) => entry.id === task)
    if (!shown || shown.state !== 'done' || !shown.branch) return missing(`#${task} isn't done, so it has no branch to review yet.`)
    if (!new RegExp(`^muster/[0-9a-f]{8}/${task}$`).test(shown.branch)) return missing(`#${task}'s branch isn't one parade can name.`)
    return ok(await jobDiff(job, task, shown.branch))
  } catch (error) {
    if (error instanceof NotFound) return missing(error.message)
    return failed(error)
  }
}
