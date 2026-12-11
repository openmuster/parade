'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { read, Refused } from '@/lib/client'
import type { WorkList } from '@/lib/work-state'

/** How often the list is read while the work view is open, and otherwise, for the rail's dots. */
const OPEN_MS = 4_000
const IDLE_MS = 20_000

/**
 * GET /api/jobs, kept fresh: at once, whenever the board moves (`cursor`), and on a timer, because neither the host
 * stopping nor lead's ten minutes running out is a board event the feed would say. Null until read, and for a page
 * without the key: then the rail shows no Work list, and nothing of the work is sent to it.
 */
export function useJobs(cursor: number | null, open: boolean): { list: WorkList | null; refused: boolean; refresh: () => Promise<void> } {
  const [list, setList] = useState<WorkList | null>(null)
  const [refused, setRefused] = useState(false)
  const asked = useRef(0)
  const refresh = useCallback(async () => {
    const ask = ++asked.current
    try {
      const got = await read<WorkList>('/api/jobs')
      if (ask === asked.current) {
        setList(got)
        setRefused(false)
      }
    } catch (error) {
      // Not keyed: no list. Unreachable: the last list stays, as the page's own banner says parade isn't answering.
      if (ask === asked.current && error instanceof Refused && error.reason !== 'unreachable') {
        setList(null)
        setRefused(true)
      }
    }
  }, [])
  useEffect(() => {
    void refresh()
  }, [cursor, refresh])
  useEffect(() => {
    const timer = setInterval(() => void refresh(), open ? OPEN_MS : IDLE_MS)
    return () => clearInterval(timer)
  }, [open, refresh])
  return { list, refused, refresh }
}
