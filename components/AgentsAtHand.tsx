'use client'

import { ChevronsUpDown } from 'lucide-react'
import { AvatarGroup } from '@keystoneui/react/avatar'
import type { Member } from '@/lib/roster'
import { cn } from '@/lib/utils'
import { Face } from './bits'

/**
 * The top of the rail: the board's agents, the first few stacked beside how many there are and who, opening the
 * People and agents list; under it every agent's face, with a dot that is green while it works. On a phone only
 * the faces show, in the rail's one row.
 */
export function AgentsAtHand({ agents, busy, current, onOpen }: { agents: Member[]; busy: (id: string) => boolean; current: boolean; onOpen: () => void }) {
  if (agents.length === 0) return null
  const working = agents.filter((agent) => busy(agent.id)).length
  const names = agents.map((agent) => agent.name).join(', ')
  return (
    <div className="flex flex-col gap-2 max-md:contents">
      <button
        type="button"
        onClick={onOpen}
        aria-current={current ? 'page' : undefined}
        aria-label={`${agents.length} ${agents.length === 1 ? 'agent' : 'agents'}${working ? `, ${working} working` : ''}: open People and agents`}
        className={cn(
          'flex w-full items-center gap-2.5 rounded-lg border bg-sidebar p-2 text-left outline-none transition-[background-color,border-color] duration-(--duration-fast) ease-(--ease-ks-out) hover:bg-sidebar-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring/50 max-md:hidden',
          current && 'border-line-strong bg-sidebar-accent',
        )}
      >
        <AvatarGroup className="flex-none [--avatar:--spacing(7)]">
          {agents.slice(0, 3).map((agent) => <Face key={agent.id} person={agent} />)}
        </AvatarGroup>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="text-sm font-medium">{agents.length} {agents.length === 1 ? 'agent' : 'agents'}</span>
          <span className="truncate text-xs text-muted-foreground" title={names}>{working ? `${working} working · ` : ''}{names}</span>
        </span>
        <ChevronsUpDown className="size-4 flex-none text-muted-foreground" aria-hidden />
      </button>
      <ul className="flex flex-wrap items-center gap-1.5 px-0.5 pb-1 [--avatar:--spacing(6)] max-md:flex-nowrap max-md:pb-0" aria-label="Agents">
        {agents.map((agent) => (
          <li key={agent.id} className="flex">
            <Face person={agent} busy={busy(agent.id)} dot={busy(agent.id) ? 'on' : 'off'} title={`${agent.name}${busy(agent.id) ? ' is working' : ''}`} />
          </li>
        ))}
      </ul>
    </div>
  )
}
