// parade's mark: a pennant on a pole, with a line of marchers under it. Drawn on a grid, by hand, the way
// the first Macintosh icons were: every square is on or off, and shade is a checkerboard, not a blend.
// One drawing serves the page (components/Mark.tsx), the favicon and the app icon (scripts/icon.ts).

/** The colours a square may be. `.` in a drawing is empty. */
export const INK = {
  W: '#f4ecdc', // cream: the pole, the middle band, the marchers
  O: '#f07a3c', // ember
  o: '#b9531f', // ember, in shade
  T: '#26968c', // teal
  t: '#17645d', // teal, in shade
  g: '#8d8676', // the ground: cream, dimmed
} as const

export type Ink = keyof typeof INK

/** The icon's ground: near-black with a little blue in it, a shade lighter at the top. */
export const GROUND = { top: '#1c1f2b', bottom: '#0d0e14' }

/** The full drawing, 20 squares by 20. On the icon it sits in the middle of a 32 by 32 grid. */
export const MARK = [
  '..WW................',
  '..WW................',
  '..WWOOOOOOOOOOoOoO..',
  '..WWOOOOOOOOOOOoOoO.',
  '..WWOOOOOOOOOOoOoOoO',
  '..WWWWWWWWWWWWWWWW..',
  '..WWWWWWWWWWWWWW....',
  '..WWWWWWWWWWWWWWWW..',
  '..WWTTTTTTTTTTtTtTtT',
  '..WWTTTTTTTTTTTtTtT.',
  '..WWTTTTTTTTTTtTtT..',
  '..WW................',
  '..WW................',
  '..WW................',
  '..WW................',
  '..WW..WW....WW....WW',
  '..WW..WW....WW....WW',
  '..WW................',
  'g.WWg.g.g.g.g.g.g.g.',
  '.g.g.g.g.g.g.g.g.g.g',
]

/** The same idea in 12 squares, for 16 pixels: at that size the full drawing would be a smudge. */
export const MARK_SMALL = [
  '.WW.........',
  '.WWOOOOOOOO.',
  '.WWOOOOOOOOO',
  '.WWWWWWWWW..',
  '.WWWWWWWW...',
  '.WWTTTTTTTT.',
  '.WWTTTTTTTTT',
  '.WW.........',
  '.WW.........',
  '.WW..WW..WW.',
  '.WW.........',
  'gWWg.g.g.g.g',
]

/** How many squares across the icon's grid is: the drawing keeps six clear on every side. */
export const GRID = 32

/** A drawing as its filled squares. */
export function squares(drawing: string[] = MARK): { x: number; y: number; ink: Ink }[] {
  const out: { x: number; y: number; ink: Ink }[] = []
  drawing.forEach((row, y) => [...row].forEach((char, x) => char in INK && out.push({ x, y, ink: char as Ink })))
  return out
}
