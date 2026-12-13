import { createHash } from 'node:crypto'
import { team } from '@/lib/board'
import { refused } from '@/lib/guard'
import { jobBody, jobError } from '@/lib/job-respond'
import { jobDiff } from '@/lib/job-diff'
import { hostUrl } from '@/lib/host-record'
import { boardOf, loadJob, taskBranch } from '@/lib/jobs'
import { ok, failed } from '@/lib/respond'
import { stillAsked } from '@/lib/questions'
import { APPROVAL } from '@/lib/routing'
import { parseLines } from '@/lib/patch-lines'

export async function POST(request: Request) {
  const no = refused(request, { write: true, keyAlways: true })
  if (no) return no
  const body = await jobBody(request, ['job', 'task', 'base', 'tip', 'asked', 'notes', 'context'])
  if (body instanceof Response) return body
  const { job, task, base, tip, asked, notes, context = 3 } = body
  const stale = () => jobError(409, 'changed', 'The task or branch changed. Open the latest diff.')
  const invalid = () => jobError(400, 'comment', 'Select up to ten comments on visible lines of the current patch.')
  if (
    typeof context !== 'number' || ![3, 25, 100, 1000].includes(context) ||
    typeof job !== 'string' ||
    typeof task !== 'number' ||
    !Number.isSafeInteger(task) ||
    !Array.isArray(notes) ||
    !notes.length ||
    notes.length > 10
  )
    return invalid()
  try {
    const saved = loadJob(job)
    if (!saved || saved.board !== (await boardOf(team)) || !saved.tasks.some((t) => t.id === task)) return stale()
    const current = await team.task(task)
    const preview = current?.state === 'blocked' && current.hold?.kind === APPROVAL && !saved.closed
    if (preview ? typeof asked !== 'number' : current?.state !== 'completed' || asked !== undefined) return stale()
    const url = hostUrl(process.env)
    const branch = saved.branches?.[task]?.branch ?? (url ? taskBranch(url, task) : null)
    if (!branch || !new RegExp('^muster/[a-f0-9]{8}/' + task + '$').test(branch)) return stale()
    const diff = await jobDiff(saved, task, branch, preview ? 'preview' : 'review', undefined, context)
    if (diff.tip !== tip || diff.base !== base || diff.moved || saved.reviews?.[task]?.decision) return stale()
    const comments: string[] = []
    for (const n of notes) {
      const f = diff.files.find((f) => f.path === n?.path)
      if (
        !f?.at ||
        f.hidden ||
        f.shown !== 'whole' ||
        n.tip !== tip ||
        typeof n.text !== 'string' ||
        !n.text.trim() ||
        n.text.length > 1500 ||
        !['old', 'new'].includes(n.side) ||
        !Number.isInteger(n.start) ||
        !Number.isInteger(n.end) ||
        n.start > n.end
      )
        return invalid()
      const lines = parseLines(
        diff.patch
          .slice(...f.at)
          .replace(/\n$/, '')
          .split('\n'),
      )
      const has = (at: number) => lines.some((l) => (n.side === 'old' ? l.left : l.right) === at)
      if (!has(n.start) || !has(n.end)) return invalid()
      comments.push(JSON.stringify(f.path) + ' (' + n.side + ' lines ' + n.start + '–' + n.end + '): ' + n.text)
    }
    const text = (
      'Changes requested on #' +
      task +
      ' at ' +
      diff.tip +
      '. Revise only the requested lines. Commit locally, then block again with kind awaiting_approval for fresh review. Do not complete, merge or push.\n\n' +
      comments.join('\n\n')
    ).replaceAll('@[', '@ [')
    const idempotencyKey = createHash('sha256')
      .update(JSON.stringify([job, task, asked, text]))
      .digest('hex')
    if (preview) {
      if (typeof asked !== 'number' || !(await stillAsked(team, task, asked))) return stale()
      const answer = await team.taskAnswer({ ids: [task], kind: APPROVAL, text, idempotencyKey })
      if (!answer.answered.length) return stale()
    } else await team.reply({ to: task, text, idempotencyKey })
    return ok({ text })
  } catch (e) {
    return failed(e)
  }
}
