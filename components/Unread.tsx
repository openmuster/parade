'use client'

import { Marker } from '@keystoneui/react/marker'
import { type ReactNode } from 'react'
import { Bell, BellOff } from 'lucide-react'
import { type ChannelUnread, type ThreadUnread } from '@/lib/reads'
import { cn } from '@/lib/utils'
import { Badge } from '@keystoneui/react/badge'
import { Button } from '@keystoneui/react/button'

/** Whether the person is looking: the tab is shown and has the focus. Nothing is marked read otherwise. */

/** The bell: notify me when a message mentions me while this tab is hidden. */
export function UnreadBell({ on, toggle }: { on: boolean; toggle: () => void }) {
  const label = on ? 'Notifying you of mentions while this tab is hidden' : 'Notify me of mentions while this tab is hidden'
  return (
    <Button variant="ghost" size="icon-sm" className={cn('text-muted-foreground', on && 'text-foreground')} aria-pressed={on} aria-label={label} title={label} onClick={toggle}>
      {on ? <Bell /> : <BellOff />}
    </Button>
  )
}

const many = (count: number): string => (count > 99 ? '99+' : String(count))

/** A channel's news in words, for its button's name: `, 3 new, 1 mention of you`. */
export function unreadLabel(unread: ChannelUnread | undefined): string {
  if (!unread) return ''
  const count = unread.threads + unread.replies
  const parts = [count > 0 ? `${count} new` : '', unread.mentions > 0 ? `${unread.mentions} ${unread.mentions === 1 ? 'mention' : 'mentions'} of you` : ''].filter(Boolean)
  return parts.length ? `, ${parts.join(', ')}` : ''
}

/** On a channel's button: how much is new there, and `@` with how many mention you. */
export function UnreadBadge({ unread }: { unread: ChannelUnread | undefined }) {
  const count = unread ? unread.threads + unread.replies : 0
  if (!unread || (count === 0 && unread.mentions === 0)) return null
  // At the end of the channel's line in the rail: how much is new, and a mark when some of it names you.
  return (
    <span className="pointer-events-none ml-auto flex flex-none items-center gap-1" aria-hidden>
      {unread.mentions > 0 && <Badge size="sm" className="unread-mentions tracking-normal">@{unread.mentions > 1 ? many(unread.mentions) : ''}</Badge>}
      {count > 0 && <Badge variant="secondary" size="sm" className="unread-count tracking-normal text-foreground">{many(count)}</Badge>}
    </span>
  )
}

/** A thread's row in the list, with what is new in it since you last opened it. */
export function UnreadCount({ unread, children }: { unread: ThreadUnread | undefined; children: ReactNode }) {
  const replies = unread?.replies ?? 0
  const text = !unread ? '' : unread.root ? (replies ? `new · ${replies} ${replies === 1 ? 'reply' : 'replies'}` : 'new') : `${many(replies)} new ${replies === 1 ? 'reply' : 'replies'}`
  return (
    <div className="group/unread relative" data-unread={unread ? '' : undefined}>
      {children}
      {unread && (
        <span className={cn('unread pointer-events-none absolute top-2.5 right-2.5 rounded-full px-2 py-px text-xs font-medium', unread.mentions ? 'bg-primary text-primary-foreground' : 'bg-primary/15 text-primary')}>
          {unread.mentions ? '@ ' : ''}{text}
        </span>
      )}
    </div>
  )
}

/** A reply in the open thread, with the "New" line before it when it is the first one you haven't seen. */
export function UnreadDivider({ show, children }: { show: boolean; children: ReactNode }) {
  return (
    <>
      {show && (
        <Marker variant="separator" className="unread-new w-auto px-2.5 py-1 text-xs font-medium text-info before:bg-info/40 after:bg-info/40" role="separator" aria-label="New">
          New
        </Marker>
      )}
      {children}
    </>
  )
}
