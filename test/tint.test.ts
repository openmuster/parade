import { describe, expect, it } from 'vitest'
import { GLYPHS, glyph, tint, TINTS } from '../lib/tint.ts'

// An agent the roster doesn't name is drawn in a colour and a picture of its own, from its profile.
describe('an agent\'s colour and picture', () => {
  it('are the same each time for a profile', () => {
    expect(tint('writer')).toBe(tint('writer'))
    expect(glyph('writer')).toBe(glyph('writer'))
    expect(TINTS).toContain(tint('researcher'))
    expect(GLYPHS).toContain(glyph('researcher'))
  })

  it('tell apart the agents of a real board: no two share both', () => {
    const board = ['researcher', 'docs', 'writer', 'editor', 'reviewer']
    expect(new Set(board.map((name) => `${tint(name)} ${glyph(name)}`)).size).toBe(board.length)
  })

  it('spread over the palette, not two or three colours of it', () => {
    const names = Array.from({ length: 60 }, (_, index) => `agent-${index}`)
    expect(new Set(names.map(tint)).size).toBe(TINTS.length)
    expect(new Set(names.map(glyph)).size).toBe(GLYPHS.length)
  })

  it('take any name, an empty one too', () => {
    expect(TINTS).toContain(tint(''))
    expect(GLYPHS).toContain(glyph('ünïcødé-агент'))
  })
})
