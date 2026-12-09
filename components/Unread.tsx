'use client'

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Bell, BellOff } from 'lucide-react'
import { read, write } from '@/lib/client'
import { channelMarks, firstUnread, hasNews, newer, notifying, titled, toMark, totals, type ChannelUnread, type MarkAsk, type Reads, type ThreadUnread } from '@/lib/reads'
import type { Snapshot } from '@/lib/snapshot'
import { plain } from '@/lib/text'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { toast } from '@/components/ui/toast'
import { whoIsId } from './bits'

/** Whether the person is looking: the tab is shown and has the focus. Nothing is marked read otherwise. */
const looking = (): boolean => document.visibilityState === 'visible' && document.hasFocus()

const markKey = (ask: MarkAsk): [string, number] => ('channel' in ask ? [`c:${ask.channel}`, ask.root] : [`t:${ask.thread}`, ask.reply])

/**
 * What is new to you, kept in step with the page: read again whenever the page reads the board, and marked
 * as what is on screen is seen. What a mark clears stays shown until you leave: the threads that were new in
 * the list you are looking at, and the "New" line in the thread you opened.
 */
export function useUnread(snapshot: Snapshot | null, options: { open: (channel: string, thread: number) => void }) {
  const [reads, setReads] = useState<Reads | null>(null)
  const held = useRef<Reads | null>(null)
  const take = useCallback((next: Reads) => {
    if (!newer(next, held.current)) return
    held.current = next
    setReads(next)
  }, [])

  // Read again each time the page has read the board: the feed's news, a write, another view.
  const cursor = snapshot?.cursor ?? null
  useEffect(() => {
    if (cursor !== null) read<Reads>('/api/reads').then(take, () => {})
  }, [cursor, take])

  const [here, setHere] = useState(false)
  const away = useRef(false)
  useEffect(() => {
    const look = () => {
      const now = looking()
      if (!now) away.current = true
      setHere(now)
    }
    look()
    addEventListener('focus', look)
    addEventListener('blur', look)
    document.addEventListener('visibilitychange', look)
    return () => {
      removeEventListener('focus', look)
      removeEventListener('blur', look)
      document.removeEventListener('visibilitychange', look)
    }
  }, [])

  const open = snapshot?.open ?? null
  const openId = open?.message.id ?? null
  const channel = snapshot?.channel ?? null
  const board = snapshot?.tasks != null
  // Where "new" started in the open thread, as it was when it was opened, or when you came back to it.
  const [entry, setEntry] = useState<{ thread: number | null; after: number | null }>({ thread: null, after: null })
  // The threads a mark cleared in the list on screen: still shown as new until you leave it.
  const [kept, setKept] = useState<{ view: string; threads: Record<string, ThreadUnread> }>({ view: '', threads: {} })
  const view = `${channel ?? ''}#${openId ?? ''}#${board}`

  const sent = useRef(new Map<string, number>())
  // The marks you just moved back, by "Mark unread": not taken again while you stay where you asked it. Once you
  // leave, they are free, and looking there again marks it read as any look does.
  const hold = useRef<{ view: string; keys: string[] } | null>(null)
  useEffect(() => {
    if (!snapshot || !reads) return
    if (hold.current && hold.current.view !== view) {
      for (const key of hold.current.keys) sent.current.delete(key)
      hold.current = null
    }
    if (openId === null && entry.thread !== null) setEntry({ thread: null, after: null })
    if (openId !== null && (entry.thread !== openId || (away.current && entry.after === null))) {
      const after = reads.threads[openId]?.after ?? null
      if (entry.thread !== openId || after !== null) setEntry({ thread: openId, after })
    }
    if (!here) return
    away.current = false
    const ask = toMark({ channel, board, threads: snapshot.threads, open }, reads)
    if (!ask) return
    const [key, id] = markKey(ask)
    if (hold.current?.keys.includes(key) || (sent.current.get(key) ?? 0) >= id) return
    sent.current.set(key, id)
    if ('channel' in ask) {
      const cleared = Object.fromEntries(snapshot.threads.flatMap((thread) => (reads.threads[thread.message.id]?.root ? [[thread.message.id, reads.threads[thread.message.id]!]] : [])))
      setKept((now) => ({ view, threads: { ...(now.view === view ? now.threads : {}), ...cleared } }))
    }
    write<Reads>('/api/reads', ask).then(take, () => {
      if (sent.current.get(key) === id) sent.current.delete(key)
    })
  }, [snapshot, reads, here, openId, channel, board, open, entry, view, take])

  // The tab says what is new: `(2) ` for two mentions of you, `* ` for anything else.
  const counts = reads ? totals(reads) : { unread: 0, mentions: 0 }
  useEffect(() => {
    document.title = titled(document.title, counts)
  }, [counts.unread, counts.mentions])

  // A mention while the tab is hidden raises a notification, once, if you asked for them.
  const bell = useBell()
  const raised = useRef<number | null>(null)
  const opener = useRef(options.open)
  opener.current = options.open
  const members = snapshot?.members
  useEffect(() => {
    if (!reads) return
    if (raised.current === null) raised.current = reads.cursor
    const step = notifying(reads.mentions, raised.current, document.visibilityState === 'hidden')
    raised.current = step.raised
    if (!bell.on || typeof Notification === 'undefined' || Notification.permission !== 'granted') return
    for (const mention of step.show) {
      const who = whoIsId(mention.by, members ?? []).name
      const text = plain(mention.text, (id) => whoIsId(id, members ?? []).name).replace(/\s+/g, ' ').trim()
      try {
        const note = new Notification(`${who} mentioned you in #${mention.channel}`, { body: text.length > 140 ? `${text.slice(0, 139)}…` : text, tag: `parade-${mention.id}` })
        note.onclick = () => {
          focus()
          opener.current(mention.channel, mention.thread)
          note.close()
        }
      } catch {
        // A browser that takes notifications only from a service worker: the title still says it.
      }
    }
  }, [reads, bell.on, members])

  const shown = kept.view === view ? kept.threads : {}
  return {
    reads,
    /** What is new in a channel. */
    channel: (path: string): ChannelUnread | undefined => reads?.channels[path],
    /** Whether anything is new in a channel, for stepping to the next one that has news. */
    news: (path: string): boolean => hasNews(reads, path),
    /** Takes a whole channel as read, as far as what was counted: its list, and the threads on screen. */
    markChannel: (path: string, threads: number[]) => {
      if (!reads) return
      // Taken as seen on purpose: the rows a look had cleared stop saying "new" too.
      setKept({ view: '', threads: {} })
      for (const ask of channelMarks(reads, path, threads)) write<Reads>('/api/reads', ask).then(take, () => {})
    },
    /**
     * Moves your mark back to just before a message, so it and what follows are new again: a reply's thread, or a
     * first message's channel and thread. Held where you are until you leave, and the "New" line drawn before it.
     */
    markUnread: (message: { id: number; channel: string; thread: number; re: number | null }) => {
      const keys = message.re === null ? [`c:${message.channel}`, `t:${message.thread}`] : [`t:${message.thread}`]
      hold.current = { view, keys: [...new Set([...(hold.current?.view === view ? hold.current.keys : []), ...keys])] }
      write<Reads>('/api/reads', { unread: message.id }).then(
        (next) => {
          take(next)
          if (openId === message.thread) setEntry({ thread: openId, after: message.id - 1 })
          toast('Marked unread', { description: 'It stays new until you come back to it.' })
        },
        (error: Error) => {
          hold.current = null
          toast(error.message, { type: 'error' })
        },
      )
    },
    /** What is new in a thread, for its row in the list. */
    thread: (id: number): ThreadUnread | undefined => {
      const now = reads?.threads[id]
      const then = shown[id]
      return now && then ? { ...now, root: true, mentions: Math.max(now.mentions, then.mentions) } : (now ?? then)
    },
    /** Whether to notify of mentions, and the switch for it. */
    bell,
    /** The reply the "New" line goes before, in the open thread. */
    divider: open && snapshot && entry.thread === openId ? firstUnread(open.replies, entry.after, snapshot.me.id) : null,
  }
}

const NOTIFY = 'parade-notify'

/** The choice to be notified, kept in this browser. Asking the browser's leave happens on the click itself. */
function useBell() {
  const [on, setOn] = useState(false)
  useEffect(() => {
    try {
      setOn(localStorage.getItem(NOTIFY) === '1' && typeof Notification !== 'undefined' && Notification.permission === 'granted')
    } catch {
      // No storage here: the bell starts off.
    }
  }, [])
  const keep = (value: boolean) => {
    setOn(value)
    try {
      localStorage.setItem(NOTIFY, value ? '1' : '0')
    } catch {
      // Not kept past this page; it still works here.
    }
  }
  const toggle = () => {
    if (on) return keep(false)
    if (typeof Notification === 'undefined') return void toast('This browser can\'t notify from here', { type: 'error', description: 'Notifications need https, or this machine\'s own address.' })
    if (Notification.permission === 'denied') return void toast('Notifications are blocked for parade', { type: 'error', description: 'Allow them in the browser\'s settings for this site, then turn the bell on.' })
    void Notification.requestPermission().then(
      (said) => (said === 'granted' ? keep(true) : void toast('Notifications weren\'t allowed', { type: 'error', description: 'The bell stays off.' })),
      () => void toast('This browser can\'t notify from here', { type: 'error' }),
    )
  }
  return { on, toggle }
}

/** The bell: notify me when a message mentions me while this tab is hidden. */
export function UnreadBell({ on, toggle }: { on: boolean; toggle: () => void }) {
  const label = on ? 'Notifying you of mentions while this tab is hidden' : 'Notify me of mentions while this tab is hidden'
  return (
    <Button variant="ghost" size="icon" className={cn('rounded-full text-muted-foreground', on && 'text-foreground')} aria-pressed={on} aria-label={label} title={label} onClick={toggle}>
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
      {unread.mentions > 0 && <span className="unread-mentions min-w-4 rounded-full bg-primary px-1.5 text-center font-sans text-[11px] leading-4 font-semibold tracking-normal text-primary-foreground">@{unread.mentions > 1 ? many(unread.mentions) : ''}</span>}
      {count > 0 && <span className="unread-count min-w-4 rounded-full bg-line-strong px-1.5 text-center font-sans text-[11px] leading-4 font-semibold tracking-normal text-foreground">{many(count)}</span>}
    </span>
  )
}

/** A thread's row in the list, with what is new in it since you last opened it. */
export function UnreadCount({ unread, children }: { unread: ThreadUnread | undefined; children: ReactNode }) {
  const replies = unread?.replies ?? 0
  const text = !unread ? '' : unread.root ? (replies ? `new · ${replies} ${replies === 1 ? 'reply' : 'replies'}` : 'new') : `${many(replies)} new ${replies === 1 ? 'reply' : 'replies'}`
  return (
    <div className="relative" data-unread={unread ? '' : undefined}>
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
        <div className="unread-new mx-2.5 my-1 flex items-center gap-2 text-xs font-medium text-primary" role="separator" aria-label="New">
          <span className="h-px flex-1 bg-primary/50" />
          New
        </div>
      )}
      {children}
    </>
  )
}
