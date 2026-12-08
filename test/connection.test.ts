import { describe, expect, it } from 'vitest'
import { feedNext, feedNotice, feedStart, GRACE, noticeIn, type Feed } from '../lib/connection.ts'

// When the page says the board's feed is down, on a clock the test moves by hand.
describe('saying the feed is down', () => {
  it('says nothing while the page first connects, unless that takes longer than the grace', () => {
    const feed = feedStart(false, 0)
    expect(feedNotice(feed, 0)).toBeNull()
    expect(feedNotice(feed, GRACE - 1)).toBeNull()
    expect(noticeIn(feed, 400)).toBe(GRACE - 400)
    expect(feedNotice(feed, GRACE)).toBe('connecting')
    // Up in time: nothing was ever said.
    const up = feedNext(feed, true, 900)
    expect(feedNotice(up, 2000)).toBeNull()
    expect(noticeIn(up, 2000)).toBeNull()
  })

  it('says nothing for a blip, and "reconnecting" once a drop outlasts the grace', () => {
    let feed: Feed = feedNext(feedStart(false, 0), true, 100)
    feed = feedNext(feed, false, 10_000)
    expect(feedNotice(feed, 10_000 + GRACE - 1)).toBeNull()
    // Back before the grace is out: a blip, never shown.
    expect(feedNotice(feedNext(feed, true, 10_800), 10_000 + GRACE + 1)).toBeNull()
    expect(feedNotice(feed, 10_000 + GRACE)).toBe('reconnecting')
    expect(noticeIn(feed, 10_000 + GRACE + 500)).toBe(0)
  })

  it('counts a drop from when it began, however often the feed says it is still down', () => {
    let feed: Feed = feedNext(feedStart(true, 0), false, 5000)
    feed = feedNext(feed, false, 6000)
    feed = feedNext(feed, false, 6400)
    expect(feed.downSince).toBe(5000)
    expect(feedNotice(feed, 5000 + GRACE)).toBe('reconnecting')
  })

  it('takes it back as soon as the feed is up again', () => {
    const down = feedNext(feedStart(true, 0), false, 1000)
    expect(feedNotice(down, 9000)).toBe('reconnecting')
    const back = feedNext(down, true, 9001)
    expect(feedNotice(back, 9001)).toBeNull()
    // And a later drop gets its own grace.
    expect(feedNotice(feedNext(back, false, 20_000), 20_000 + GRACE - 1)).toBeNull()
  })
})
