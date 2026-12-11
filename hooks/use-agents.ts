'use client'

import { useEffect, useState } from 'react'
import type { AgentRow } from '@/lib/agents'
import { useBoardRead } from '@/hooks/use-board-read'

/** How often who is listening is read again while something shows it: the Agents list, or a connected agent's question. */
export const PRESENCE_EVERY = 15_000

export type AgentList = { cursor: number; rows: AgentRow[] }

/**
 * `/api/agents`, read once for the page and handed to what shows it, and only while something does (`wanted`):
 * read again with the board, and every PRESENCE_EVERY besides, since whether someone listens isn't on the
 * board's log and nothing moves the cursor for it. The last rows read are kept, so what shows them again has
 * them at once, then fresh ones.
 */
export function useAgents(cursor: number, wanted: boolean): { value: AgentList | null; problem: string | null } {
  const [tick, setTick] = useState(0)
  useEffect(() => {
    if (!wanted) return
    const every = setInterval(() => setTick((now) => now + 1), PRESENCE_EVERY)
    return () => clearInterval(every)
  }, [wanted])
  // useBoardRead keeps the last answer for its path while the path is null, and gives it back when it returns.
  const read = useBoardRead<AgentList>(wanted ? '/api/agents' : null, cursor, tick)
  return { value: read.value, problem: wanted ? read.problem : null }
}
