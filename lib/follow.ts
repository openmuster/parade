// Which threads you follow, and what is new in them for you. Pure, so the server and the page work it out the
// same way, and it is tested plainly. The board's log says who wrote where and whom a message mentions;
// parade's own state (lib/reads-store.ts) says what you have read, and which threads you chose to follow or
// leave.
//
// You follow a thread you wrote in (its first message or a reply), or were mentioned in, by the rule the
// read state keeps: only a mention from your own principal counts, so a message from outside names no one
// here. Following one yourself, or leaving it, beats both.

import { isUnread, type Marks, type Post, type ThreadUnread } from './reads.ts'
import { settled } from './text.ts'

/** The lists beside a channel, by their name in the address (`v=threads`). */
export const LISTS = ['threads', 'activity', 'agents'] as const
export type List = (typeof LISTS)[number]
export const LIST_NAMES: Record<List, string> = { threads: 'Threads', activity: 'Activity', agents: 'People and agents' }
export const listOf = (value: unknown): List | null => (LISTS.includes(value as List) ? (value as List) : null)

/** The threads you chose: `true` to follow, `false` to leave one you would otherwise follow. By thread ID. */
export type Follows = Record<string, boolean>

/** A follow the page asks for: the thread, and whether to follow it. */
export type FollowAsk = { thread: number; follow: boolean }

/** The most choices kept: past it the oldest threads' are dropped, and they follow as they would by themselves. */
export const MAX_FOLLOWS = 10_000
/** How many of the board's latest active threads the Threads list looks through. */
export const LATEST = 200
/** How much of a thread's first message a row is sent: the start of it. */
const SNIPPET = 300
/** The most items Activity lists, the newest kept; and the most mentions of you held to make them from. */
export const MAX_ACTIVITY = 100

/** Whether you follow a thread: your own choice when you made one, else whether you wrote in it or were named there. */
export const follows = (chosen: boolean | undefined, involved: boolean): boolean => chosen ?? involved

/** A thread as the board lists it: as much of `ThreadSummary` as the list needs. */
export type Summary = {
  message: { id: number; channel: string; text: string; mentions: string[]; by: { principal: string; profile: string | null } }
  replies: number
  last: { id: number; at: string; text: string; mentions: string[]; by: { principal: string; profile: string | null } } | null
}

/** What following needs to know: your choices, and whether you wrote in a thread or were named there. */
export type Following = { chosen: Follows; involved: (thread: number) => boolean }

/** The threads you follow that have a reply, in the order given. */
export const followedOf = (threads: Summary[], given: Following): (Summary & { last: NonNullable<Summary['last']> })[] =>
  threads.filter((thread): thread is Summary & { last: NonNullable<Summary['last']> } => thread.last !== null && thread.replies > 0 && follows(given.chosen[thread.message.id], given.involved(thread.message.id)))

/** When a thread was last written in: its latest reply, or itself. Message IDs are places in the log. */
export const activeAt = (thread: Pick<Summary, 'message' | 'last'>): number => thread.last?.id ?? thread.message.id

/** The `most` latest active of several channels' threads, the latest first. */
export function latest<T extends Pick<Summary, 'message' | 'last'>>(lists: T[][], most: number = LATEST): T[] {
  return lists.flat().sort((a, b) => activeAt(b) - activeAt(a)).slice(0, most)
}

/** A row in the Threads list. `by`: the writer's whole actor ID. `unread`: replies you haven't seen. */
export type ThreadRow = {
  thread: number
  channel: string
  text: string
  replies: number
  last: { id: number; by: string; at: string }
  unread: number
  mentions: number
  /** Who is in it, by whole ID, each once: who wrote the latest reply, who started it, then who it names. */
  with: string[]
}

const actor = (by: { principal: string; profile: string | null }): string => (by.profile ? `${by.principal}+${by.profile}` : by.principal)
const snippet = (text: string): string => (text.length > SNIPPET ? `${text.slice(0, SNIPPET - 1)}…` : text)

/**
 * The threads you follow that have replies, the latest reply first. `involved`: whether you wrote in a thread
 * or were named there. `unread`: what the read state counts as new in each.
 */
export function followedThreads(threads: Summary[], given: Following & { unread: Record<string, ThreadUnread> }): ThreadRow[] {
  const rows: ThreadRow[] = []
  for (const { message, replies, last } of followedOf(threads, given)) {
    const unread = given.unread[message.id]
    rows.push({ thread: message.id, channel: message.channel, text: snippet(settled(message.text, message.mentions)), replies, last: { id: last.id, by: actor(last.by), at: last.at }, unread: unread?.replies ?? 0, mentions: unread?.mentions ?? 0, with: [...new Set([actor(last.by), actor(message.by), ...message.mentions])] })
  }
  return rows.sort((a, b) => b.last.id - a.last.id)
}

/** A mention of you, as the log said when it was written (its text as it was last edited), and when. */
export type Mentioned = Post & { at: string }

/**
 * One thing in Activity. A mention of you, wherever it was. Or a thread you follow that someone else answered
 * last, by that answer: one item per thread, however many replies, and `replies` says how many you haven't
 * seen. `root`: the start of the thread's first message, for a reply.
 */
export type ActivityItem = {
  kind: 'mention' | 'reply'
  id: number
  thread: number
  channel: string
  by: string
  text: string
  at: string
  unread: boolean
  replies: number
  root: string | null
}

/**
 * Activity: mentions of you, and the latest answer in each thread you follow, the newest first. Unread by the
 * read marks, as everywhere else. A reply that is itself a mention of you is listed once, as the mention.
 */
export function activityOf(mentions: Mentioned[], threads: Summary[], given: Following & { me: string; marks: Marks; unread: Record<string, ThreadUnread> }): { items: ActivityItem[]; unread: number } {
  const items: ActivityItem[] = mentions.map((post) => ({ kind: 'mention', id: post.id, thread: post.thread, channel: post.channel, by: post.by, text: post.text, at: post.at, unread: isUnread(post, given.marks, given.me), replies: 0, root: null }))
  const named = new Set(mentions.map((post) => post.id))
  for (const { message, last } of followedOf(threads, given)) {
    const by = actor(last.by)
    if (by === given.me || named.has(last.id)) continue
    const post: Post = { id: last.id, channel: message.channel, thread: message.id, root: false, by, mentionsMe: false, text: last.text }
    items.push({ kind: 'reply', id: last.id, thread: message.id, channel: message.channel, by, text: snippet(settled(last.text, last.mentions)), at: last.at, unread: isUnread(post, given.marks, given.me), replies: given.unread[message.id]?.replies ?? 0, root: snippet(settled(message.text, message.mentions)) })
  }
  const newest = items.sort((a, b) => b.id - a.id).slice(0, MAX_ACTIVITY)
  return { items: newest, unread: newest.filter((item) => item.unread).length }
}

/** The choices with one more taken in. Leaving a thread is kept as `false`: it beats having written there. */
export function choose(chosen: Follows, ask: FollowAsk): Follows {
  if (chosen[ask.thread] === ask.follow) return chosen
  const next: Follows = { ...chosen, [ask.thread]: ask.follow }
  const ids = Object.keys(next)
  if (ids.length > MAX_FOLLOWS) for (const id of ids.map(Number).sort((a, b) => a - b).slice(0, ids.length - MAX_FOLLOWS)) delete next[id]
  return next
}

const isId = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0

/** A follow the page asked for, held to its shape: exactly `thread` and `follow`, nothing else. Null when it isn't one. */
export function followAsk(body: unknown): FollowAsk | null {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return null
  const given = body as Record<string, unknown>
  if (Object.keys(given).sort().join(',') !== 'follow,thread') return null
  if (!isId(given.thread) || typeof given.follow !== 'boolean') return null
  return { thread: given.thread, follow: given.follow }
}

/** Choices as read from a file: anything that isn't a thread's ID to a yes or no is dropped. */
export function followsOf(value: unknown): Follows {
  const out: Follows = {}
  if (value && typeof value === 'object' && !Array.isArray(value)) for (const [id, follow] of Object.entries(value)) if (/^[1-9]\d*$/.test(id) && Number.isSafeInteger(Number(id)) && typeof follow === 'boolean') out[id] = follow
  return out
}
