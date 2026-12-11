import { describe, expect, it } from 'vitest'
import { short } from '../lib/ago.ts'

describe('short', () => {
  it('says "now" under a minute, and for a time ahead of this clock', () => {
    expect(short({ isPending: false, value: 0, unit: 'second' })).toBe('now')
    expect(short({ isPending: false, value: 3, unit: 'minute' })).toBe('now')
  })

  it('counts whole units in a few characters, a month apart from a minute', () => {
    expect(short({ isPending: false, value: -59, unit: 'minute' })).toBe('59m')
    expect(short({ isPending: false, value: -23, unit: 'hour' })).toBe('23h')
    expect(short({ isPending: false, value: -6, unit: 'day' })).toBe('6d')
    expect(short({ isPending: false, value: -1, unit: 'week' })).toBe('1w')
    expect(short({ isPending: false, value: -4, unit: 'month' })).toBe('4mo')
    expect(short({ isPending: false, value: -2, unit: 'year' })).toBe('2y')
  })

  it('is empty while the time is pending', () => {
    expect(short({ isPending: true, value: null, unit: null })).toBe('')
  })
})
