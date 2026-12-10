// What each maker's face looks like: its glyph (a file in public/glyphs/, drawn as a mask) and the colours of
// its tile and of the glyph on it. Swap a glyph by changing its file here; nothing else names the files.
// No config here: the page imports it.

import type { Maker } from './maker.ts'

/**
 * `file`: the glyph, served from public/. `tile`: the face's background. `glyph`: the glyph's colour. `size`: how
 * much of the face the glyph takes (a file whose artwork reaches its edges needs less than one with a margin).
 */
export type Glyph = { file: string; tile: string; glyph: string; size: string }

export const GLYPHS: Record<Maker, Glyph> = {
  claude: { file: '/glyphs/claude.svg', tile: '#e6683d', glyph: '#ffffff', size: '56%' },
  codex: { file: '/glyphs/codex.svg', tile: '#f8f8f8', glyph: '#000000', size: '66%' },
  // Display P3, as the brand gives them.
  gemini: { file: '/glyphs/gemini.svg', tile: 'color(display-p3 0.976 0.976 0.976)', glyph: 'color(display-p3 0.310 0.525 0.965)', size: '66%' },
  grok: { file: '/glyphs/grok.svg', tile: '#000000', glyph: '#ffffff', size: '66%' },
}
