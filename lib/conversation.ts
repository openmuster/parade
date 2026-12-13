import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { Board } from '@openmuster/muster'
import { activityDir, activityFile, stateDir } from './activity.ts'
import { boardOf } from './jobs.ts'
import { GIT, GIT_ENV } from './guard-match.ts'
import { LOCAL_ONLY, SAFE } from './stages.ts'
import { redact } from './redact.ts'

type Env = Record<string, string | undefined>
export type Binding = { repo: string; base: string }
export type FollowUp = { id: string; retryable?: number; text: string; state: 'queued' | 'posting' | 'sent' | 'error' }
export type Conversation = { project: Binding | null; items: FollowUp[] }

export function conversationDB(env: Env = process.env) {
  mkdirSync(stateDir(env), { recursive: true, mode: 0o700 })
  const db = new DatabaseSync(join(stateDir(env), 'conversations.sqlite'))
  db.exec(`PRAGMA busy_timeout=3000;
    CREATE TABLE IF NOT EXISTS projects (board TEXT, thread INTEGER, repo TEXT, base TEXT, PRIMARY KEY(board,thread));
    CREATE TABLE IF NOT EXISTS followups (board TEXT, thread INTEGER, id TEXT UNIQUE, text TEXT, state TEXT DEFAULT 'queued', message INTEGER, stamp INTEGER);
    CREATE INDEX IF NOT EXISTS pending ON followups(board,thread,state);`)
  return db
}

export function conversation(db: DatabaseSync, board: string, thread: number): Conversation {
  const project = db.prepare('SELECT repo,base FROM projects WHERE board=? AND thread=?').get(board, thread) as Binding | undefined
  const items = db
    .prepare("SELECT id,text,state,message IS NULL AS retryable FROM followups WHERE board=? AND thread=? AND state != 'done' ORDER BY rowid")
    .all(board, thread) as FollowUp[]
  return { project: project ?? null, items }
}

function busy(thread: number, env: Env) {
  try {
    const lines = readFileSync(activityFile(activityDir(env), thread, 'claude'), 'utf8')
      .trim()
      .split('\n')
    if (!lines[0] || JSON.parse(lines.at(-1)!).kind === 'done') return false
    const { pid, at } = JSON.parse(lines[0])
    if (pid) process.kill(pid, 0)
    return Date.now() - at < 35 * 60000
  } catch {
    return false
  }
}

// One outstanding delivery per thread. Keep the key across a crash between posting and recording the reply.
export async function drain(team: Board, db: DatabaseSync, env: Env = process.env) {
  const board = await boardOf(team)
  const heads = db
    .prepare("SELECT * FROM followups WHERE rowid IN (SELECT min(rowid) FROM followups WHERE board=? AND state!='done' GROUP BY thread)")
    .all(board)
  for (const row of heads) {
    const thread = Number(row.thread)
    if (row.state === 'error' || busy(thread, env)) continue
    if (row.state === 'sent') {
      const current = await team.readThread({ id: thread }).catch(() => null)
      const answered = current?.replies.some((r) => r.id > Number(row.message) && r.by.profile === 'claude')
      const failed = current?.replies.find((r) => r.id === row.message)?.reactions.warning?.length
      if (answered) db.prepare("UPDATE followups SET state='done',text='' WHERE id=?").run(row.id!)
      else if (failed || Date.now() - Number(row.stamp) > 35 * 60000) db.prepare("UPDATE followups SET state='error' WHERE id=?").run(row.id!)
      continue
    }
    const now = Date.now()
    const claim = db
      .prepare("UPDATE followups SET state='posting',stamp=? WHERE id=? AND text=? AND (state='queued' OR (state='posting' AND stamp<?))")
      .run(now, row.id!, row.text!, now - 30000)
    if (!claim.changes) continue
    try {
      const { principal } = await team.whoami()
      const reply = await team.reply({ to: thread, text: `@[${principal}+claude] ${row.text}`, idempotencyKey: String(row.id) })
      db.prepare("UPDATE followups SET state='sent',message=?,stamp=? WHERE id=?").run(reply.id, now, row.id!)
    } catch {
      db.prepare("UPDATE followups SET state='error' WHERE id=?").run(row.id!)
    }
  }
}

export function startDelivery(team: Board) {
  const db = conversationDB()
  let running = false
  const timer = setInterval(async () => {
    if (running) return
    running = true
    try {
      await drain(team, db)
    } catch (e) {
      console.error('Follow-up delivery failed', e)
    } finally {
      running = false
    }
  }, 800)
  timer.unref()
}

// Supply only committed, bounded context. Claude has no tools in a project conversation.
export async function projectPrompt(binding: Binding, question: string) {
  const git = async (...args: string[]) =>
    (
      await promisify(execFile)(GIT, ['-C', binding.repo, ...SAFE, ...args], {
        encoding: 'utf8',
        env: { ...GIT_ENV, ...LOCAL_ONLY } as NodeJS.ProcessEnv,
        timeout: 10000,
        maxBuffer: 8 * 1024 * 1024,
      })
    ).stdout
  const sha = (await git('rev-parse', '--verify', '--end-of-options', 'refs/heads/' + binding.base + '^{commit}')).trim()
  const paths = (await git('ls-tree', '-r', '--name-only', '-z', sha))
    .split('\0')
    .filter((path) => path && !/(^|\/)\.|\.pem$|\.key$|credential|secret/i.test(path))
  const selected = paths
    .filter((path) => question.includes(path) && /\.(md|tsx?|jsx?|json|py|go|rs|css|html|txt|vue|swift|rb|java)$/i.test(path))
    .slice(0, 4)
  if (!selected.length && paths.includes('README.md')) selected.push('README.md')
  const excerpts = await Promise.all(
    selected.map(async (path) => {
      const content = await git('cat-file', 'blob', sha + ':' + path).catch(() => '')
      return [path, redact(content.slice(0, 12000))]
    }),
  )
  return JSON.stringify({ branch: binding.base, sha, files: paths.slice(0, 600), excerpts, question })
}
