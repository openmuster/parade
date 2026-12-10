'use client'

import { useCallback, useEffect, useState } from 'react'
import { readSplit, SPLIT_KEY, splitTrack } from '@/lib/split'

export type SetSplit = (width: number | null, keep?: boolean) => void

/**
 * The thread's width as this browser keeps it, or null for the page's own proportions. `keep: false`
 * changes it for now only: a drag writes once, when it is let go.
 */
export function useSplit(): [number | null, SetSplit] {
  const [width, setWidth] = useState<number | null>(null)
  useEffect(() => {
    try {
      setWidth(readSplit(localStorage.getItem(SPLIT_KEY)))
    } catch {
      // Storage refused (a private window): the page's own proportions.
    }
  }, [])
  const set = useCallback<SetSplit>((next, keep = true) => {
    setWidth(next)
    if (!keep) return
    try {
      if (next === null) localStorage.removeItem(SPLIT_KEY)
      else localStorage.setItem(SPLIT_KEY, String(next))
    } catch {
      // As above: the width lasts as long as the page.
    }
  }, [])
  return [width, set]
}

/** `<main>`'s style for a kept width: its thread column reads `--thread`. */
export const splitStyle = (width: number | null): React.CSSProperties | undefined => (width === null ? undefined : ({ '--thread': splitTrack(width) } as React.CSSProperties))
