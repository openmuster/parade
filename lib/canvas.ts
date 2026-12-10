// The canvas in the pane: where it is panned to and how far it is zoomed, and how a zoom moves it. Pure, so the
// arithmetic is tested plainly and components/Pane.tsx only carries it out.

/** The canvas's offset in the pane, in pixels, and its zoom. */
export type View = { x: number; y: number; zoom: number }

const MIN = 0.3
const MAX = 2.5

/**
 * The view zoomed by `factor` about `at` (a point in the pane, in pixels): what is under the pointer stays under
 * it, as in any map. At a limit the view stays as it was.
 */
export function zoomAt(view: View, factor: number, at: { x: number; y: number }): View {
  const zoom = Math.min(MAX, Math.max(MIN, view.zoom * factor))
  if (zoom === view.zoom) return view
  const k = zoom / view.zoom
  return { zoom, x: at.x - (at.x - view.x) * k, y: at.y - (at.y - view.y) * k }
}

/**
 * How much one wheel event zooms. A trackpad pinch sends many small deltas and a mouse wheel a few large ones;
 * each is followed in proportion, with a mouse's big notch held to one step.
 */
export const wheelFactor = (deltaY: number): number => Math.exp(-Math.min(10, Math.max(-10, deltaY)) * 0.01)

/** A wheel event's delta in pixels: some mice count lines (deltaMode 1) or pages (deltaMode 2), not pixels. */
export const wheelPixels = (delta: number, mode: number, page: number): number => (mode === 1 ? delta * 16 : mode === 2 ? delta * page : delta)
