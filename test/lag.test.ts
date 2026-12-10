import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { lagged } from '../lib/lag.ts'

// The palette's spinner: nothing for a quick answer, and no blink for a slow one.
describe('a lagged busy flag', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  const watch = () => {
    const heard: boolean[] = []
    return { heard, lag: lagged((on) => heard.push(on), { delay: 150, min: 300 }) }
  }

  it('shows nothing for an answer quicker than the delay', () => {
    const { heard, lag } = watch()
    lag.set(true)
    vi.advanceTimersByTime(100)
    lag.set(false)
    vi.advanceTimersByTime(1000)
    expect(heard).toEqual([])
  })

  it('shows once busy has lasted the delay, and stays shown for the minimum', () => {
    const { heard, lag } = watch()
    lag.set(true)
    vi.advanceTimersByTime(150)
    expect(heard).toEqual([true])
    vi.advanceTimersByTime(50)
    lag.set(false)
    vi.advanceTimersByTime(200)
    expect(heard).toEqual([true])
    vi.advanceTimersByTime(50)
    expect(heard).toEqual([true, false])
  })

  it('hides at once when it has already shown for the minimum', () => {
    const { heard, lag } = watch()
    lag.set(true)
    vi.advanceTimersByTime(600)
    lag.set(false)
    expect(heard).toEqual([true, false])
  })

  it('stays shown, without a blink, when busy again before it hides', () => {
    const { heard, lag } = watch()
    lag.set(true)
    vi.advanceTimersByTime(160)
    lag.set(false)
    vi.advanceTimersByTime(50)
    lag.set(true)
    vi.advanceTimersByTime(1000)
    expect(heard).toEqual([true])
  })

  it('says nothing once stopped', () => {
    const { heard, lag } = watch()
    lag.set(true)
    lag.stop()
    vi.advanceTimersByTime(1000)
    expect(heard).toEqual([])
  })
})
