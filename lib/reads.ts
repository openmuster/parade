// What you have read, and what is new to you since. Pure, so the server and the page work it out the same
// way, and it is tested plainly. A message's ID is its place in the board's log, so a mark is one number:
// everything at or below it has been seen.
//
// - A channel's mark is the newest thread you were shown in its list: a thread at or below it is not new.
// - A thread's mark is the newest message you were shown in it: a reply at or below it is not new. Seeing a
//   thread in the list says nothing about its replies; only opening it does.
// - `since` is where this board stood when parade first kept marks for it: nothing before it is new, so a
//   board you have used for months doesn't open with all of it unread.
//
// Your own messages are never new to you. An agent's are, like anyone else's: it answering you is the news.
// A mention is what muster settled when the message was written, and only from your own principal (you, or
// one of your agents): a message from outside (another principal, or a comment synced from Linear) names
// no one here, whatever its text says.

import { settled } from './text.ts'

export type Marks = { since: number; channels: Record<string, number>; threads: Record<string, number> }

/** A message, as much of it as unread needs. `by` is the writer's whole actor ID. */
export type Post = { id: number; channel: string; thread: number; root: boolean; by: string; mentionsMe: boolean; text: string }

export type ChannelUnread = { threads: number; replies: number; mentions: number }
/** A thread with something new in it. `after`: its mark, so the page knows where "new" starts. */
export type ThreadUnread = { root: boolean; replies: number; mentions: number; after: number }
export type Mention = { id: number; thread: number; channel: string; by: string; text: string }

/** What the page is told. `rev` counts the marks file's writes, so an answer from before a mark never undoes it. */
export type Reads = { rev: number; cursor: number; channels: Record<string, ChannelUnread>; threads: Record<string, ThreadUnread>; mentions: Mention[] }

/** A mark the page asks for: the newest thread it showed in a channel's list, or the newest message it showed in a thread. */
export type MarkAsk = { channel: string; root: number } | { thread: number; reply: number }

export const NO_READS: Reads = { rev: 0, cursor: 0, channels: {}, threads: {}, mentions: [] }

/** The most thread marks kept: past it the oldest threads' are dropped, and their replies since `since` count again. */
export const MAX_THREADS = 10_000
/** The most unread mentions sent to the page, the latest kept. */
export const MAX_MENTIONS = 20
/** How much of a mention's text is sent: enough for a notification. */
const MENTION_TEXT = 400

export const emptyMarks = (since: number): Marks => ({ since, channels: {}, threads: {} })

const actor = (by: { principal: string; profile: string | null }): string => (by.profile ? `${by.principal}+${by.profile}` : by.principal)

type Posted = { seq: number; type: string; by: { principal: string; profile: string | null }; channel: string | null; thread: number | null; data: Record<string, unknown>; message?: { deleted: boolean } }

/**
 * A `message.posted` event as a post, for `me` (the person: a principal, no profile). Its mentions are the
 * ones muster recorded when it was written, and count only when it came from `me`'s own principal.
 */
export function postOf(event: Posted, me: string): Post | null {
  if (event.type !== 'message.posted' || event.channel === null || event.thread === null || event.message?.deleted) return null
  const by = actor(event.by)
  const mentions = Array.isArray(event.data.mentions) ? event.data.mentions : []
  const text = settled(typeof event.data.text === 'string' ? event.data.text : '', mentions.filter((entry): entry is string => typeof entry === 'string'))
  return {
    id: event.seq,
    channel: event.channel,
    thread: event.thread,
    root: event.data.re === null || event.data.re === undefined,
    by,
    mentionsMe: by !== me && event.by.principal === me && mentions.includes(me),
    text: text.length > MENTION_TEXT ? `${text.slice(0, MENTION_TEXT - 1)}…` : text,
  }
}

/** Where "new" starts in a thread: its own mark, or `since` for one never opened. */
export const threadMark = (marks: Marks, thread: number): number => Math.max(marks.since, marks.threads[thread] ?? 0)

/** Whether a post is new to `me`: not theirs, past its thread's mark, and a thread's first message past its channel's too. */
export function isUnread(post: Post, marks: Marks, me: string): boolean {
  if (post.by === me || post.id <= threadMark(marks, post.thread)) return false
  return !post.root || post.id > Math.max(marks.since, marks.channels[post.channel] ?? 0)
}

/** What is new, by channel and by thread, and the mentions among it, the latest last. */
export function summarize(posts: Iterable<Post>, marks: Marks, me: string): Pick<Reads, 'channels' | 'threads' | 'mentions'> {
  const channels: Record<string, ChannelUnread> = {}
  const threads: Record<string, ThreadUnread> = {}
  const mentions: Mention[] = []
  for (const post of [...posts].sort((a, b) => a.id - b.id)) {
    if (!isUnread(post, marks, me)) continue
    const channel = (channels[post.channel] ??= { threads: 0, replies: 0, mentions: 0 })
    const thread = (threads[post.thread] ??= { root: false, replies: 0, mentions: 0, after: threadMark(marks, post.thread) })
    if (post.root) {
      channel.threads++
      thread.root = true
    } else {
      channel.replies++
      thread.replies++
    }
    if (post.mentionsMe) {
      channel.mentions++
      thread.mentions++
      mentions.push({ id: post.id, thread: post.thread, channel: post.channel, by: post.by, text: post.text })
    }
  }
  return { channels, threads, mentions: mentions.slice(-MAX_MENTIONS) }
}

/** The marks with one more taken in. A look only moves a mark forward, so two tabs, or a late answer, can't undo one; only asking for "unread" moves one back (`rewind`). */
export function advance(marks: Marks, ask: MarkAsk): Marks {
  if ('channel' in ask) {
    if ((marks.channels[ask.channel] ?? 0) >= ask.root) return marks
    return { ...marks, channels: { ...marks.channels, [ask.channel]: ask.root } }
  }
  if ((marks.threads[ask.thread] ?? 0) >= ask.reply) return marks
  const threads: Record<string, number> = { ...marks.threads, [ask.thread]: ask.reply }
  const ids = Object.keys(threads)
  if (ids.length > MAX_THREADS) for (const id of ids.map(Number).sort((a, b) => a - b).slice(0, ids.length - MAX_THREADS)) delete threads[id]
  return { ...marks, threads }
}

/** A message to make new again, as the board has it: its place, and whether it is its thread's first. */
export type UnreadAt = { id: number; channel: string; thread: number; root: boolean }

/** "Unread from here", as the page asks it: a message's ID, and the board says where it is. */
export type UnreadAsk = { unread: number }

/**
 * The marks moved back to just before a message, so it and what came after it are new again: a reply's
 * thread mark; for a thread's first message, its channel's mark and the thread's own (a thread you opened is
 * read up to its mark, whatever its channel's says). Only ever back: a mark already before it stays where it
 * is. Nothing goes below `since`, where parade started keeping marks: the store refuses a message there.
 */
export function rewind(marks: Marks, at: UnreadAt): Marks {
  const before = at.id - 1
  const threads = threadMark(marks, at.thread) > before ? { ...marks.threads, [at.thread]: before } : marks.threads
  const channels = at.root && Math.max(marks.since, marks.channels[at.channel] ?? 0) > before ? { ...marks.channels, [at.channel]: before } : marks.channels
  return threads === marks.threads && channels === marks.channels ? marks : { ...marks, channels, threads }
}

const isId = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0
/** A channel's path as muster writes one: lowercase segments joined by `/`, each starting with a letter or digit. */
const CHANNEL = /^[a-z0-9][a-z0-9_.-]*(?:\/[a-z0-9][a-z0-9_.-]*)*$/

/** A mark the page asked for, held to its shape: exactly one of the two, no other field, IDs as whole numbers. Null when it isn't one. */
export function markAsk(body: unknown): MarkAsk | null {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return null
  const given = body as Record<string, unknown>
  const keys = Object.keys(given).sort().join(',')
  if (keys === 'channel,root') {
    if (typeof given.channel !== 'string' || given.channel.length > 256 || !CHANNEL.test(given.channel) || !isId(given.root)) return null
    return { channel: given.channel, root: given.root }
  }
  if (keys === 'reply,thread') {
    if (!isId(given.thread) || !isId(given.reply) || given.reply < given.thread) return null
    return { thread: given.thread, reply: given.reply }
  }
  return null
}

/** "Unread from" a message, held to its shape: `{ unread: <id> }` and nothing else. Null when it isn't one. */
export function unreadAsk(body: unknown): UnreadAsk | null {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return null
  const given = body as Record<string, unknown>
  return Object.keys(given).join(',') === 'unread' && isId(given.unread) ? { unread: given.unread } : null
}

/** Marks as read from a file: anything that isn't the shape is dropped, rather than trusted. */
export function marksOf(value: unknown): Marks | null {
  const given = (value ?? {}) as Record<string, unknown>
  if (!isId(given.since) && given.since !== 0) return null
  const pick = (map: unknown, key: (name: string) => boolean): Record<string, number> => {
    const out: Record<string, number> = {}
    if (map && typeof map === 'object' && !Array.isArray(map)) for (const [name, id] of Object.entries(map)) if (key(name) && isId(id)) out[name] = id
    return out
  }
  return { since: given.since as number, channels: pick(given.channels, (name) => CHANNEL.test(name)), threads: pick(given.threads, (name) => /^[1-9]\d*$/.test(name)) }
}

/** Whether an answer is newer than the one the page holds: by the marks' revision, then by the board's place. */
export const newer = (next: Pick<Reads, 'rev' | 'cursor'>, held: Pick<Reads, 'rev' | 'cursor'> | null): boolean => !held || next.rev > held.rev || (next.rev === held.rev && next.cursor >= held.cursor)

type Shown = { id: number; by: { principal: string; profile: string | null }; deleted?: boolean }

/** Where the "New" line goes in an open thread: before the first reply past `after` that isn't `me`'s. */
export const firstUnread = (replies: Shown[], after: number | null, me: string): number | null =>
  after === null ? null : (replies.find((reply) => reply.id > after && !reply.deleted && actor(reply.by) !== me)?.id ?? null)

/**
 * The mark to take for what is on screen, or null when there is nothing new there. An open thread: its
 * newest message. A channel's list of threads (not its board): the newest thread in it. Only the messages
 * shown are marked, never "now": what landed after the page drew is still new.
 */
export function toMark(on: { channel: string | null; board: boolean; threads: { message: { id: number } }[]; open: { message: { id: number }; replies: { id: number }[] } | null }, reads: Reads): MarkAsk | null {
  if (on.open) {
    const thread = on.open.message.id
    if (!reads.threads[thread]) return null
    return { thread, reply: Math.max(thread, ...on.open.replies.map((reply) => reply.id)) }
  }
  if (on.board || !on.channel || !reads.channels[on.channel]?.threads || on.threads.length === 0) return null
  return { channel: on.channel, root: Math.max(...on.threads.map((thread) => thread.message.id)) }
}

/** Whether a channel has anything new in it: a thread or a reply, a mention or not. */
export const hasNews = (reads: Reads | null, channel: string): boolean => {
  const news = reads?.channels[channel]
  return !!news && news.threads + news.replies > 0
}

/**
 * The marks that take a whole channel as read (Escape, in the page): its list, and each of `threads` (the ones on
 * screen) with news in it. Each as far as the board stood when `reads` was worked out, so exactly what was counted
 * is marked, and whatever landed since is still new. A thread with new replies has moved to the top of its channel,
 * so the threads on screen are the ones that can have any.
 */
export function channelMarks(reads: Reads, channel: string, threads: number[]): MarkAsk[] {
  if (!hasNews(reads, channel) || reads.cursor < 1) return []
  const asks: MarkAsk[] = reads.channels[channel]!.threads > 0 ? [{ channel, root: reads.cursor }] : []
  for (const thread of threads) if (reads.threads[thread] && thread <= reads.cursor) asks.push({ thread, reply: reads.cursor })
  return asks
}

/** The whole of what is new, for the tab's title. */
export function totals(reads: Reads): { unread: number; mentions: number } {
  let unread = 0
  let mentions = 0
  for (const channel of Object.values(reads.channels)) {
    unread += channel.threads + channel.replies
    mentions += channel.mentions
  }
  return { unread, mentions }
}

const PREFIX = /^(?:\(\d+\) |\* )/

/** A title with what is new before it: `(2) ` for two mentions of you, `* ` when there is only news. */
export function titled(title: string, counts: { unread: number; mentions: number }): string {
  const bare = title.replace(PREFIX, '')
  return counts.mentions > 0 ? `(${counts.mentions}) ${bare}` : counts.unread > 0 ? `* ${bare}` : bare
}

/**
 * Which mentions to raise a notification for, and the newest one now accounted for. Only while the tab is
 * hidden, and each once: a mention seen while you were looking, or already raised, never is.
 */
export function notifying(mentions: Mention[], raised: number, hidden: boolean): { show: Mention[]; raised: number } {
  const newest = Math.max(raised, ...mentions.map((mention) => mention.id))
  return { show: hidden ? mentions.filter((mention) => mention.id > raised) : [], raised: newest }
}
