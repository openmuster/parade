'use client'

import { useLayoutEffect, useRef, type RefObject } from 'react'

type Point = { x: number; y: number }

/** Where each `[data-flip-id]` in the container sits, against its content, scrolled or not. */
function measure(container: HTMLElement): Map<string, Point> {
  const box = container.getBoundingClientRect()
  const map = new Map<string, Point>()
  container.querySelectorAll<HTMLElement>('[data-flip-id]').forEach((el) => {
    const rect = el.getBoundingClientRect()
    map.set(el.dataset.flipId!, { x: rect.left - box.left + container.scrollLeft, y: rect.top - box.top + container.scrollTop })
  })
  return map
}

const EASE = 'cubic-bezier(0.23, 1, 0.32, 1)'

/**
 * FLIP for a board: whenever `key` changes, each `[data-flip-id]` in `ref` glides from where it was to where it is
 * now, and one newly shown fades in, so a moved card doesn't jump. `from` names one card's start in the viewport
 * instead: where a drag dropped it. Under reduced motion nothing moves but the card.
 */
export function useFlip(ref: RefObject<HTMLElement | null>, key: unknown, from?: RefObject<{ id: string; left: number; top: number } | null>): void {
  const before = useRef<Map<string, Point> | null>(null)
  useLayoutEffect(() => {
    const container = ref.current
    if (!container) return
    const next = measure(container)
    const was = before.current
    before.current = next
    const dropped = from?.current ?? null
    if (from) from.current = null
    if (!was || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const box = container.getBoundingClientRect()
    if (dropped) was.set(dropped.id, { x: dropped.left - box.left + container.scrollLeft, y: dropped.top - box.top + container.scrollTop })
    container.querySelectorAll<HTMLElement>('[data-flip-id]').forEach((el) => {
      const at = was.get(el.dataset.flipId!)
      const now = next.get(el.dataset.flipId!)!
      if (!at) {
        el.animate([{ opacity: 0, transform: 'translateY(4px)' }, { opacity: 1, transform: 'none' }], { duration: 180, easing: EASE })
        return
      }
      const dx = at.x - now.x
      const dy = at.y - now.y
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return
      el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: 250, easing: EASE })
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs when what is on the board changes
  }, [key])
}
