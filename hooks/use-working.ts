'use client'

import { watchEvents } from '@/lib/watch-events'
import { useEffect, useState } from 'react'
import { show, type Activity, type Working } from '@/lib/working'

// How long a wake may run (parade.config.ts). Activity that started longer ago than this was never
// finished off (the host was killed mid-wake), and is not shown as work in progress.
const STALE = 35 * 60_000

/** What agents are doing on a thread right now, followed as it is written. Empty when nobody is working. */
export function useWorking(thread: number | null): Working[] {
  const [working, setWorking] = useState<Record<string, Working | null>>({})
  useEffect(() => {
    setWorking({})
    if (thread === null) return
    return watchEvents(`/api/activity?t=${thread}`, feed => {
      feed.onmessage = (event) => {
        try {
          const { profile, activity } = JSON.parse(event.data) as { profile: string; activity: Activity }
          setWorking((now) => ({ ...now, [profile]: show(now[profile] ?? null, profile, activity) }))
        } catch {
          // A line the page doesn't know how to show.
        }
      }
    })
  }, [thread])
  return Object.values(working).filter((entry): entry is Working => entry !== null && Date.now() - entry.since < STALE)
}

/** Seconds since `since`, ticking once a second while the card is up. */
export function useElapsed(since: number): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  return Math.max(0, Math.round((now - since) / 1000))
}
