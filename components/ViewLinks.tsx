'use client'

import { Inbox, MessagesSquare, Users, type LucideIcon } from 'lucide-react'
import { LIST_NAMES, LISTS, type List } from '@/lib/follow'
import { Button } from '@/components/ui/button'

const ICONS: Record<List, LucideIcon> = { threads: MessagesSquare, activity: Inbox, agents: Users }

const many = (count: number): string => (count > 99 ? '99+' : String(count))

/** The lists in the rail, beside the channels: the one on screen is current, and one can carry a count of what is new. */
export function ViewLinks({ current, counts = {}, onGo }: { current: List | null; counts?: Partial<Record<List, number>>; onGo: (list: List) => void }) {
  return (
    <div className="flex flex-col items-center gap-1.5 max-md:flex-row">
      {LISTS.map((list) => {
        const Icon = ICONS[list]
        const count = counts[list] ?? 0
        return (
          <Button
            key={list}
            variant="ghost"
            size="icon"
            className="relative size-(--tap) flex-none rounded-lg border border-transparent text-muted-foreground aria-[current=true]:border-line-strong aria-[current=true]:bg-raise aria-[current=true]:text-foreground"
            aria-current={current === list}
            aria-label={`${LIST_NAMES[list]}${count > 0 ? `, ${count} new` : ''}`}
            title={LIST_NAMES[list]}
            onClick={() => onGo(list)}
          >
            <Icon />
            {count > 0 && <span className="list-count pointer-events-none absolute top-0 right-0 min-w-3.5 rounded-full bg-primary px-1 font-sans text-[9px] leading-3.5 font-semibold text-primary-foreground" aria-hidden>{many(count)}</span>}
          </Button>
        )
      })}
    </div>
  )
}
