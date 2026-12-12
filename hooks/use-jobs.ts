'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { read, Refused } from '@/lib/client'
import type { WorkDetail, WorkList } from '@/lib/work-state'

/** How often the list is read while the work view is open, and otherwise, for the rail's dots. */
const OPEN_MS = 4_000
const IDLE_MS = 20_000
/** The board moving reads again, but at most this often: a busy board moves many times a second. */
const SETTLE_MS = 1_000

/**
 * The page's note, in localStorage, that it traded a key for the cookie: the cookie is HttpOnly, so another tab's trade
 * is heard as this note changing (a storage event), and a page refused for the key asks again only then.
 */
export const KEY_TRADED = 'parade-key-traded'

/**
 * GET /api/jobs, kept fresh: the rail's list, and with `id` that work in full. Read at once, when the board moves
 * (`cursor`, settled for a second), and on a timer, because neither the host stopping nor lead's ten minutes running
 * out is a board event the feed would say. One read at a time; none while the tab is hidden; none again after the
 * key is refused, as a page without the key gets nothing of the work, until a key is traded (KEY_TRADED) or the
 * page asks itself (refresh, after an act).
 */
export function useJobs(cursor: number | null, id: string | null): { list: WorkList | null; detail: WorkDetail | null; refused: boolean; refresh: () => Promise<void> } {
  const [list, setList] = useState<WorkList | null>(null)
  const [detail, setDetail] = useState<WorkDetail | null>(null)
  const [refused, setRefused] = useState(false)
  const flight = useRef<Promise<void> | null>(null)
  const again = useRef(false)
  const stop = useRef(false)
  const which = useRef(id)
  which.current = id

  const ask = useCallback(async (): Promise<void> => {
    if (stop.current) return
    if (flight.current) {
      // One read at a time: an ask meanwhile is one more read once this one lands.
      again.current = true
      return flight.current
    }
    const run = (async () => {
      do {
        again.current = false
        const asked = which.current
        try {
          const [got, one] = await Promise.all([read<WorkList>('/api/jobs', AbortSignal.timeout(30000)), asked ? read<WorkDetail>(`/api/jobs?id=${encodeURIComponent(asked)}`, AbortSignal.timeout(30000)) : Promise.resolve(null)])
          setList(got)
          if (asked === which.current) setDetail(one)
          setRefused(false)
        } catch (error) {
          // Not keyed: no list, and no more asking. Unreachable: the last list stays, as the page's banner says why.
          if (error instanceof Refused && error.reason !== 'unreachable' && error.reason !== 'internal') {
            setList(null)
            setDetail(null)
            setRefused(true)
            if (error.reason === 'key') stop.current = true
          }
        }
      } while (again.current && !stop.current)
    })()
    flight.current = run
    try {
      await run
    } finally {
      flight.current = null
    }
  }, [])
  // Asked for, after an act: the page acted with its key, so a refusal for it is over.
  const refresh = useCallback((): Promise<void> => {
    stop.current = false
    return ask()
  }, [ask])

  // Another work opened: its detail, at once.
  useEffect(() => {
    setDetail(null)
    if (cursor !== null) void ask()
  }, [id, cursor === null, ask])
  // The board moved: once it has settled. Not after a refusal for the key: the board moving says nothing of it.
  useEffect(() => {
    if (cursor === null) return
    const settle = setTimeout(() => void ask(), SETTLE_MS)
    return () => clearTimeout(settle)
  }, [cursor, ask])
  // A key traded, in another tab: the cookie changed, so a refusal for it may be over.
  useEffect(() => {
    const traded = (event: StorageEvent) => {
      if (event.key === KEY_TRADED) void refresh()
    }
    window.addEventListener('storage', traded)
    return () => window.removeEventListener('storage', traded)
  }, [refresh])
  useEffect(() => {
    const tick = () => {
      if (!document.hidden) void ask()
    }
    const timer = setInterval(tick, id ? OPEN_MS : IDLE_MS)
    const shown = () => {
      if (!document.hidden) void ask()
    }
    document.addEventListener('visibilitychange', shown)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', shown)
    }
  }, [id, ask])
  return { list, detail, refused, refresh }
}
