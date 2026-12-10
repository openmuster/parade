import { describe, expect, it } from 'vitest'
import { focusOnOpen, sameUnder, tabTitle, withoutThread, withThread, type View } from '../lib/drawer.ts'
import { titled } from '../lib/reads.ts'

const list: View = { channel: 'docs/guides', thread: null, board: false, pages: 3 }

describe('a thread in the drawer', () => {
  it('opens over the channel on screen and keeps it as it was: how far back, its board, its files', () => {
    expect(withThread(list, 'docs/guides', 'docs/guides', 7)).toEqual({ channel: 'docs/guides', thread: 7, board: false, pages: 3 })
    expect(withThread({ channel: 'web', thread: null, board: true }, 'web', 'web', 8)).toEqual({ channel: 'web', thread: 8, board: true })
    expect(withThread({ channel: 'web', thread: null, board: false, files: true }, 'web', 'web', 9)).toEqual({ channel: 'web', thread: 9, board: false, files: true })
  })

  it('names the channel the page shows when the address left it out', () => {
    expect(withThread({ channel: null, thread: null, board: false }, 'lobby', 'lobby', 2)).toEqual({ channel: 'lobby', thread: 2, board: false })
  })

  it('replaces a thread already open, over the same channel', () => {
    expect(withThread({ ...list, thread: 7 }, 'docs/guides', 'docs/guides', 12)).toEqual({ ...list, thread: 12 })
  })

  it('opens over the thread\'s own channel, as a list, from a list or from another channel', () => {
    expect(withThread({ channel: 'docs/guides', thread: null, board: false, list: 'activity' }, 'docs/guides', 'web/search', 4)).toEqual({ channel: 'web/search', thread: 4, board: false })
    expect(withThread({ channel: 'docs/guides', thread: null, board: false, list: 'activity' }, 'docs/guides', 'docs/guides', 4)).toEqual({ channel: 'docs/guides', thread: 4, board: false })
    expect(withThread({ channel: 'web', thread: null, board: true, pages: 2 }, 'web', 'docs/guides', 5)).toEqual({ channel: 'docs/guides', thread: 5, board: false })
    expect(withThread(null, null, 'web', 6)).toEqual({ channel: 'web', thread: 6, board: false })
  })

  it('closes to what was under it, as it was', () => {
    expect(withoutThread({ channel: 'web', thread: 8, board: true, pages: 2 }, 'web')).toEqual({ channel: 'web', thread: null, board: true, pages: 2 })
    // Opened by a link that named only the thread: closed, its own channel, not the board's first.
    expect(withoutThread({ channel: null, thread: 8, board: false }, 'docs/guides')).toEqual({ channel: 'docs/guides', thread: null, board: false })
  })

  it('leaves the channel under it in place: opening, closing or reading further back is not going elsewhere', () => {
    expect(sameUnder(list, { ...list, thread: 7 })).toBe(true)
    expect(sameUnder(list, { ...list, pages: 4 })).toBe(true)
    expect(sameUnder(list, { ...list, board: true })).toBe(false)
    expect(sameUnder(list, { ...list, files: true })).toBe(false)
    expect(sameUnder(list, { ...list, list: 'activity' })).toBe(false)
    expect(sameUnder(list, { ...list, channel: 'web' })).toBe(false)
    expect(sameUnder(null, list)).toBe(false)
  })

  it('takes the focus to the composer, or to its header where a keyboard would cover the thread', () => {
    expect(focusOnOpen(false, false)).toBe('composer')
    expect(focusOnOpen(true, false)).toBe('header')
    expect(focusOnOpen(false, true)).toBe('header')
  })
})

describe('the tab\'s title', () => {
  it('names the list, the channel, or the channel\'s files or board, then parade', () => {
    expect(tabTitle({ channel: 'dev', list: null, files: false, board: false })).toBe('#dev · parade')
    expect(tabTitle({ channel: 'docs/guides', list: null, files: true, board: false })).toBe('Files · #docs/guides · parade')
    expect(tabTitle({ channel: 'dev', list: null, files: false, board: true })).toBe('Board · #dev · parade')
    // A list covers the channel under it.
    expect(tabTitle({ channel: 'dev', list: 'agents', files: false, board: false })).toBe('People and agents · parade')
    expect(tabTitle({ channel: null, list: null, files: false, board: false })).toBe('parade')
  })

  it('keeps what is new before it', () => {
    expect(titled(tabTitle({ channel: 'dev', list: null, files: false, board: false }), { unread: 4, mentions: 2 })).toBe('(2) #dev · parade')
  })
})
