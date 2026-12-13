'use client'

import { ChevronsUpDown, Users, X } from 'lucide-react'
import { AvatarGroup } from '@keystoneui/react/avatar'
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@keystoneui/react/dropdown-menu'
import { pickedLabel } from '@/lib/agent-filter'
import type { Member } from '@/lib/roster'
import { cn } from '@/lib/utils'
import { Face } from './bits'

/** How many faces the rail shows before "+N": two rows of the desktop rail, and one short row on a phone's. */
const FACES = 11
const FACES_PHONE = 5

/** The rest of the agents, counted: opens People and agents, where every one of them is. */
function More({ count, className, onOpen }: { count: number; className?: string; onOpen: () => void }) {
  return (
    <button type="button" className={cn('flex size-6 pointer-coarse:size-(--tap) items-center justify-center rounded-full bg-muted text-[11px] font-medium text-muted-foreground tabular-nums outline-none transition-[background-color,scale] duration-(--duration-fast) ease-(--ease-ks-out) hover:bg-sidebar-accent active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring/50', className)} aria-label={`${count} more agents: open People and agents`} title={`${count} more`} onClick={onOpen}>
      +{count}
    </button>
  )
}

/**
 * The top of the rail: the board's agents, and which of them a channel's threads are narrowed to. The card is a
 * picker: the agents stacked beside how many there are (or which are picked), opening a menu to pick some, show
 * every thread again, or open People and agents. Under it every agent's face, with a dot that is green while it
 * works; a press on a face picks or unpicks it too. On a phone only the faces show, in the rail's one row.
 */
export function AgentsAtHand(props: { agents: Member[]; picked: Member[]; busy: (id: string) => boolean; onToggle: (id: string) => void; onClear: () => void; onOpenList: () => void }) {
  const { agents, picked, busy } = props
  if (agents.length === 0) return null
  const working = agents.filter((agent) => busy(agent.id)).length
  const shown = picked.length > 0 ? picked : agents
  const names = shown.map((agent) => agent.name).join(', ')
  const isPicked = (id: string): boolean => picked.some((agent) => agent.id === id)
  return (
    <div className="flex flex-col gap-3 pb-2 max-md:contents">
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label={`${pickedLabel(picked, agents.length)}${working ? `, ${working} working` : ''}: pick agents to filter by`}
          className={cn(
            'flex w-full items-center gap-2.5 rounded-lg border bg-sidebar p-2 text-left outline-none transition-[background-color,border-color,scale] duration-(--duration-fast) ease-(--ease-ks-out) hover:bg-sidebar-accent active:scale-[0.99] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring/50 aria-expanded:bg-sidebar-accent max-md:hidden',
            picked.length > 0 && 'border-line-strong',
          )}
        >
          {/* Muted glyphs and tinted initials need an opaque base where faces overlap. */}
          <AvatarGroup className="flex-none [--avatar:--spacing(7)] *:data-[slot=avatar]:bg-sidebar">
            {shown.slice(0, 3).map((agent) => <Face key={agent.id} person={agent} />)}
          </AvatarGroup>
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="text-sm font-medium">{pickedLabel(picked, agents.length)}</span>
            <span className="truncate text-xs text-muted-foreground" title={names}>{working ? `${working} working · ` : ''}{picked.length > 0 ? 'Only their threads' : names}</span>
          </span>
          <ChevronsUpDown className="size-4 flex-none text-muted-foreground" aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-(--anchor-width) min-w-56">
          <DropdownMenuGroup>
            <DropdownMenuLabel>Show threads with</DropdownMenuLabel>
            {agents.map((agent) => (
              <DropdownMenuCheckboxItem key={agent.id} checked={isPicked(agent.id)} onCheckedChange={() => props.onToggle(agent.id)} closeOnClick={false}>
                <span className="flex min-w-0 items-center gap-2 [--avatar:--spacing(5)]">
                  <Face person={agent} />
                  <span className="truncate" title={agent.name}>{agent.name}</span>
                  {busy(agent.id) && <span className="text-xs text-success-text">working</span>}
                </span>
              </DropdownMenuCheckboxItem>
            ))}
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuItem disabled={picked.length === 0} onClick={props.onClear}><X /> Clear filter</DropdownMenuItem>
          <DropdownMenuItem onClick={props.onOpenList}><Users /> People and agents</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <ul className="flex flex-wrap items-center gap-2 px-2 [--avatar:--spacing(6)] max-md:flex-1 max-md:justify-end-safe max-md:min-w-0 max-md:flex-nowrap max-md:overflow-x-auto max-md:p-1 pointer-coarse:gap-0" aria-label="Agents">
        {agents.map((agent, index) => (
          <li key={agent.id} className={cn('flex', index >= FACES && 'hidden', index >= FACES_PHONE && 'max-md:hidden')}>
            <button
              type="button"
              aria-pressed={isPicked(agent.id)}
              aria-label={`Filter by ${agent.name}${busy(agent.id) ? ' (working)' : ''}`}
              title={`${agent.name}${busy(agent.id) ? ' is working' : ''}`}
              onClick={() => props.onToggle(agent.id)}
              className={cn('grid place-items-center pointer-coarse:size-(--tap) rounded-full outline-none transition-[opacity,box-shadow,scale] duration-(--duration-fast) ease-(--ease-ks-out) active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring/50', picked.length > 0 && !isPicked(agent.id) && 'opacity-45 hover:opacity-80', isPicked(agent.id) && 'ring-2 ring-ring/70 ring-offset-1 ring-offset-sidebar')}
            >
              <Face person={agent} busy={busy(agent.id)} dot={busy(agent.id) ? 'on' : undefined} />
            </button>
          </li>
        ))}
        {agents.length > FACES_PHONE && (
          <li className={cn('flex', agents.length <= FACES && 'md:hidden')}>
            <More count={agents.length - FACES_PHONE} className="md:hidden" onOpen={props.onOpenList} />
            {agents.length > FACES && <More count={agents.length - FACES} className="max-md:hidden" onOpen={props.onOpenList} />}
          </li>
        )}
      </ul>
    </div>
  )
}
