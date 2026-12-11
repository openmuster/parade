// What the Threads list and Activity are worked out from: the board's latest active threads, which of them you
// wrote in or were named in, and the latest mentions of you (read from the board's log, as the read state reads
// it), and parade's own marks and choices.
//
// muster's own `for` filter on events (mentions of you, and replies in threads you wrote in) is not used: it
// counts a mention from any principal, where the read state counts only your own; it knows nothing of the
// threads you chose to follow or leave; and it says nothing of a thread whose last word is yours.
import type { Board } from '@openmuster/muster'
import { Refusal } from './act.ts'
import type { Heard } from './agents.ts'
import { activityOf, followedThreads, follows, LATEST, latest, MAX_ACTIVITY, type ActivityItem, type Mentioned, type Summary, type ThreadRow } from './follow.ts'
import { refused } from './guard.ts'
import { readState } from './reads-store.ts'
import { questions, type Question } from './questions.ts'
import { postOf } from './reads.ts'
import { failed, ok } from './respond.ts'

type Env = Record<string, string | undefined>

/**
 * Where you are in each thread, kept in memory per board: the IDs of your own messages there and of the ones
 * that name you, so a deleted one takes its reason with it; and the latest mentions of you, their text kept as
 * edited; and where each actor last wrote, its latest few, so a deleted one gives way to the one before. The log
 * is read once from its start (a thread you wrote in a year ago is still yours), then only what was added since.
 * It holds your own part of the board, and a few messages per actor, not all of it.
 */
export type Involved = {
  cursor: number
  threads: Map<number, Set<number>>
  thread: Map<number, number>
  mentions: Map<number, Mentioned>
  heard: Map<string, Heard[]>
  heardBy: Map<number, string>
  reading: Promise<void>
}

/** How many of an actor's latest messages are held, for where they were last heard. */
const HEARD = 3

/** As much of an edited mention's text as the read state keeps of one. */
const MENTION_TEXT = 400
const held = new Map<string, Involved>()

export async function involvement(team: Board, key: string, me: string): Promise<Involved> {
  let at = held.get(key)
  if (!at) {
    at = { cursor: 0, threads: new Map(), thread: new Map(), mentions: new Map(), heard: new Map(), heardBy: new Map(), reading: Promise.resolve() }
    held.set(key, at)
  }
  const index = at
  // One read of the log at a time per board; one that failed fails its own request, and the next reads on.
  index.reading = index.reading.catch(() => {}).then(async () => {
    for (;;) {
      const page = await team.events({ after: index.cursor, filter: { types: ['message.posted', 'message.edited', 'message.deleted'] }, limit: 1000 })
      for (const event of page.events) {
        if (event.type === 'message.edited') {
          const { id, text } = event.data as { id?: unknown; text?: unknown }
          const mention = typeof id === 'number' ? index.mentions.get(id) : undefined
          if (mention && typeof text === 'string') mention.text = text.length > MENTION_TEXT ? `${text.slice(0, MENTION_TEXT - 1)}…` : text
          continue
        }
        if (event.type === 'message.deleted') {
          const id = (event.data as { id?: unknown }).id
          if (typeof id === 'number') {
            index.mentions.delete(id)
            const by = index.heardBy.get(id)
            if (by !== undefined) {
              index.heardBy.delete(id)
              index.heard.set(by, (index.heard.get(by) ?? []).filter((heard) => heard.id !== id))
            }
          }
          const thread = typeof id === 'number' ? index.thread.get(id) : undefined
          if (thread === undefined) continue
          index.thread.delete(id as number)
          const ids = index.threads.get(thread)
          ids?.delete(id as number)
          if (ids?.size === 0) index.threads.delete(thread)
          continue
        }
        const post = postOf(event, me)
        if (!post) continue
        const heard = [...(index.heard.get(post.by) ?? []), { id: post.id, channel: post.channel, thread: post.thread, at: event.at }]
        for (const gone of heard.splice(0, heard.length - HEARD)) index.heardBy.delete(gone.id)
        index.heard.set(post.by, heard)
        index.heardBy.set(post.id, post.by)
        if (post.by !== me && !post.mentionsMe) continue
        const ids = index.threads.get(post.thread) ?? new Set()
        ids.add(post.id)
        index.threads.set(post.thread, ids)
        index.thread.set(post.id, post.thread)
        if (post.mentionsMe) {
          index.mentions.set(post.id, { ...post, at: event.at })
          // The log is read in order, so the first held is the oldest.
          if (index.mentions.size > MAX_ACTIVITY) index.mentions.delete(index.mentions.keys().next().value!)
        }
      }
      index.cursor = Math.max(index.cursor, page.cursor)
      if (page.events.length < 1000) break
    }
  })
  await index.reading
  return index
}

/**
 * The board's `most` latest active threads, across its channels. A channel's own activity is its latest
 * thread's, so once `most` are in hand, a channel quieter than the last of them has none to add.
 */
export async function latestThreads(team: Board, most: number = LATEST): Promise<Summary[]> {
  const { channels } = await team.channels()
  let found: Summary[] = []
  for (const channel of [...channels].sort((a, b) => (b.activity ?? 0) - (a.activity ?? 0))) {
    if (channel.activity === null) continue
    if (found.length >= most && channel.activity < activeOf(found.at(-1)!)) break
    const { threads } = await team.readChannel({ channel: channel.path, limit: most })
    found = latest([found, threads], most)
  }
  return found
}
const activeOf = (thread: Summary): number => thread.last?.id ?? thread.message.id

/** The threads you follow that have replies, the latest reply first, from the board's latest active. */
export async function followedList(team: Board, env: Env = process.env): Promise<{ cursor: number; threads: ThreadRow[] }> {
  const state = await readState(team, env)
  if (!state) return { cursor: 0, threads: [] }
  const index = await involvement(team, state.key, state.me)
  const threads = followedThreads(await latestThreads(team), { chosen: state.follow, involved: (thread) => index.threads.has(thread), unread: state.reads.threads })
  return { cursor: state.reads.cursor, threads }
}

/** Whether you follow one thread, and whether that is your own choice. */
export async function following(team: Board, thread: number, env: Env = process.env): Promise<{ thread: number; following: boolean; chosen: boolean }> {
  const state = await readState(team, env)
  if (!state) return { thread, following: false, chosen: false }
  const index = await involvement(team, state.key, state.me)
  const chosen = state.follow[thread]
  return { thread, following: follows(chosen, index.threads.has(thread)), chosen: chosen !== undefined }
}

/**
 * Activity: the questions agents are waiting on you to answer, anywhere on the board, then mentions of you and
 * the latest answer in each thread you follow, the newest first, and how many of those are unread. A question
 * stays until it is answered, read or not.
 */
export async function activity(team: Board, env: Env = process.env): Promise<{ cursor: number; items: ActivityItem[]; unread: number; questions: Question[] }> {
  // The questions are the board's, not your marks': they are listed even when the read state can't be read.
  const state = await readState(team, env)
  if (!state) return { cursor: 0, items: [], unread: 0, questions: await questions(team, env) }
  const index = await involvement(team, state.key, state.me)
  const given = { chosen: state.follow, involved: (thread: number) => index.threads.has(thread), me: state.me, marks: state.marks, unread: state.reads.threads }
  return { cursor: state.reads.cursor, ...activityOf([...index.mentions.values()], await latestThreads(team), given), questions: await questions(team, env) }
}

/** `/api/for-me`: Activity, read like the rest of the board. */
export async function handleActivity(team: Board, request: Request, env: Env = process.env): Promise<Response> {
  const no = refused(request, {}, env)
  if (no) return no
  try {
    return ok(await activity(team, env))
  } catch (error) {
    return failed(error)
  }
}

/** `/api/threads`: the threads you follow, or with `?t=`, whether you follow that one. Read like the rest of the board. */
export async function handle(team: Board, request: Request, env: Env = process.env): Promise<Response> {
  const no = refused(request, {}, env)
  if (no) return no
  try {
    const t = new URL(request.url).searchParams.get('t')
    if (t === null) return ok(await followedList(team, env))
    const thread = Number(t)
    if (!Number.isSafeInteger(thread) || thread < 1) throw new Refusal('invalid', 'Which thread?')
    return ok(await following(team, thread, env))
  } catch (error) {
    return failed(error)
  }
}
