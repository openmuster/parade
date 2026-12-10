'use client'

import { useEffect, useState } from 'react'
import { read } from '@/lib/client'

/**
 * Something parade works out from the board, read again each time the page reads the board (`cursor`), and
 * whenever `again` changes: a mark or a follow is parade's own, and moves no cursor. An answer from an older
 * read of the board never replaces a newer one.
 */
export function useBoardRead<T extends { cursor: number }>(path: string | null, cursor: number, again: unknown = null): { value: T | null; problem: string | null } {
  const [value, setValue] = useState<{ path: string; value: T } | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  useEffect(() => {
    if (path === null) return
    let over = false
    read<T>(path).then(
      (next) => {
        if (over) return
        setProblem(null)
        setValue((now) => (now && now.path === path && now.value.cursor > next.cursor ? now : { path, value: next }))
      },
      (error: Error) => !over && setProblem(error.message),
    )
    return () => {
      over = true
    }
  }, [path, cursor, again])
  return { value: value && value.path === path ? value.value : null, problem }
}
