// Which day a message was written on, as the reader counts days: in their time zone, named in their locale.
// Pure, with the clock, the zone and the locale handed in, so a test can stand anywhere at any time.

/** Where the reader is: their time zone (an IANA name), their locale, and now. */
export type Reader = { now: number; timeZone: string; locale?: string }

const calendars = new Map<string, Intl.DateTimeFormat>()
const calendar = (timeZone: string): Intl.DateTimeFormat => {
  let format = calendars.get(timeZone)
  if (!format) calendars.set(timeZone, (format = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: 'numeric', day: 'numeric' })))
  return format
}

/**
 * The day a moment falls on in a time zone, as a count of days: two moments on the same date there have
 * the same number, and the next date is one more, whatever the clock did in between (a DST change).
 */
export function dayNumber(at: string | number, timeZone: string): number {
  const parts = calendar(timeZone).formatToParts(new Date(at))
  const part = (type: string) => Number(parts.find((entry) => entry.type === type)?.value)
  return Math.round(Date.UTC(part('year'), part('month') - 1, part('day')) / 86_400_000)
}

/**
 * Where a list of messages, in the order it is drawn, moves on to another day: the indices to draw a day's
 * divider before. The first message always starts its day. Only the indices, so other marks drawn between
 * messages (what is new to you) can go alongside without either knowing about the other.
 */
export function dayBreaks(messages: readonly { at: string }[], timeZone: string): number[] {
  const out: number[] = []
  let last: number | null = null
  messages.forEach((message, index) => {
    const day = dayNumber(message.at, timeZone)
    if (day !== last) out.push(index)
    last = day
  })
  return out
}

/** A day's name: "Today", "Yesterday", else its date in the reader's locale, with the year only when it isn't this one. */
export const dayLabel = (at: string, reader: Reader): string => labelOfDay(dayNumber(at, reader.timeZone), reader)

/** A day, as a count from dayNumber, named the way dayLabel names a message's. */
export function labelOfDay(day: number, reader: Reader): string {
  const today = dayNumber(reader.now, reader.timeZone)
  if (day === today) return 'Today'
  if (day === today - 1) return 'Yesterday'
  // The day's date is the UTC date of its count: written out in UTC, it is the reader's own date.
  const date = new Date(day * 86_400_000)
  return new Intl.DateTimeFormat(reader.locale, {
    timeZone: 'UTC',
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    ...(date.getUTCFullYear() === new Date(today * 86_400_000).getUTCFullYear() ? {} : { year: 'numeric' }),
  }).format(date)
}
