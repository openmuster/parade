// The palette's search and jump, in parts the page and the server share. Nothing here reads parade.config.ts
// or opens the board: the page imports this file, so the board's side takes the board and the roster as
// arguments, the way lib/snapshot.ts does.
//
// What a search can honour is what muster's `search` takes, a text and one channel, and what parade can check
// on each message it answers with:
//
// - words: muster's own full-text match. Whole words, every one of them, newest first. No prefixes, no phrases:
//   "depl" finds nothing, and quotes only group words.
// - `in:dev`: on the board, and `in:dev/` takes the channels under it too. Two or more are checked here instead.
// - `from:ada`, `from:claude`, `from:ada/claude`, `from:me`: checked here, by the writer's whole actor ID.
// - `has:file`: checked here, a message with an attachment.
// - `is:thread`: checked here, a reply in a thread.
//
// Anything else that looks like an operator (`has:link`, `is:task`, `before:`, `after:`, `on:`) is set aside
// and named back, rather than read as words that would then match nothing. What is checked here only sees the
// newest SEARCH_DEPTH messages the words match.
import type { Board, Message } from '@openmuster/muster'
import { channelPath } from './channel.ts'
import type { Member } from './roster.ts'

export type Query = {
  /** The words, for muster's full-text match. */
  words: string[]
  from: string[]
  in: string[]
  has: 'file'[]
  is: 'thread'[]
  /** Operators that can't be honoured, as typed: said back to the reader. */
  ignored: string[]
}

const OPERATOR = /^(from|in|has|is|before|after|on):(.*)$/i

/** A search as typed: its words, and the operators among them. `#` and `@` in front of a value are how people write one. */
export function parseSearch(input: string): Query {
  const query: Query = { words: [], from: [], in: [], has: [], is: [], ignored: [] }
  for (const part of input.match(/"[^"]*"?|\S+/g) ?? []) {
    const match = OPERATOR.exec(part)
    if (!match) {
      query.words.push(...part.replaceAll('"', ' ').split(/\s+/).filter(Boolean))
      continue
    }
    const name = match[1]!.toLowerCase()
    const value = match[2]!.replace(/^[#@]/, '').toLowerCase()
    if (name === 'from' && value) query.from.push(value)
    else if (name === 'in' && value && channelPath(value.replace(/\/$/, ''))) query.in.push(value)
    else if (name === 'has' && value === 'file') query.has.push('file')
    else if (name === 'is' && value === 'thread') query.is.push('thread')
    else query.ignored.push(part)
  }
  return query
}

/** Whether a search uses operators: the palette then searches messages only, and doesn't offer jumps. */
export const narrowed = (query: Query): boolean => query.from.length + query.in.length + query.has.length + query.is.length + query.ignored.length > 0

const actor = (by: { principal: string; profile: string | null }): string => (by.profile ? `${by.principal}+${by.profile}` : by.principal)
const tail = (principal: string): string => principal.slice(principal.lastIndexOf(':') + 1).toLowerCase()

/**
 * Whether a message was written by who `from:` names: `me` (the board's person, `members[0]`), a member by
 * name or profile, or `ada/claude` for a profile of a principal. A person never matches their own agents.
 */
export function wroteIt(by: Message['by'], who: string, members: Member[]): boolean {
  const id = actor(by)
  if (who === 'me') return id === members[0]?.id
  const member = members.find((one) => one.name.toLowerCase() === who || one.profile === who)
  if (member) return id === member.id
  const [person, profile] = who.split('/') as [string, string | undefined]
  if (profile !== undefined) return by.profile === profile && tail(by.principal) === person
  return by.profile === who || (by.profile === null && tail(by.principal) === who)
}

const inChannel = (channel: string, value: string): boolean => (value.endsWith('/') ? channel === value.slice(0, -1) || channel.startsWith(value) : channel === value)

/** Whether a message answers a search's operators. Its words are muster's to match. */
export function matches(message: Message, query: Query, members: Member[]): boolean {
  if (message.deleted) return false
  if (query.from.length && !query.from.some((who) => wroteIt(message.by, who, members))) return false
  if (query.in.length && !query.in.some((value) => inChannel(message.channel, value))) return false
  if (query.has.includes('file') && message.attachments.length === 0) return false
  if (query.is.includes('thread') && message.re === null) return false
  return true
}

/** The most results the palette shows. */
export const SEARCH_RESULTS = 20
/** How many of the words' newest matches muster is asked for when parade checks operators itself: muster's own largest read. */
export const SEARCH_DEPTH = 500

export type Found = { messages: Message[]; ignored: string[] }

/**
 * A search, on the board. Only the words go to muster, with the channel when `in:` names one; the rest is
 * checked here, on the newest SEARCH_DEPTH matches. A search with no words asks nothing: muster matches words.
 */
export async function searchBoard(team: Pick<Board, 'search'>, query: Query, members: Member[]): Promise<Found> {
  if (query.words.length === 0) return { messages: [], ignored: query.ignored }
  const one = query.in.length === 1 ? query.in[0] : undefined
  const checked = query.from.length > 0 || query.in.length > 1 || query.has.length > 0 || query.is.length > 0
  const { messages } = await team.search({ text: query.words.join(' '), ...(one ? { channel: one } : {}), limit: checked ? SEARCH_DEPTH : SEARCH_RESULTS })
  return { messages: messages.filter((message) => matches(message, query, members)).slice(0, SEARCH_RESULTS), ignored: query.ignored }
}

/** How far back the log is read for where someone last wrote, and how much of it at a time. */
const LOOK_BACK = 50_000
const WINDOW = 2_000

/**
 * The last message an actor wrote, read back through the log a window at a time, for jumping to a person or an
 * agent. muster's `by` filter takes a principal's agents with it, so each message is checked by its whole actor ID.
 */
export async function lastWrote(team: Pick<Board, 'events' | 'head'>, id: string): Promise<Message | null> {
  let through = await team.head()
  const floor = Math.max(0, through - LOOK_BACK)
  while (through > floor) {
    const after = Math.max(floor, through - WINDOW)
    let found: Message | null = null
    let from = after
    for (;;) {
      const read = await team.events({ after: from, through, filter: { by: id, types: ['message.posted'] }, limit: 1000 })
      for (const event of read.events) if (event.message && !event.message.deleted && actor(event.message.by) === id) found = event.message
      if (read.events.length < 1000) break
      from = read.cursor
    }
    if (found) return found
    through = after
  }
  return null
}

/**
 * How well a name answers what was typed, higher is better, or null for no match. A whole match beats a
 * prefix, a prefix beats a word inside the name, which beats any other place in it, which beats the letters
 * in order. Within each, the shorter name first. The bands are 200 apart, so a bonus under that (being recent)
 * reorders within a band and never across.
 */
export function fit(name: string, typed: string): number | null {
  const have = name.toLowerCase()
  const want = typed.trim().toLowerCase()
  if (!want) return 0
  const short = Math.min(have.length, 99)
  if (have === want) return 1000
  if (have.startsWith(want)) return 800 - short
  const at = have.indexOf(want)
  if (at > 0) return (/[^a-z0-9]/.test(have[at - 1]!) ? 600 : 400) - short
  let next = 0
  for (const char of have) if (char === want[next]) next++
  return next === want.length ? 200 - short : null
}

/** What the palette offers to jump to, best first: channels, people and the lists beside the channels, by `fit`, the recently opened channels a little ahead. */
export type Jump = { kind: 'channel'; path: string } | { kind: 'member'; member: Member } | { kind: 'view'; list: string; name: string }

export function jumps(typed: string, channels: string[], members: Member[], recent: string[], here: string | null, options: { views?: { list: string; name: string }[]; most?: number } = {}): Jump[] {
  const most = options.most ?? 8
  const want = typed.trim()
  const boost = (path: string): number => {
    const at = recent.indexOf(path)
    return at === -1 ? 0 : 100 - at * 10
  }
  if (!want) {
    // Nothing typed: the channels opened lately, then the rest in the rail's order. Never the one you are in.
    const known = recent.filter((path) => path !== here && channels.includes(path))
    return [...known, ...channels.filter((path) => path !== here && !known.includes(path))].slice(0, most).map((path) => ({ kind: 'channel', path }))
  }
  const scored: { score: number; jump: Jump }[] = []
  for (const path of channels) {
    const score = fit(path, want.replace(/^#/, ''))
    if (score !== null) scored.push({ score: score + boost(path), jump: { kind: 'channel', path } })
  }
  for (const member of members) {
    const score = Math.max(fit(member.name, want.replace(/^@/, '')) ?? -1, member.profile ? (fit(member.profile, want.replace(/^@/, '')) ?? -1) : -1)
    if (score >= 0) scored.push({ score, jump: { kind: 'member', member } })
  }
  for (const view of options.views ?? []) {
    const score = fit(view.name, want)
    if (score !== null) scored.push({ score, jump: { kind: 'view', ...view } })
  }
  return scored.sort((a, b) => b.score - a.score).slice(0, most).map((entry) => entry.jump)
}

/** The part of `localStorage` recents need: a stand-in in tests. */
export type RecentStore = Pick<Storage, 'getItem' | 'setItem'>

/** The most channels remembered as recently opened. */
export const MAX_RECENT = 8

/** Where recents are kept: by the board's person, as drafts are, so two boards on one address keep theirs apart. */
export const recentKey = (me: string): string => `parade:recent:${me}`

/** The channels opened lately, the latest first. Anything unreadable is nothing. */
export function readRecent(store: RecentStore | null, key: string): string[] {
  try {
    const value: unknown = JSON.parse(store?.getItem(key) ?? '[]')
    return Array.isArray(value) ? value.filter((path): path is string => typeof path === 'string').slice(0, MAX_RECENT) : []
  } catch {
    return []
  }
}

/** Puts a channel first among the recent ones, and keeps the list. A store that refuses keeps nothing, and the page goes on. */
export function keepRecent(store: RecentStore | null, key: string, path: string): string[] {
  const list = [path, ...readRecent(store, key).filter((one) => one !== path)].slice(0, MAX_RECENT)
  try {
    store?.setItem(key, JSON.stringify(list))
  } catch {
    // Nowhere to keep it: recents start afresh next time.
  }
  return list
}

/**
 * The newest question wins. Each ask gets a number; an answer is taken only if no later ask has been made since,
 * so a slow answer to an old query never replaces a quick one to the new.
 */
export function latestOnly() {
  let asked = 0
  return {
    ask: (): number => ++asked,
    isLatest: (ask: number): boolean => ask === asked,
  }
}

/** A line of a message's plain text around the first word searched for, cut to about `size` characters. */
export function snippet(text: string, words: string[], size = 140): string {
  const line = text.replace(/\s+/g, ' ').trim()
  if (line.length <= size) return line
  const lower = line.toLowerCase()
  const at = Math.min(...words.map((word) => lower.indexOf(word.toLowerCase())).filter((index) => index >= 0), Number.MAX_SAFE_INTEGER)
  const start = at === Number.MAX_SAFE_INTEGER ? 0 : Math.max(0, Math.min(at - Math.floor(size / 3), line.length - size))
  const cut = line.slice(start, start + size)
  return `${start > 0 ? '…' : ''}${cut}${start + size < line.length ? '…' : ''}`
}
