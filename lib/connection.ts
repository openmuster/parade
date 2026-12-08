// When the page says the board's feed is down. Pure, with the clock handed in, so a test can step through
// a drop and a return without waiting.

/**
 * How long the feed may be down before the page says so. An EventSource that drops reconnects by itself,
 * usually at once: a blip, or the first connect, shouldn't flash a warning.
 */
export const GRACE = 1500

/** The feed as the page has seen it: up or not, since when it has been down, and whether it was ever up. */
export type Feed = { live: boolean; downSince: number | null; wasLive: boolean }

/** The feed when the page starts watching it. */
export const feedStart = (live: boolean, now: number): Feed => ({ live, downSince: live ? null : now, wasLive: live })

/** The feed after it says it is up or down. A drop is counted from the first moment it was down, not the latest. */
export function feedNext(feed: Feed, live: boolean, now: number): Feed {
  if (live) return { live, downSince: null, wasLive: true }
  return { live, downSince: feed.downSince ?? now, wasLive: feed.wasLive }
}

/**
 * What to say about the feed now: nothing while it is up or within the grace, then "connecting" if it has
 * never been up since the page opened, "reconnecting" if it has.
 */
export function feedNotice(feed: Feed, now: number, grace = GRACE): 'connecting' | 'reconnecting' | null {
  if (feed.live || feed.downSince === null || now - feed.downSince < grace) return null
  return feed.wasLive ? 'reconnecting' : 'connecting'
}

/** How long until there is something to say, for a timer to look again then; null when there will be nothing. */
export function noticeIn(feed: Feed, now: number, grace = GRACE): number | null {
  if (feed.live || feed.downSince === null) return null
  return Math.max(0, feed.downSince + grace - now)
}
