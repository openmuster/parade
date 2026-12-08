'use client'

import { useEffect, useState } from 'react'
import { feedNext, feedNotice, feedStart, noticeIn } from '@/lib/connection'
import { cn } from '@/lib/utils'

export type Notice = ReturnType<typeof feedNotice>

/** What to say about the board's feed, looked at again when the grace runs out. `clock` is for a test to stand in for. */
export function useFeedNotice(live: boolean, clock: () => number = Date.now): Notice {
  const [feed, setFeed] = useState(() => feedStart(live, clock()))
  const [now, setNow] = useState(clock)
  useEffect(() => {
    setFeed((was) => feedNext(was, live, clock()))
    setNow(clock())
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live])
  useEffect(() => {
    // Looks again until there is something to say: a timer that fires a moment early arms another.
    const wait = noticeIn(feed, now)
    if (wait === null || feedNotice(feed, now)) return
    const look = setTimeout(() => setNow(clock()), Math.max(wait, 1))
    return () => clearTimeout(look)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [feed, now])
  return feedNotice(feed, now)
}

/**
 * The words beside the feed's dot: "live" while it is up, quiet while it first connects or drops for a
 * moment, and, once it has been down a while, "Reconnecting…" in the warning colour, on a phone too. That
 * is said in a status region, which is empty again once the feed is back.
 *
 * `notice` is App's `useFeedNotice`, kept from the page's first moment: a `Live` drawn later (the page
 * draws the bars once the board is read, and the pane's only beside threads) would not know the feed was
 * ever up.
 */
export function Connection({ live, notice }: { live: boolean; notice: Notice }) {
  return (
    <>
      {!notice && <span className="max-md:sr-only">{live ? 'live' : 'connecting'}</span>}
      <span role="status" className={cn('empty:-ml-1.5', notice && 'rounded-full bg-warn/10 px-2 py-px font-medium text-warn')}>
        {notice === 'reconnecting' ? 'Reconnecting…' : notice === 'connecting' ? 'Connecting…' : ''}
      </span>
    </>
  )
}
