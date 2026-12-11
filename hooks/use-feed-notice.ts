'use client'

import { useEffect, useState } from 'react'
import { feedNext, feedNotice, feedStart, noticeIn } from '@/lib/connection'

export type Notice = ReturnType<typeof feedNotice>

/** What to say about the board's feed, looked at again when the grace runs out. `clock` is for a test to stand in for. */
export function useFeedNotice(live: boolean, clock: () => number = Date.now): Notice {
  const [feed, setFeed] = useState(() => feedStart(live, clock()))
  const [now, setNow] = useState(clock)
  useEffect(() => {
    setFeed((was) => feedNext(was, live, clock()))
    setNow(clock())
    // Looks again only when `live` changes. `clock` is a test's stand-in, not a reason to look again.
  }, [live])
  useEffect(() => {
    // Looks again until there is something to say: a timer that fires a moment early arms another.
    const wait = noticeIn(feed, now)
    if (wait === null || feedNotice(feed, now)) return
    const look = setTimeout(() => setNow(clock()), Math.max(wait, 1))
    return () => clearTimeout(look)
  }, [feed, now])
  return feedNotice(feed, now)
}
