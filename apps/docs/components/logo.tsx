import { INK, MARK_SMALL, squares } from '../../../lib/mark'

/**
 * parade's mark, read from the drawing the app, its favicon and its icon use (`lib/mark.ts` at the root).
 * The small drawing is 12 squares, so it is only shown at whole multiples of that (12, 24) and every
 * square stays square.
 */
export function Mark({ size = 24, className }: { size?: number; className?: string }) {
  const side = MARK_SMALL.length
  return (
    <svg width={size} height={size} viewBox={`0 0 ${side} ${side}`} shapeRendering="crispEdges" className={className} aria-hidden="true">
      {squares(MARK_SMALL).map((square) => (
        <rect key={`${square.x},${square.y}`} x={square.x} y={square.y} width={1} height={1} fill={INK[square.ink]} />
      ))}
    </svg>
  )
}

export function Logo({ className }: { className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2 font-semibold tracking-tight ${className ?? ''}`}>
      <Mark />
      parade
    </span>
  )
}
