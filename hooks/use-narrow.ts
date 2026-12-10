'use client'

import { useEffect, useState } from 'react'

/** Whether the page is a phone's: one pane at a time, the drawer over the channel. Tailwind's `md`, as in app/globals.css. */
export function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(false)
  useEffect(() => {
    const query = matchMedia('(width < 48rem)')
    const look = () => setNarrow(query.matches)
    look()
    query.addEventListener('change', look)
    return () => query.removeEventListener('change', look)
  }, [])
  return narrow
}
