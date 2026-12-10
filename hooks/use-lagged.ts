import { useEffect, useRef, useState } from 'react'
import { lagged } from '@/lib/lag'

/** `busy` as a spinner should show it: after `delay`, and then for at least `min` (lib/lag.ts). */
export function useLagged(busy: boolean, delay = 150, min = 300): boolean {
  const [shown, setShown] = useState(false)
  const lag = useRef<ReturnType<typeof lagged> | null>(null)
  useEffect(() => {
    const now = lagged(setShown, { delay, min })
    lag.current = now
    return () => now.stop()
  }, [delay, min])
  useEffect(() => lag.current?.set(busy), [busy])
  return shown
}
