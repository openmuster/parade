import { describe, expect, it } from 'vitest'
import { dayBreaks, dayLabel, dayNumber } from '../lib/days.ts'

// A message's day, as the reader counts days: their zone, their locale, their now.
const at = (iso: string) => ({ at: iso })

describe('the day a message was written on', () => {
  it('is the date in the reader\'s time zone, not in UTC', () => {
    // 23:30 UTC on the 6th is already the 7th in Tokyo, and still the 6th in New York.
    const late = '2026-12-06T23:30:00Z'
    expect(dayNumber(late, 'Asia/Tokyo')).toBe(dayNumber('2026-12-07T12:00:00Z', 'Asia/Tokyo'))
    expect(dayNumber(late, 'America/New_York')).toBe(dayNumber('2026-12-06T12:00:00Z', 'America/New_York'))
    expect(dayNumber(late, 'UTC')).toBe(dayNumber('2026-12-06T00:00:00Z', 'UTC'))
  })

  it('counts a day across a change of clocks as one day', () => {
    // Europe/Berlin goes from CET to CEST on 29 March 2026: that day is 23 hours long.
    const before = dayNumber('2026-03-28T22:30:00Z', 'Europe/Berlin') // 23:30 on the 28th
    const after = dayNumber('2026-03-29T22:30:00Z', 'Europe/Berlin') // 00:30 on the 30th
    expect(after - before).toBe(2)
    expect(dayNumber('2026-03-29T21:59:00Z', 'Europe/Berlin') - before).toBe(1) // 23:59 on the 29th
  })
})

describe('where the days break in a list', () => {
  it('breaks before the first message and wherever the day moves on', () => {
    const list = [at('2026-12-05T10:00:00Z'), at('2026-12-05T18:00:00Z'), at('2026-12-06T09:00:00Z'), at('2026-12-07T08:00:00Z'), at('2026-12-07T09:00:00Z')]
    expect(dayBreaks(list, 'UTC')).toEqual([0, 2, 3])
  })

  it('breaks by the reader\'s days', () => {
    const list = [at('2026-12-06T13:00:00Z'), at('2026-12-06T16:00:00Z')]
    expect(dayBreaks(list, 'UTC')).toEqual([0])
    // In Tokyo the second is past midnight.
    expect(dayBreaks(list, 'Asia/Tokyo')).toEqual([0, 1])
  })

  it('has nothing to break in an empty list', () => {
    expect(dayBreaks([], 'UTC')).toEqual([])
  })
})

describe('a day\'s name', () => {
  const reader = { now: Date.parse('2026-12-07T09:00:00Z'), timeZone: 'UTC', locale: 'en-GB' }

  it('is Today and Yesterday by the reader\'s calendar, not 24 hours', () => {
    expect(dayLabel('2026-12-07T00:01:00Z', reader)).toBe('Today')
    expect(dayLabel('2026-12-06T23:59:00Z', reader)).toBe('Yesterday')
    expect(dayLabel('2026-12-06T00:00:00Z', reader)).toBe('Yesterday')
    // Just after midnight, a message from an hour ago was yesterday.
    expect(dayLabel('2026-12-06T23:30:00Z', { ...reader, now: Date.parse('2026-12-07T00:30:00Z') })).toBe('Yesterday')
  })

  it('follows the reader\'s zone', () => {
    // 15:00 UTC on the 6th is the 7th in Tokyo, where it is 18:00 on the 7th now.
    expect(dayLabel('2026-12-06T15:00:00Z', { ...reader, timeZone: 'Asia/Tokyo' })).toBe('Today')
    expect(dayLabel('2026-12-06T15:00:00Z', reader)).toBe('Yesterday')
  })

  it('is a date in the reader\'s locale further back, with the year only when it is another one', () => {
    // The punctuation between the parts is ICU's, and differs between builds: the parts are what is held.
    expect(dayLabel('2026-12-01T12:00:00Z', reader)).toMatch(/^Tuesday,? 1 December$/)
    expect(dayLabel('2026-12-01T12:00:00Z', { ...reader, locale: 'en-US' })).toMatch(/^Tuesday,? December 1$/)
    expect(dayLabel('2026-12-01T12:00:00Z', { ...reader, locale: 'de-DE' })).toMatch(/^Dienstag,? 1\. Dezember$/)
    expect(dayLabel('2025-12-31T12:00:00Z', reader)).toMatch(/^Wednesday,? 31 December 2025$/)
  })
})
