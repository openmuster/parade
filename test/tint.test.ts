import { describe, expect, it } from 'vitest'
import { chartTint, tint, TINTS } from '../lib/tint.ts'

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

// A chart's series keep the colours they had before charts read the agent tints.
describe('a chart\'s series colours', () => {
  it('run blue, green, amber, purple, pink, cyan, then start over', () => {
    expect(Array.from({ length: 7 }, (_, index) => chartTint(index))).toEqual(['#6cb6ff', '#56d4a0', '#f0b072', '#b392f0', '#f47fa4', '#7ad3e0', '#6cb6ff'])
  })
})
