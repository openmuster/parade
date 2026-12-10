'use client'

import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { commandFor, isTyping, onMac, SHORTCUTS, step, stillOpen, strokeLabel, withNews, WRITING, type Command } from '@/lib/keys'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'

// By role, as ui-sdk's popups carry one; a native dialog, or anything modal, too.
const POPUP = '[role=dialog], [role=alertdialog], [role=menu], dialog[open], [aria-modal=true]'

/** Whether a dialog, an alert or a menu is open, or the key was pressed in one: it has the keys until it starts to close. */
const covered = (target: EventTarget | null): boolean => {
  const own = target instanceof Element ? target.closest(POPUP) : null
  return (own !== null && stillOpen(own)) || [...document.querySelectorAll(POPUP)].some(stillOpen)
}

/**
 * The places F6 moves between, in the page's order: the rail of channels, the channel's list, and the thread's
 * drawer or the pane beside it. Whichever are shown: on a phone only one is.
 */
const AREAS = 'nav[aria-label="Channels and who is here"], section.stream, aside.drawer, section.pane'
const FOCUSABLE = 'a[href], button:not([disabled]), [tabindex="0"]'
const shown = (el: Element): boolean => el.getClientRects().length > 0

function moveArea(by: 1 | -1) {
  const areas = [...document.querySelectorAll<HTMLElement>(AREAS)].filter(shown)
  const here = areas.findIndex((area) => area.contains(document.activeElement))
  for (let tries = 1; tries <= areas.length; tries++) {
    const area = areas[(here + by * tries + areas.length * 2) % areas.length]
    const target = [...(area?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])].find(shown)
    if (target) return target.focus()
  }
}

/** What the keys act on: the page's state, read when a key is pressed, never when the listener was added. */
export type KeyActions = {
  channels: string[]
  channel: string | null
  thread: boolean
  openChannel: (path: string) => void
  closeThread: () => void
  /** On a phone, the preview or canvas back to the thread. */
  closePane: () => void
  /** Whether a channel has anything new in it. */
  news: (path: string) => boolean
  /** Takes the channel on screen as read. */
  markRead: () => void
}

/**
 * The page's keyboard: one listener on the window, carrying out what lib/keys.ts maps a press to. A press
 * something on the page already handled (the composer's list of people, a card being moved) is left alone.
 * Holds whether the palette and the sheet are open, since keys open them.
 */
export function useKeys(actions: KeyActions) {
  const [palette, showPalette] = useState(false)
  const [sheet, showSheet] = useState(false)
  // What had the focus when a key opened the palette or the sheet, to give it back when it closes. ui-sdk does
  // that for a dialog with a trigger; one a key opened, with no trigger, closed leaving the focus on the page.
  const opener = useRef<HTMLElement | null>(null)
  const opening = (show: (open: boolean) => void) => {
    const el = document.activeElement
    opener.current = el instanceof HTMLElement && el !== document.body ? el : null
    show(true)
  }
  const closing = (show: (open: boolean) => void) => (open: boolean) => {
    show(open)
    const el = opener.current
    if (open || !el) return
    opener.current = null
    // After the dialog has let go, and only if the focus is lost: on the page itself, or still in the closing
    // dialog (inert as it leaves, before the browser moves the focus off it). A choice that put it somewhere keeps it there.
    requestAnimationFrame(() => {
      const now = document.activeElement
      const lost = !now || now === document.body || now.closest('[inert]') !== null || now.closest(POPUP) !== null
      if (lost && el.isConnected && !el.closest('[inert]')) el.focus({ preventScroll: true })
    })
  }
  const now = useRef(actions)
  now.current = actions
  const run = useRef<(command: Command) => void>(() => {})
  run.current = (command) => {
    const { channels, channel, thread, openChannel, closeThread, closePane, news, markRead } = now.current
    switch (command) {
      case 'palette':
        return opening(showPalette)
      case 'sheet':
        return opening(showSheet)
      case 'channel-back':
      case 'channel-next': {
        const to = step(channels, channel, command === 'channel-next' ? 1 : -1)
        if (to && to !== channel) openChannel(to)
        return
      }
      case 'unread-back':
      case 'unread-next': {
        const to = step(withNews(channels, channel, news), channel, command === 'unread-next' ? 1 : -1)
        if (to && to !== channel) openChannel(to)
        return
      }
      case 'mark-read':
        return markRead()
      case 'close':
        return thread ? closeThread() : closePane()
      case 'close-thread':
        // Not while its composer holds files, attached or on their way: they would go with it.
        if (document.querySelector('aside.drawer [data-holding]')) return
        return closeThread()
      case 'back':
        return history.back()
      case 'forward':
        return history.forward()
      case 'area-next':
      case 'area-back':
        return moveArea(command === 'area-next' ? 1 : -1)
    }
  }
  useEffect(() => {
    const mac = onMac()
    const listen = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return
      const command = commandFor(
        { key: event.key, meta: event.metaKey, ctrl: event.ctrlKey, alt: event.altKey, shift: event.shiftKey },
        { mac, typing: isTyping(event.target), covered: covered(event.target), inThread: now.current.thread && !!document.activeElement?.closest('aside.drawer') },
      )
      if (!command) return
      event.preventDefault()
      run.current(command)
    }
    addEventListener('keydown', listen)
    return () => removeEventListener('keydown', listen)
  }, [])
  return { palette, setPalette: closing(showPalette), sheet, setSheet: closing(showSheet) }
}

/** The sheet of shortcuts: what works, as lib/keys.ts maps it, in this computer's own keys. */
export function KeySheet(props: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const mac = useMemo(() => (typeof navigator === 'undefined' ? true : onMac()), [])
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Keyboard shortcuts</DialogTitle>
          <DialogDescription>In a text box only {mac ? '⌘K and ⌘/' : 'Ctrl+K and Ctrl+/'} work, and Escape in a thread: every other key there is yours.</DialogDescription>
        </DialogHeader>
        {[...SHORTCUTS, WRITING].map((group) => (
          <section key={group.title} className="grid gap-1.5">
            <h3 className="text-xs font-medium text-muted-foreground">{group.title}</h3>
            <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1.5">
              {group.rows.map((row) => (
                <Fragment key={row.what}>
                  <dt>{row.what}</dt>
                  <dd className="flex gap-1">
                    {row.strokes.map((stroke) => (
                      <kbd key={strokeLabel(stroke, mac)} className="rounded border bg-muted px-1.5 font-mono text-xs leading-5">{strokeLabel(stroke, mac)}</kbd>
                    ))}
                  </dd>
                </Fragment>
              ))}
            </dl>
          </section>
        ))}
      </DialogContent>
    </Dialog>
  )
}
