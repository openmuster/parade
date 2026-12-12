'use client'

import type { ComponentProps } from 'react'
import { Badge } from '@keystoneui/react/badge'
import { Toggle } from '@keystoneui/react/toggle'
import { cn } from '@keystoneui/react/utils'

/** How a task's state reads, in Keystone's tones: done is good news, stuck work needs someone, the rest is quiet. */
const TONES: Record<string, ComponentProps<typeof Badge>['variant']> = {
  completed: 'success',
  blocked: 'warning',
  failed: 'warning',
  claimed: 'secondary',
  ready: 'secondary',
}

/**
 * parade's chip: a quiet fact under a message or on a card (its replies, a file, a task's state). A task's state,
 * given as `data-state`, sets its tone. Its text is a `<span>`, cut short with "…" when it doesn't fit. Not for a
 * count that changes (Keystone's `Badge size="sm"`) or anything pressed (`ChipToggle`, a pill `Button`); its colour
 * is a Keystone variant, never a class.
 */
export function Chip({ className, ...props }: ComponentProps<typeof Badge> & { 'data-state'?: string }) {
  const state = props['data-state']
  return <Badge variant={(state && TONES[state]) || 'outline'} className={cn('h-auto min-h-5 max-w-full gap-1.5 px-2 py-0.5 tabular-nums [&>span]:truncate', className)} {...props} />
}

/** Says a name is an agent's, beside it wherever an agent is named. Not for any other label. */
export function AgentTag({ className, ...props }: ComponentProps<typeof Badge>) {
  return <Badge variant="secondary" size="sm" className={cn('h-4 rounded px-1 text-[10px] font-medium tracking-[0.08em] text-muted-foreground uppercase', className)} {...props}>{props.children ?? 'Agent'}</Badge>
}

/** A reaction that can be pressed: yours, pressed; someone else's, to add yours. Not for a setting or a filter. */
export function ChipToggle({ className, ...props }: ComponentProps<typeof Toggle>) {
  return <Toggle variant="outline" size="sm" className={cn('h-6 min-w-0 gap-1.5 rounded-full px-2 text-xs font-normal tabular-nums', className)} {...props} />
}
