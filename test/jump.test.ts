import { describe, expect, it } from 'vitest'
import { dayNumber, labelOfDay } from '../lib/days.ts'
import { dayOfInput, inputOfDay, landing, monthBefore, presetDay, sayLanding, type Reach } from '../lib/jump.ts'

const day = (iso: string, zone = 'UTC') => dayNumber(iso, zone)
/** A thread started at `at` with ID `id`, and its latest reply when given. */
const thread = (id: number, at: string, last?: [number, string]) => ({ message: { id, at }, last: last ? { id: last[0], at: last[1] } : null })

describe('the day a choice means', () => {
  const now = Date.parse('2026-12-08T10:00:00Z')

  it('counts Today, Yesterday and Last week on the reader\'s calendar', () => {
    expect(presetDay('today', now, 'UTC')).toBe(day('2026-12-08T00:00:00Z'))
    expect(presetDay('yesterday', now, 'UTC')).toBe(day('2026-12-07T00:00:00Z'))
    expect(presetDay('week', now, 'UTC')).toBe(day('2026-12-01T00:00:00Z'))
    // 10:00 UTC on the 8th is already 19:00 in Tokyo, and still 02:00 in Los Angeles.
    expect(presetDay('today', Date.parse('2026-12-08T16:00:00Z'), 'Asia/Tokyo')).toBe(day('2026-12-09T00:00:00Z'))
    expect(presetDay('week', Date.parse('2026-12-08T06:00:00Z'), 'America/Los_Angeles')).toBe(day('2026-11-30T00:00:00Z'))
  })

  it('takes Last week across a change of clocks as seven of the reader\'s days', () => {
    // Europe/Berlin went back to CET on 25 October 2026: that week is 7 days and an hour long.
    expect(presetDay('week', Date.parse('2026-10-28T23:30:00Z'), 'Europe/Berlin')).toBe(day('2026-10-22T12:00:00Z'))
  })

  it('takes Last month as the same date a month back, or that month\'s last', () => {
    expect(presetDay('month', now, 'UTC')).toBe(day('2026-11-08T00:00:00Z'))
    expect(monthBefore(day('2026-03-31T00:00:00Z'))).toBe(day('2026-02-28T00:00:00Z'))
    expect(monthBefore(day('2028-03-31T00:00:00Z'))).toBe(day('2028-02-29T00:00:00Z'))
    expect(monthBefore(day('2026-01-15T00:00:00Z'))).toBe(day('2025-12-15T00:00:00Z'))
  })

  it('reads a date input as the date it says, not UTC midnight', () => {
    expect(dayOfInput('2026-11-08')).toBe(day('2026-11-08T12:00:00Z'))
    // Midnight UTC is the 7th in New York: the reader still meant the 8th.
    expect(dayOfInput('2026-11-08')).toBe(day('2026-11-08T12:00:00-05:00', 'America/New_York'))
    expect(inputOfDay(dayOfInput('2026-02-28')!)).toBe('2026-02-28')
    expect(dayOfInput('')).toBeNull()
    expect(dayOfInput('2026-02-30')).toBeNull()
    expect(dayOfInput('2026-13-01')).toBeNull()
  })
})

describe('where a jump to a day lands', () => {
  const nov = (date: number) => `2026-11-${String(date).padStart(2, '0')}T12:00:00Z`
  const target = day(nov(10))

  it('lands on the first thread started on the day or after it, when every thread is read', () => {
    // As read: the latest active first.
    const reach: Reach = { threads: [thread(40, nov(20)), thread(30, nov(10)), thread(20, nov(9)), thread(10, nov(1))], older: false, before: null, pages: 1 }
    expect(landing(reach, target, 'UTC', 20)).toEqual({ kind: 'at', id: 30, at: nov(10) })
    // No thread on the 11th: the next day that has one.
    expect(landing(reach, day(nov(11)), 'UTC', 20)).toMatchObject({ kind: 'at', id: 40 })
  })

  it('goes by the reader\'s day: late on the 9th in UTC is the 10th in Tokyo', () => {
    const reach: Reach = { threads: [thread(2, '2026-11-09T20:00:00Z'), thread(1, nov(1))], older: false, before: null, pages: 1 }
    expect(landing(reach, day(nov(10)), 'UTC', 20)).toMatchObject({ kind: 'latest', id: 2 })
    expect(landing(reach, day(nov(10), 'Asia/Tokyo'), 'Asia/Tokyo', 20)).toMatchObject({ kind: 'at', id: 2 })
  })

  it('reads further back until a message past the cursor is from before the day', () => {
    // Read so far: threads active down to event 50, none from before the 10th.
    const reach: Reach = { threads: [thread(60, nov(20)), thread(50, nov(12))], older: true, before: 50, pages: 1 }
    expect(landing(reach, target, 'UTC', 20)).toEqual({ kind: 'more' })
    // A thread from the 9th, last active at 50: nothing not read started on the 10th or after.
    const deeper: Reach = { threads: [thread(60, nov(20)), thread(50, nov(12)), thread(45, nov(9), [52, nov(9)])], older: true, before: 52, pages: 2 }
    expect(landing(deeper, target, 'UTC', 20)).toMatchObject({ kind: 'at', id: 50 })
  })

  it('reads further back past an old thread that something brought to the top', () => {
    // Thread 5 started on the 1st, but was replied to today: it is read first. Threads from the 10th to the
    // 12th, started after it and quieter since, are on later pages.
    const reach: Reach = { threads: [thread(5, nov(1), [90, nov(25)]), thread(80, nov(15))], older: true, before: 80, pages: 1 }
    expect(landing(reach, target, 'UTC', 20)).toEqual({ kind: 'more' })
    const deeper: Reach = { threads: [...reach.threads, thread(70, nov(12)), thread(60, nov(10)), thread(55, nov(8))], older: true, before: 55, pages: 2 }
    expect(landing(deeper, target, 'UTC', 20)).toMatchObject({ kind: 'at', id: 60 })
  })

  it('says the channel has nothing that old, and lands on its first thread', () => {
    const reach: Reach = { threads: [thread(30, nov(20)), thread(20, nov(15))], older: false, before: null, pages: 1 }
    expect(landing(reach, target, 'UTC', 20)).toEqual({ kind: 'first', id: 20, at: nov(15) })
    // Its first thread on the day itself is just the day.
    expect(landing(reach, day(nov(15)), 'UTC', 20)).toMatchObject({ kind: 'at', id: 20 })
  })

  it('stops at the most it reads back, and lands on the oldest thread it reached', () => {
    const reach: Reach = { threads: [thread(60, nov(20)), thread(50, nov(12))], older: true, before: 50, pages: 20 }
    expect(landing(reach, target, 'UTC', 20)).toEqual({ kind: 'beyond', id: 50, at: nov(12) })
  })

  it('lands on the latest thread when nothing started on the day or since', () => {
    const reach: Reach = { threads: [thread(20, nov(5)), thread(10, nov(1))], older: true, before: 10, pages: 1 }
    expect(landing(reach, target, 'UTC', 20)).toEqual({ kind: 'latest', id: 20, at: nov(5) })
  })

  it('has nowhere to land in an empty channel', () => {
    expect(landing({ threads: [], older: false, before: null, pages: 1 }, target, 'UTC', 20)).toEqual({ kind: 'empty' })
  })
})

describe('what the page says of a landing', () => {
  const reader = { now: Date.parse('2026-12-08T10:00:00Z'), timeZone: 'UTC', locale: 'en-GB' }
  const today = day('2026-12-08T10:00:00Z')

  it('says nothing when it found the day', () => {
    expect(sayLanding({ kind: 'at', id: 1, at: '2026-12-08T09:00:00Z' }, today, 'dev', 2000, reader)).toBeNull()
  })

  it('says plainly when the channel has nothing that old, or the day is past what parade reads', () => {
    const oct1 = day('2026-10-01T00:00:00Z')
    expect(sayLanding({ kind: 'first', id: 1, at: '2026-11-03T09:00:00Z' }, oct1, 'dev', 2000, reader)).toBe('#dev has nothing that old. Its first thread is from Tuesday 3 November.')
    expect(sayLanding({ kind: 'beyond', id: 1, at: '2026-11-03T09:00:00Z' }, oct1, 'dev', 2000, reader)).toBe('parade reads back only the latest 2,000 threads in #dev, and Thursday 1 October is further back. The oldest it reached is from Tuesday 3 November.')
  })

  it('says when nothing started on the day or since, naming today and yesterday in the sentence', () => {
    expect(sayLanding({ kind: 'latest', id: 1, at: '2026-12-07T09:00:00Z' }, today, 'dev', 2000, reader)).toBe('Nothing in #dev from today on. The latest thread is from yesterday.')
    expect(sayLanding({ kind: 'empty' }, today, 'dev', 2000, reader)).toBe('Nothing in #dev yet.')
  })

  it('names a day as a message\'s divider does', () => {
    expect(labelOfDay(today, reader)).toBe('Today')
    expect(labelOfDay(today - 1, reader)).toBe('Yesterday')
    expect(labelOfDay(day('2025-11-03T00:00:00Z'), reader)).toBe('Monday, 3 November 2025')
  })
})
