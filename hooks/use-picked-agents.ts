'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import type { Picked } from '@/lib/agent-filter'
import type { Member } from '@/lib/roster'

const KEY = 'parade.agents'

/**
 * The agents picked in the rail, whose threads a channel shows: kept in this browser, by whole ID. One that has
 * left the board is dropped. `toggle` picks or unpicks one, `clear` shows every thread again.
 */
export function usePickedAgents(agents: Member[]): { picked: Member[]; asFilter: Picked[]; toggle: (id: string) => void; clear: () => void } {
  const [ids, setIds] = useState<string[]>([])
  useEffect(() => {
    try {
      const kept = JSON.parse(localStorage.getItem(KEY) ?? '[]') as unknown
      if (Array.isArray(kept)) setIds(kept.filter((id): id is string => typeof id === 'string'))
    } catch {
      // Nothing kept, or what was kept isn't a list: every thread shows.
    }
  }, [])
  const keep = useCallback((next: string[]) => {
    setIds(next)
    try {
      localStorage.setItem(KEY, JSON.stringify(next))
    } catch {
      // Storage refused (a private window): the pick lasts as long as the page.
    }
  }, [])
  const picked = useMemo(() => agents.filter((agent) => ids.includes(agent.id)), [agents, ids])
  const asFilter = useMemo(() => picked.map((agent) => ({ id: agent.id, profile: agent.profile })), [picked])
  const toggle = useCallback((id: string) => keep(ids.includes(id) ? ids.filter((one) => one !== id) : [...ids, id]), [ids, keep])
  const clear = useCallback(() => keep([]), [keep])
  return { picked, asFilter, toggle, clear }
}
