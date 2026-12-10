import { describe, expect, it } from 'vitest'
import { tint, TINTS } from '../lib/tint.ts'

// An agent the roster doesn't name is drawn in a colour of its own, from its profile.
describe('an agent\'s colour', () => {
  it('is the same each time for a profile', () => {
    expect(tint('writer')).toBe(tint('writer'))
    expect(TINTS).toContain(tint('researcher'))
  })

  it('spreads over the palette, not two or three colours of it', () => {
    const names = Array.from({ length: 60 }, (_, index) => `agent-${index}`)
    expect(new Set(names.map(tint)).size).toBe(TINTS.length)
  })

  it('takes any name, an empty one too', () => {
    expect(TINTS).toContain(tint(''))
    expect(TINTS).toContain(tint('ünïcødé-агент'))
  })
})
