'use client'

import { cn } from '@/lib/utils'
import { markerVariants } from '@keystoneui/react/marker'

import { CalendarDays, ChevronDown } from 'lucide-react'
import { dayBreaks, dayLabel } from '@/lib/days'
import { PRESETS, type Preset } from '@/lib/jump'
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@keystoneui/react/dropdown-menu'

/** The reader's time zone, as their browser says. */
export const zone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone

/** The indices of a list, in the order it is drawn, where a day's divider goes before the message. */
export const dayStarts = (messages: readonly { at: string }[]): Set<number> => new Set(dayBreaks(messages, zone()))

/** What a divider in a channel's list offers: go to a day it names, or choose one. */
export type DayJump = { preset: (preset: Preset) => void; choose: (at: string) => void }

/**
 * A line across the list where the day moves on, named "Today", "Yesterday", or the date in the reader's
 * locale. A separator is named by its label, not its text, so the name is said both ways. In a channel's
 * list the name is a button too, for jumping to a date: beside the separator, not in it, since a separator's
 * insides are not read as controls.
 */
export function DayDivider({ at, jump }: { at: string; jump?: DayJump }) {
  const label = dayLabel(at, { now: Date.now(), timeZone: zone() })
  // Keystone's separator marker (chat-01's day line), drawn here so the divider keeps its own slot.
  const day = cn(markerVariants({ variant: 'separator' }), 'day w-auto px-2.5 py-2 text-xs font-medium')
  if (!jump)
    return (
      <div className={day} role="separator" aria-label={label} data-slot="day-divider">
        <time dateTime={at}>{label}</time>
      </div>
    )
  return (
    <div className={cn(day, 'before:hidden after:hidden')} data-slot="day-divider">
      <span className="h-px flex-1 bg-border" role="separator" aria-label={label} />
      <DayMenu at={at} label={label} jump={jump} />
      <span className="h-px flex-1 bg-border" />
    </div>
  )
}

function DayMenu({ at, label, jump }: { at: string; label: string; jump: DayJump }) {
  // Whatever is chosen takes the focus on: to the date box, or to the thread the jump lands on. Not back to
  // this button, which the jump scrolls away from.
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 outline-none hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring/50 aria-expanded:text-foreground"
        aria-label={`${label}: jump to a date`}
      >
        <time dateTime={at}>{label}</time>
        <ChevronDown className="size-3" aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="center" className="w-44" finalFocus={false}>
        <DropdownMenuGroup>
          {PRESETS.map(({ preset, name }) => (
            <DropdownMenuItem key={preset} onClick={() => jump.preset(preset)}>{name}</DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => jump.choose(at)}><CalendarDays /> Choose a date…</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
