'use client'

import { Inbox, MessagesSquare, Users, type LucideIcon } from 'lucide-react'
import { Badge } from '@keystoneui/react/badge'
import { LIST_NAMES, LISTS, type List } from '@/lib/follow'
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from '@/components/kit/sidebar'

const ICONS: Record<List, LucideIcon> = { threads: MessagesSquare, activity: Inbox, agents: Users }

const many = (count: number): string => (count > 99 ? '99+' : String(count))

/**
 * The lists in the rail, beside the channels: the one on screen is current, and one can carry a count of what is
 * new. `asking`: how many questions wait for your answer, on Activity, in amber beside it. On a phone the rail lies
 * along the top, and a list is an icon with its counts on its corners.
 */
export function ViewLinks({ current, counts = {}, asking = 0, onGo }: { current: List | null; counts?: Partial<Record<List, number>>; asking?: number; onGo: (list: List) => void }) {
  return (
    <SidebarMenu className="max-md:w-auto max-md:flex-row max-md:gap-1.5">
      {LISTS.map((list) => {
        const Icon = ICONS[list]
        const count = counts[list] ?? 0
        const asks = list === 'activity' ? asking : 0
        return (
          <SidebarMenuItem key={list} className="flex-none">
            <SidebarMenuButton
              isActive={current === list}
              className="relative text-muted-foreground data-active:text-foreground pointer-coarse:h-(--tap) max-md:size-(--tap) max-md:justify-center max-md:p-0"
              aria-current={current === list}
              aria-label={`${LIST_NAMES[list]}${count > 0 ? `, ${count} new` : ''}${asks > 0 ? `, ${asks} waiting for your answer` : ''}`}
              title={LIST_NAMES[list]}
              onClick={() => onGo(list)}
            >
              <Icon />
              <span className="min-w-0 flex-1 truncate max-md:hidden">{LIST_NAMES[list]}</span>
              {asks > 0 && <Badge variant="warning" appearance="solid" size="sm" className="list-asking pointer-events-none tabular-nums max-md:absolute max-md:bottom-0 max-md:left-0" aria-hidden>?{many(asks)}</Badge>}
              {count > 0 && <Badge size="sm" className="list-count pointer-events-none tabular-nums max-md:absolute max-md:top-0 max-md:right-0" aria-hidden>{many(count)}</Badge>}
            </SidebarMenuButton>
          </SidebarMenuItem>
        )
      })}
    </SidebarMenu>
  )
}
