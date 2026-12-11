import { describe, expect, it } from 'vitest'
import { reactionLabel, reactionName } from '../components/bits.tsx'

describe('a reaction, to a screen reader', () => {
  it('is named in words, never by its shortcode', () => {
    expect(reactionName('white_check_mark')).toBe('check mark')
    expect(reactionName('+1')).toBe('thumbs up')
    // One the page doesn't know reads as words too.
    expect(reactionName('raised_hands')).toBe('raised hands')
  })

  it('says how many, and from whom', () => {
    expect(reactionLabel('tada', ['ada', 'Claude'])).toBe('party popper, 2, from ada, Claude')
  })
})
