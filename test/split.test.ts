import { describe, expect, it } from 'vitest'
import { clampSplit, readSplit, SIDE_MIN, splitTrack, STEP, stepSplit } from '../lib/split.ts'

// The handle between the thread and the preview: how far it may go, and where a key takes it.
describe('the split between the thread and the pane', () => {
  const room = 1000

  it('keeps both sides at least their minimum', () => {
    expect(clampSplit(500, room)).toBe(500)
    expect(clampSplit(100, room)).toBe(SIDE_MIN)
    expect(clampSplit(900, room)).toBe(room - SIDE_MIN)
    expect(clampSplit(500.6, room)).toBe(501)
  })

  it('keeps the thread\'s minimum when there is no room for both', () => {
    expect(clampSplit(500, 500)).toBe(SIDE_MIN)
    expect(clampSplit(100, 0)).toBe(SIDE_MIN)
  })

  it('moves the handle the way the arrow points, one step at a time, and no further than a side allows', () => {
    expect(stepSplit(500, 'ArrowRight', room)).toBe(500 + STEP)
    expect(stepSplit(500, 'ArrowLeft', room)).toBe(500 - STEP)
    expect(STEP).toBe(16)
    expect(stepSplit(SIDE_MIN + 4, 'ArrowLeft', room)).toBe(SIDE_MIN)
    expect(stepSplit(room - SIDE_MIN, 'ArrowRight', room)).toBe(room - SIDE_MIN)
    expect(stepSplit(500, 'Home', room)).toBe(SIDE_MIN)
    expect(stepSplit(500, 'End', room)).toBe(room - SIDE_MIN)
  })

  it('takes no other key', () => {
    expect(stepSplit(500, 'ArrowUp', room)).toBeNull()
    expect(stepSplit(500, 'Enter', room)).toBeNull()
    expect(stepSplit(500, 'a', room)).toBeNull()
  })

  it('reads back only a width it could have kept', () => {
    expect(readSplit('480')).toBe(480)
    expect(readSplit(null)).toBeNull()
    expect(readSplit('')).toBeNull()
    expect(readSplit('wide')).toBeNull()
    expect(readSplit('12')).toBeNull()
    expect(readSplit('Infinity')).toBeNull()
  })

  it('has the browser hold a kept width between the minimums at any window size', () => {
    expect(splitTrack(480)).toBe(`clamp(${SIDE_MIN}px, 480px, 100% - var(--rail) - ${20 + SIDE_MIN}px)`)
  })
})
