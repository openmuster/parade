// Where your read marks are kept: a file in parade's own folder (PARADE_STATE/reads), one per board. Not on
// the board, which parade adds nothing to, and not in the browser, so a laptop and a phone share them.
import { createHash, randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Board } from '@openmuster/muster'
import { stateDir } from './activity.ts'
import { Refusal } from './act.ts'
import { refused } from './guard.ts'
import { choose, followAsk, followsOf, type FollowAsk, type Follows } from './follow.ts'
import { advance, emptyMarks, markAsk, marksOf, NO_READS, postOf, rewind, summarize, isUnread, unreadAsk, type MarkAsk, type Marks, type Post, type Reads, type UnreadAsk, type UnreadAt } from './reads.ts'
import { failed, ok } from './respond.ts'

type Env = Record<string, string | undefined>

/**
 * Which board this is: where it lives (its file, or its address), and its first event, by place and time.
 * A board deleted and made again at the same path (`pnpm seed` does that each time) starts a new log, whose
 * first event was written at another moment, so its marks start afresh rather than pointing into a log
 * they were never about. Null for a board with nothing in it yet: there is nothing to have read.
 */
export async function boardOf(team: Board): Promise<{ where: string; first: string } | null> {
  const { where } = await team.whoami()
  const first = (await team.events({ after: 0, limit: 1 })).events[0]
  return first ? { where, first: `${first.seq}@${first.at}` } : null
}

/** The marks file for a board: one per place, named by a hash of it, so a path never becomes a file name. */
export const readsFile = (env: Env, where: string): string => join(stateDir(env), 'reads', `${createHash('sha256').update(where).digest('hex').slice(0, 24)}.json`)

/** The marks, with the threads you chose to follow or leave (lib/follow.ts) beside them. */
type Kept = Marks & { board: string; rev: number; follow: Follows }

/** The marks kept for this board, or null when there are none, or they were another board's at this place. */
function load(file: string, board: string): Kept | null {
  try {
    const kept = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
    const marks = marksOf(kept)
    if (!marks || kept.board !== board) return null
    return { ...marks, board, rev: typeof kept.rev === 'number' && Number.isSafeInteger(kept.rev) && kept.rev >= 0 ? kept.rev : 0, follow: followsOf(kept.follow) }
  } catch {
    return null
  }
}

/** Writes the whole file to a new name and moves it over the old one: a reader sees the old marks or the new, never half. */
function save(file: string, kept: Kept): void {
  mkdirSync(join(file, '..'), { recursive: true, mode: 0o700 })
  const temp = `${file}.${process.pid}-${randomBytes(4).toString('hex')}.tmp`
  try {
    writeFileSync(temp, `${JSON.stringify({ board: kept.board, rev: kept.rev, since: kept.since, channels: kept.channels, threads: kept.threads, follow: kept.follow })}\n`, { mode: 0o600 })
    renameSync(temp, file)
  } catch (error) {
    rmSync(temp, { force: true })
    throw error
  }
}

/**
 * The marks, made the first time this board is seen: from where the board stands now, so what was there
 * before counts as read. Read and written with no wait between, so two requests can't interleave.
 */
function marksFor(file: string, board: string, head: number): Kept {
  const kept = load(file, board)
  if (kept) return kept
  const fresh: Kept = { ...emptyMarks(head), board, rev: 0, follow: {} }
  save(file, fresh)
  return fresh
}

/**
 * What is unread, kept in memory per board: the board's log read once, then only what was added since.
 * Only what could still be new is held. A look only moves a mark forward, so a message read once stays read,
 * and is let go; your own messages are never held. Asking for one to be unread again reads the log back to it.
 */
type Seen = { cursor: number; posts: Map<number, Post>; reading: Promise<void> }
const seen = new Map<string, Seen>()
const PAGE = 1000

/** The posts in a stretch of the log taken in, and the deleted let go, in the order they happened. */
function take(at: Seen, events: Parameters<typeof postOf>[0][], me: string): void {
  for (const event of events) {
    if (event.type === 'message.deleted') {
      const id = (event.data as { id?: unknown }).id
      if (typeof id === 'number') at.posts.delete(id)
      continue
    }
    const post = postOf(event, me)
    if (post && post.by !== me) at.posts.set(post.id, post)
  }
}

const TYPES = { types: ['message.posted', 'message.deleted'] }

async function catchUp(team: Board, key: string, since: number, me: string): Promise<Seen> {
  let held = seen.get(key)
  if (!held) {
    held = { cursor: since, posts: new Map(), reading: Promise.resolve() }
    seen.set(key, held)
  }
  const at = held
  // One read of the log at a time per board: two would each start from the same cursor. One that failed
  // fails its own request, and the next starts again from where the last good one ended.
  at.reading = at.reading.catch(() => {}).then(async () => {
    for (;;) {
      const page = await team.events({ after: at.cursor, filter: TYPES, limit: PAGE })
      take(at, page.events, me)
      at.cursor = Math.max(at.cursor, page.cursor)
      if (page.events.length < PAGE) break
    }
  })
  await at.reading
  return at
}

/**
 * Reads the log again from just before `from` up to where it was read to, for a mark moved back: what was let
 * go as read is held again. If that read fails, what is held for the board is dropped, and the next look reads
 * it all from `since`, rather than count less than there is.
 */
async function readBack(team: Board, key: string, from: number, me: string): Promise<void> {
  const at = seen.get(key)
  if (!at) return
  at.reading = at.reading.catch(() => {}).then(async () => {
    try {
      for (let after = from - 1; after < at.cursor; ) {
        const page = await team.events({ after, filter: TYPES, limit: PAGE, through: at.cursor })
        take(at, page.events, me)
        if (page.events.length < PAGE || page.cursor <= after) break
        after = page.cursor
      }
    } catch (error) {
      if (seen.get(key) === at) seen.delete(key)
      throw error
    }
  })
  await at.reading
}

const NONE = (): Reads => ({ ...NO_READS, channels: {}, threads: {}, mentions: [] })

/** What parade keeps for this board, and what is unread under it. `key`: the board's place and first event, for anything else held per board. */
export type ReadState = { me: string; key: string; marks: Marks; follow: Follows; reads: Reads }

async function answer(team: Board, env: Env, ask?: MarkAsk | FollowAsk | UnreadAsk): Promise<ReadState | null> {
  const board = await boardOf(team)
  if (!board) {
    if (ask) throw new Refusal('invalid', 'Nothing on this board to have read.')
    return null
  }
  const me = (await team.whoami()).principal
  const head = await team.head()
  // Every look at the board comes before the marks are read, changed and written, with no wait between.
  const at = ask && 'unread' in ask ? await locate(team, ask.unread, head) : null
  if (ask && !('unread' in ask)) await check(team, 'follow' in ask ? { thread: ask.thread, reply: ask.thread } : ask, head)
  const file = readsFile(env, board.where)
  let marks = marksFor(file, board.first, head)
  if (at && at.id <= marks.since) throw new Refusal('invalid', 'That message is from before parade kept marks for this board, so it can\'t be new again.')
  let moved = false
  if (ask) {
    const next: Kept = 'follow' in ask ? { ...marks, follow: choose(marks.follow, ask) } : { ...(at ? rewind(marks, at) : advance(marks, ask as MarkAsk)), board: marks.board, rev: marks.rev, follow: marks.follow }
    if (next.follow !== marks.follow || next.channels !== marks.channels || next.threads !== marks.threads) {
      marks = { ...next, board: board.first, rev: marks.rev + 1 }
      save(file, marks)
      moved = !!at
    }
  }
  const key = `${board.where}\n${board.first}`
  if (moved) await readBack(team, key, at!.id, me)
  const held = await catchUp(team, key, marks.since, me)
  for (const [id, post] of held.posts) if (!isUnread(post, marks, me)) held.posts.delete(id)
  const { since, channels, threads } = marks
  return { me, key, marks: { since, channels, threads }, follow: marks.follow, reads: { rev: marks.rev, cursor: held.cursor, ...summarize(held.posts.values(), marks, me) } }
}

/** A mark is only of what the board has: a channel it lists, a thread that is one, nothing past where it stands. */
async function check(team: Board, ask: MarkAsk, head: number): Promise<void> {
  if ('channel' in ask) {
    if (ask.root > head) throw new Refusal('invalid', 'That message isn\'t on the board yet.')
    const { channels } = await team.channels()
    if (!channels.some((entry) => entry.path === ask.channel)) throw new Refusal('invalid', `No channel ${ask.channel}.`)
    return
  }
  if (ask.reply > head) throw new Refusal('invalid', 'That message isn\'t on the board yet.')
  const thread = await team.readThread({ id: ask.thread, after: head }).catch(() => null)
  if (!thread || thread.message.id !== ask.thread || thread.message.re !== null) throw new Refusal('invalid', `No thread ${ask.thread}.`)
}

/** Where a message is on the board, for "unread from" it: one that is there, not deleted, and not past where the board stands. */
async function locate(team: Board, id: number, head: number): Promise<UnreadAt> {
  if (id > head) throw new Refusal('invalid', 'That message isn\'t on the board yet.')
  // A reply reads as its thread, without it once it is deleted.
  const read = await team.readThread({ id }).catch(() => null)
  const found = read ? [read.message, ...read.replies].find((message) => message.id === id) : undefined
  if (!found || found.deleted) throw new Refusal('invalid', `No message ${id}.`)
  return { id, channel: found.channel, thread: found.thread, root: found.re === null }
}

/** What is unread on the board, for the person. */
export const reads = async (team: Board, env: Env = process.env): Promise<Reads> => (await answer(team, env))?.reads ?? NONE()

/** Takes a mark in, a message to be new again, or a thread followed or left, and answers with what is unread after it. */
export const markRead = async (team: Board, ask: MarkAsk | FollowAsk | UnreadAsk, env: Env = process.env): Promise<Reads> => (await answer(team, env, ask))?.reads ?? NONE()

/** The marks, the threads you chose, and what is unread: for what else parade works out from them. Null for an empty board. */
export const readState = (team: Board, env: Env = process.env): Promise<ReadState | null> => answer(team, env)

/**
 * `/api/reads`: GET reads, POST marks, "unread from" a message, and follows. A mark is a write, and taken as one: from this page, with the key
 * when one is asked for. The body is held to the shape of a mark and nothing else.
 */
export async function handle(team: Board, request: Request, env: Env = process.env): Promise<Response> {
  const write = request.method === 'POST'
  const no = refused(request, { write }, env)
  if (no) return no
  try {
    if (!write) return ok(await reads(team, env))
    if (!(request.headers.get('content-type') ?? '').startsWith('application/json')) return Response.json({ error: { reason: 'invalid', message: 'A write is JSON.' } }, { status: 415 })
    const text = await request.text()
    if (text.length > 1024) throw new Refusal('invalid', 'A mark is a few words long.')
    let body: unknown
    try {
      body = JSON.parse(text)
    } catch {
      body = undefined
    }
    const ask = markAsk(body) ?? unreadAsk(body) ?? followAsk(body)
    if (!ask) throw new Refusal('invalid', 'A mark is { channel, root } or { thread, reply }; unread from a message is { unread }; a follow is { thread, follow }.')
    return ok(await markRead(team, ask, env))
  } catch (error) {
    return failed(error)
  }
}
