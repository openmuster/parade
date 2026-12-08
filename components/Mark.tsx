import { INK, MARK_SMALL, squares } from '@/lib/mark'

/** parade's mark, drawn from the same squares as the icon. At this size it is the small drawing, on no ground. */
export function Mark({ size = 24 }: { size?: number }) {
  const side = MARK_SMALL.length
  return (
    <svg width={size} height={size} viewBox={`0 0 ${side} ${side}`} shapeRendering="crispEdges" role="img" aria-label="parade">
      {squares(MARK_SMALL).map((square) => (
        <rect key={`${square.x},${square.y}`} x={square.x} y={square.y} width={1} height={1} fill={INK[square.ink]} />
      ))}
    </svg>
  )
}
