'use client'

import { useLayoutEffect, useRef, useState } from 'react'
import { clampSplit, SIDE_MIN, splitTrack, stepSplit } from '@/lib/split'
import { cn } from '@/lib/utils'
import { type SetSplit } from '@/hooks/use-split'

type Sides = { thread: number; room: number }

/**
 * The handle between the thread and the pane, in the gap between them. It is drawn between the two in the
 * page and measures them: the thread is the element before it, the pane the one after. Dragged with a
 * pointer, or moved with the arrow keys (Home and End go as far as a side allows); a double-click puts the
 * page's own proportions back. Not on a phone, where one pane shows at a time.
 *
 * `<main>` is its containing block (it is `relative`) and the pane's grid cell its area, so it sits just
 * left of the pane, whatever the columns are. Nothing animates the columns: a drag moves them as the
 * pointer does. A drag writes the thread's column on `<main>` itself, once a frame, and tells the page once, when
 * it is let go: the page is not drawn again for every move of the pointer.
 */
export function Resizer({ onChange, label }: { onChange: SetSplit; label: string }) {
  const self = useRef<HTMLDivElement>(null)
  const [sides, setSides] = useState<Sides>({ thread: 0, room: 0 })
  const drag = useRef<{ x: number; from: number; room: number; at: number; main: HTMLElement; was: string; frame: number } | null>(null)
  const [dragging, setDragging] = useState(false)

  // Gone mid-drag (Escape closed the thread): the page never heard of the drag, so its column goes back as it was.
  useLayoutEffect(() => () => {
    const now = drag.current
    if (!now) return
    cancelAnimationFrame(now.frame)
    now.main.style.setProperty('--thread', now.was || null)
  }, [])

  const measure = (): Sides | null => {
    const before = self.current?.previousElementSibling
    const after = self.current?.nextElementSibling
    if (!before || !after) return null
    const thread = Math.round(before.getBoundingClientRect().width)
    return { thread, room: thread + Math.round(after.getBoundingClientRect().width) }
  }

  useLayoutEffect(() => {
    const before = self.current?.previousElementSibling
    const after = self.current?.nextElementSibling
    if (!before || !after) return
    const update = () => {
      const now = measure()
      if (now) setSides((was) => (was.thread === now.thread && was.room === now.room ? was : now))
    }
    update()
    const watch = new ResizeObserver(update)
    watch.observe(before)
    watch.observe(after)
    return () => watch.disconnect()
  }, [])

  const letGo = () => {
    const now = drag.current
    if (!now) return
    drag.current = null
    cancelAnimationFrame(now.frame)
    setDragging(false)
    if (now.at !== now.from) onChange(now.at, true)
    // Back where it started: the column the page had before the drag.
    else now.main.style.setProperty('--thread', now.was || null)
  }

  return (
      <div
        ref={self}
        role="separator"
        aria-orientation="vertical"
        aria-label={label}
        aria-valuenow={sides.thread}
        // Beside the thread the channel may be held narrower than a side's minimum: the range still holds where it is.
        aria-valuemin={Math.min(SIDE_MIN, sides.thread)}
        aria-valuemax={Math.max(SIDE_MIN, sides.thread, sides.room - SIDE_MIN)}
        tabIndex={0}
        title="Drag to resize. Double-click to reset."
        data-dragging={dragging ? '' : undefined}
        className={cn(
          'resizer absolute inset-y-0 -left-2.5 z-10 w-2.5 cursor-col-resize touch-none [grid-area:1/3/2/4] max-md:hidden',
          // A finger gets a wider strip to take hold of than the 10px a pointer needs.
          'pointer-coarse:before:absolute pointer-coarse:before:inset-y-0 pointer-coarse:before:-inset-x-4',
          'after:absolute after:inset-y-6 after:left-1/2 after:w-0.5 after:-translate-x-1/2 after:rounded-full after:transition-colors after:duration-150',
          'hover:after:bg-line-strong focus-visible:outline-none focus-visible:after:bg-primary data-dragging:after:bg-primary',
        )}
        onPointerDown={(event) => {
          if (event.button !== 0) return
          const now = measure()
          const main = self.current?.parentElement
          if (!now || !main) return
          // No text selection while dragging, and the pointer stays with the handle over the preview's frame.
          event.preventDefault()
          event.currentTarget.setPointerCapture(event.pointerId)
          drag.current = { x: event.clientX, from: now.thread, room: now.room, at: now.thread, main, was: main.style.getPropertyValue('--thread'), frame: 0 }
          setDragging(true)
        }}
        onPointerMove={(event) => {
          const now = drag.current
          if (!now) return
          const at = clampSplit(now.from + event.clientX - now.x, now.room)
          if (at === now.at) return
          now.at = at
          cancelAnimationFrame(now.frame)
          now.frame = requestAnimationFrame(() => now.main.style.setProperty('--thread', splitTrack(at)))
        }}
        onPointerUp={letGo}
        onPointerCancel={letGo}
        onLostPointerCapture={letGo}
        onDoubleClick={() => onChange(null)}
        onKeyDown={(event) => {
          // A key with a modifier is someone else's: Alt+Left is the browser's Back.
          if (event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return
          const now = measure()
          const at = now && stepSplit(now.thread, event.key, now.room)
          if (at == null) return
          event.preventDefault()
          onChange(at)
        }}
      >
        {/* While dragging, a cover over the page: the cursor stays a resize cursor, and the preview's frame can't take the pointer. */}
        {dragging && <div className="fixed inset-0 z-50 cursor-col-resize" aria-hidden />}
      </div>
  )
}
