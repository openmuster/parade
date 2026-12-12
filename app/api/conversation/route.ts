import { team } from '@/lib/board'
import { refused } from '@/lib/guard'
import { boardOf } from '@/lib/jobs'
import { conversationDB, conversation } from '@/lib/conversation'
import { project } from '@/lib/projects'
import { jobError } from '@/lib/job-respond'
import { ok, failed } from '@/lib/respond'

async function handle(request: Request) {
  const post = request.method === 'POST'
  const no = refused(request, { keyAlways: true, write: post })
  if (no) return no
  const bad = (message: string) => jobError(400, 'conversation', message)
  const thread = Number(new URL(request.url).searchParams.get('thread'))
  if (!Number.isSafeInteger(thread) || thread < 1 || process.env.MUSTER_URL) return bad('Choose a local thread.')
  const db = conversationDB()
  try {
    const board = await boardOf(team)
    if (post) {
      if (!request.headers.get('content-type')?.startsWith('application/json')) return bad('Expected JSON.')
      const { id, action, text, repo, base, original } = await request.json()
      const current = await team.readThread({ id: thread })
      if (current.message.id !== thread || current.message.deleted) return bad('This thread is unavailable.')
      if (action === 'bind') {
        const found = await project(repo)
        if (!found.branches.includes(base)) return bad('Select an existing branch.')
        const bound = db.prepare('INSERT OR IGNORE INTO projects VALUES(?,?,?,?)').run(board, thread, found.repo, base)
        if (!bound.changes) return bad('This conversation already has a project. Start another thread to switch.')
      } else {
        if (typeof id !== 'string' || !/^chat-[a-f0-9-]{36}$/.test(id)) return bad('Invalid follow-up.')
        if (['queue', 'edit'].includes(action) && (typeof text !== 'string' || !text.trim() || text.length > 16000))
          return bad('Enter up to 16,000 characters.')
        if (action === 'queue') db.prepare('INSERT OR IGNORE INTO followups(board,thread,id,text) VALUES(?,?,?,?)').run(board, thread, id, text)
        else {
          const where = " WHERE board=? AND thread=? AND id=? AND text=? AND state IN ('queued','error')"
          const args = [board, thread, id, original]
          const result =
            action === 'cancel'
              ? db.prepare("UPDATE followups SET state='done',text=''" + where).run(...args)
              : action === 'edit'
                ? db.prepare('UPDATE followups SET text=?' + where + " AND state='queued'").run(text, ...args)
                : action === 'retry'
                  ? db.prepare("UPDATE followups SET state='queued'" + where + " AND state='error' AND message IS NULL").run(...args)
                  : null
          if (!result?.changes) return bad('This message already changed or was delivered. Refresh the thread.')
        }
      }
    }
    return ok(conversation(db, board, thread))
  } catch (e) {
    return failed(e)
  } finally {
    db.close()
  }
}
export const GET = handle
export const POST = handle
