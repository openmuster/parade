// Jump to a date in a channel: which day a choice means, which thread to show for it, and what to say when
// there is none to show. Pure, with the clock and the zone handed in, as lib/days.ts is. Days are counts from
// dayNumber: the reader's own dates, wherever their clock changes.
//
// The page reads a channel the latest active first, a page at a time (lib/snapshot.ts), and muster pages by
// activity, which any event in a thread moves on: an old thread replied to today is on the first page. So a
// thread from before the date on screen doesn't mean every thread since it is on screen too. What does: every
// thread not read was last active before the page cursor (`before`), so its first message's ID is below it,
// and IDs grow with time. A message read whose ID is at or past the cursor, and whose day is before the date,
// shows that every thread not read started before the date.
import { dayNumber, labelOfDay, type Reader } from './days.ts'

/** The choices the day's menu offers, besides a date of the reader's own. */
export type Preset = 'today' | 'yesterday' | 'week' | 'month'
export const PRESETS: { preset: Preset; name: string }[] = [
  { preset: 'today', name: 'Today' },
  { preset: 'yesterday', name: 'Yesterday' },
  { preset: 'week', name: 'Last week' },
  { preset: 'month', name: 'Last month' },
]

const MS_DAY = 86_400_000
const daysIn = (year: number, month: number): number => new Date(Date.UTC(year, month + 1, 0)).getUTCDate()

/** A day a month before another: the same date, or the month's last when it is shorter (31 March to 28 or 29 February). */
export function monthBefore(day: number): number {
  const date = new Date(day * MS_DAY)
  const year = date.getUTCFullYear()
  const month = date.getUTCMonth() - 1
  const last = daysIn(year, month)
  return Math.round(Date.UTC(year, month, Math.min(date.getUTCDate(), last)) / MS_DAY)
}

/** The day a preset means, as the reader's calendar counts: last week is seven days back, last month the same date a month back. */
export function presetDay(preset: Preset, now: number, timeZone: string): number {
  const today = dayNumber(now, timeZone)
  switch (preset) {
    case 'today':
      return today
    case 'yesterday':
      return today - 1
    case 'week':
      return today - 7
    case 'month':
      return monthBefore(today)
  }
}

/** A date input's value (`2026-11-08`) as a day, read as the date it says: not as UTC midnight, which is the day before west of Greenwich. */
export function dayOfInput(value: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) return null
  const [year, month, date] = [Number(match[1]), Number(match[2]) - 1, Number(match[3])]
  if (month > 11 || date < 1 || date > daysIn(year, month)) return null
  return Math.round(Date.UTC(year, month, date) / MS_DAY)
}

/** A day as a date input's value. */
export const inputOfDay = (day: number): string => new Date(day * MS_DAY).toISOString().slice(0, 10)

type Dated = { id: number; at: string }
/** As much of a channel's read as the jump looks at: its threads in the order read, how far back, and the cursor. */
export type Reach = { threads: readonly { message: Dated; last: Dated | null }[]; older: boolean; before: number | null; pages: number }

/**
 * Where a jump to a day lands, with what is read so far:
 * - `more`: read a page further back first; what is read can't say yet.
 * - `at`: the first thread started on the day or after it.
 * - `first`: the channel has nothing that old; its first thread.
 * - `beyond`: the day is further back than the page reads (`max` pages); the oldest thread it reached.
 * - `latest`: nothing started on the day or since; the latest thread.
 * - `empty`: the channel has no threads.
 */
export type Landing = { kind: 'more' } | { kind: 'empty' } | { kind: 'at' | 'first' | 'beyond' | 'latest'; id: number; at: string }

export function landing(reach: Reach, day: number, timeZone: string, max: number): Landing {
  const roots = reach.threads.map((thread) => thread.message).sort((a, b) => a.id - b.id)
  if (roots.length === 0) return reach.older && reach.pages < max ? { kind: 'more' } : { kind: 'empty' }
  const cursor = reach.before
  const seen = !reach.older || (cursor !== null && reach.threads.some((thread) => [thread.message, thread.last].some((message) => message && message.id >= cursor && dayNumber(message.at, timeZone) < day)))
  if (!seen) {
    if (reach.pages < max) return { kind: 'more' }
    return { kind: 'beyond', id: roots[0]!.id, at: roots[0]!.at }
  }
  const found = roots.find((message) => dayNumber(message.at, timeZone) >= day)
  if (!found) return { kind: 'latest', id: roots.at(-1)!.id, at: roots.at(-1)!.at }
  if (found === roots[0] && !reach.older && dayNumber(found.at, timeZone) > day) return { kind: 'first', id: found.id, at: found.at }
  return { kind: 'at', id: found.id, at: found.at }
}

/** A day's name inside a sentence: "today", "yesterday", or its date. */
const inSentence = (name: string): string => (name === 'Today' || name === 'Yesterday' ? name.toLowerCase() : name)

/** What the page says of a landing, in plain words, or null when the thread it shows says it all. `threads`: how many the page reads back at most. */
export function sayLanding(landing: Landing, day: number, channel: string, threads: number, reader: Reader): string | null {
  const wanted = inSentence(labelOfDay(day, reader))
  const of = (at: string) => inSentence(labelOfDay(dayNumber(at, reader.timeZone), reader))
  switch (landing.kind) {
    case 'more':
    case 'at':
      return null
    case 'empty':
      return `Nothing in #${channel} yet.`
    case 'first':
      return `#${channel} has nothing that old. Its first thread is from ${of(landing.at)}.`
    case 'beyond':
      return `parade reads back only the latest ${threads.toLocaleString('en-US')} threads in #${channel}, and ${wanted} is further back. The oldest it reached is from ${of(landing.at)}.`
    case 'latest':
      return `Nothing in #${channel} from ${wanted} on. The latest thread is from ${of(landing.at)}.`
  }
}
