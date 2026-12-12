import { team } from '@/lib/board'
import { refused } from '@/lib/guard'
import { boardOf, boardJobs, taskBranch } from '@/lib/jobs'
import { hostUrl } from '@/lib/host-record'
import { conversationDB } from '@/lib/conversation'
import { commitOf, readGit } from '@/lib/job-diff'
import { jobError } from '@/lib/job-respond'
import { ok, failed } from '@/lib/respond'
import { redact } from '@/lib/redact'
import { APPROVAL } from '@/lib/routing'

// A client can choose a published source, never a repository directory or arbitrary Git object.
type Source = { id: string; name: string; repo: string; ref: string }
export async function GET(request: Request) {
  const no = refused(request, { keyAlways: true })
  if (no) return no
  const q = new URL(request.url).searchParams
  const requested=q.get('source')
  const channel = q.get('channel')
  const missing = (message: string) => jobError(404, 'unavailable', message)
  if (!channel || process.env.MUSTER_URL) return missing('Choose a local channel.')
  try {
    const board = await boardOf(team)
    const sources: Source[] = []
    const url = hostUrl(process.env)
    for (const job of boardJobs(board).filter((j) => j.channel === channel)) {
      sources.push({
        id: job.id,
        name: (job.ref || 'Base') + ' · ' + job.repo.split('/').slice(-2).join('/') + ' · #' + job.tasks[0]?.id,
        repo: job.repo,
        ref: job.base,
      })
      for (const task of job.tasks) {
        if(requested&&requested!==job.id+'-'+task.id)continue
        const recorded = job.branches?.[task.id]
        const branch = recorded?.branch ?? (url ? taskBranch(url, task.id) : '')
        if (!new RegExp('^muster/[a-f0-9]{8}/' + task.id + '$').test(branch)) continue
        const state = await team.task(task.id)
        if (state?.state !== 'completed' && !(state?.state === 'blocked' && state.hold?.kind === APPROVAL)) continue
        sources.push({
          id: job.id + '-' + task.id,
          name: 'Task #' + task.id + ' · ' + branch,
          repo: job.repo,
          ref: state.state === 'completed' && recorded?.tip ? recorded.tip : 'refs/heads/' + branch,
        })
      }
    }
    const db = conversationDB()
    try {
      for (const row of db.prepare('SELECT * FROM projects WHERE board=? ORDER BY rowid DESC').all(board)) {
        if(requested&&requested!=='thread-'+row.thread)continue
        const thread = await team.readThread({ id: Number(row.thread) }).catch(() => null)
        if (thread?.message.channel !== channel || thread.message.deleted) continue
        sources.push({
          id: 'thread-' + row.thread,
          name: String(row.base) + ' · ' + String(row.repo).split('/').slice(-2).join('/') + ' · #' + row.thread,
          repo: String(row.repo),
          ref: 'refs/heads/' + row.base,
        })
      }
    } finally {
      db.close()
    }
    const id = q.get('source')
    if (!id) return ok({ sources: sources.map(({ id, name }) => ({ id, name })) })
    const source = sources.find((s) => s.id === id)
    if (!source) return missing('This project is unavailable.')
    const sha = await commitOf(source.repo, source.ref)
    if (!sha) return missing('This branch has not been published yet.')
    if (q.has('sha') && q.get('sha') !== sha) return jobError(409, 'changed', 'The branch changed. Refresh the files.')
    const path = q.get('path') || ''
    const parts = path.split('/')
    if (
      path &&
      (parts.some((p) => !p || p.startsWith('.') || /secret|credential|\.pem$|\.key$|\.p12$|\.pfx$|^id_(rsa|ed25519)/i.test(p)) ||
        path.includes('\0'))
    )
      return missing('Private files are hidden.')
    const file = q.has('file')
    const result = await readGit(
      source.repo,
      file ? ['cat-file', 'blob', sha + ':' + path] : ['ls-tree', '-z', path ? sha + ':' + path : sha],
      file ? 256 * 1024 : 2 * 1024 * 1024,
    )
    if (result.over) return missing('Too large to display here.')
    if (result.code) return missing('File or folder unavailable.')
    const text = result.out.toString('utf8')
    if (file) {
      if (text.includes('\0') || text.includes('\uFFFD')) return missing('Binary file. Open a text file instead.')
      const safe = redact(text)
      return ok({ sha, text: safe, hidden: safe !== text })
    }
    const entries = text
      .split('\0')
      .flatMap((line) => {
        const match = /^(040000|100644|100755) (tree|blob) [0-9a-f]+\t([^.][^\0]*)$/.exec(line)
        return match && !/secret|credential|\.pem$|\.key$|\.p12$|\.pfx$|^id_(rsa|ed25519)/i.test(match[3]!) ? [{ name: match[3]!, folder: match[2] === 'tree' }] : []
      })
      .sort((a, b) => Number(b.folder) - Number(a.folder) || a.name.localeCompare(b.name))
    return ok({ sha, entries })
  } catch (e) {
    return failed(e)
  }
}
