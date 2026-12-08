// Where the thread side ends and the preview side begins, on a screen wide enough for both. Pure, so the
// handle in components/Resizer.tsx and its tests ask the same questions.

/** The narrowest either side may be made, in pixels: the thread keeps its composer usable, the pane its bar. */
export const SIDE_MIN = 320
/** How far one arrow key moves the handle. */
export const STEP = 16
/** The page's gap between panels (`gap-2.5` on `<main>`), which the handle sits in. */
export const GAP = 10
/** Where the thread's width is kept, in this browser only. */
export const SPLIT_KEY = 'parade.split'

/**
 * The thread side's width, held between both minimums. `room` is the width the two sides share (the thread
 * and the pane, without the gap between them). Too little room for both minimums keeps the thread's.
 */
export function clampSplit(width: number, room: number): number {
  const most = Math.max(SIDE_MIN, room - SIDE_MIN)
  return Math.round(Math.min(most, Math.max(SIDE_MIN, width)))
}

/**
 * Where a key moves the handle, or null for a key it doesn't take. The handle follows the arrow: right
 * widens the thread, left widens the pane. Home and End go as far as each side allows.
 */
export function stepSplit(width: number, key: string, room: number): number | null {
  switch (key) {
    case 'ArrowRight':
      return clampSplit(width + STEP, room)
    case 'ArrowLeft':
      return clampSplit(width - STEP, room)
    case 'Home':
      return clampSplit(SIDE_MIN, room)
    case 'End':
      return clampSplit(Infinity, room)
    default:
      return null
  }
}

/** A kept width, or null for none or anything that isn't one (a value from an older page, or edited by hand). */
export function readSplit(kept: string | null): number | null {
  const width = Number(kept)
  return kept !== null && Number.isFinite(width) && width >= SIDE_MIN ? Math.round(width) : null
}

/**
 * The thread's column, as `<main>` reads it from `--thread`. The browser holds it between the minimums
 * again at every width (100% is `<main>`'s own, less the rail and both gaps), so a width kept on a wide
 * screen never crushes the pane on a narrow one.
 */
export const splitTrack = (width: number): string => `clamp(${SIDE_MIN}px, ${width}px, 100% - var(--rail) - ${2 * GAP + SIDE_MIN}px)`
