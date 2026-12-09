'use client'

import { Inbox, MessagesSquare, Users, type LucideIcon } from 'lucide-react'
import { LIST_NAMES, LISTS, type List } from '@/lib/follow'
import { Button } from '@/components/ui/button'

const ICONS: Record<List, LucideIcon> = { threads: MessagesSquare, activity: Inbox, agents: Users }

const many = (count: number): string => (count > 99 ? '99+' : String(count))

/** The lists in the rail, beside the channels: the one on screen is current, and one can carry a count of what is new. */
export function ViewLinks({ current, counts = {}, onGo }: { current: List | null; counts?: Partial<Record<List, number>>; onGo: (list: List) => void }) {
  return (
    <div className="flex flex-col gap-0.5 max-md:flex-row max-md:gap-1.5">
      {LISTS.map((list) => {
        const Icon = ICONS[list]
        const count = counts[list] ?? 0
        return (
          <Button
            key={list}
            variant="ghost"
            className="relative h-8 w-full flex-none justify-start gap-2 rounded-lg border border-transparent px-2 text-sm font-normal text-muted-foreground hover:text-foreground aria-[current=true]:border-line-strong aria-[current=true]:bg-raise aria-[current=true]:text-foreground max-md:size-(--tap) max-md:justify-center max-md:p-0"
            aria-current={current === list}
            aria-label={`${LIST_NAMES[list]}${count > 0 ? `, ${count} new` : ''}`}
            title={LIST_NAMES[list]}
            onClick={() => onGo(list)}
          >
            <Icon />
            <span className="min-w-0 flex-1 truncate text-left max-md:hidden">{LIST_NAMES[list]}</span>
            {count > 0 && <span className="list-count pointer-events-none min-w-4 rounded-full bg-primary px-1.5 text-center font-sans text-[11px] leading-4 font-semibold text-primary-foreground max-md:absolute max-md:top-0 max-md:right-0 max-md:min-w-3.5 max-md:px-1 max-md:text-[9px] max-md:leading-3.5" aria-hidden>{many(count)}</span>}
          </Button>
        )
      })}
    </div>
  )
}
