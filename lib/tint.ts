// The colours and pictures the page gives a profile the roster doesn't name. No config here: the page imports it.

export const TINTS = ['#b392f0', '#6cb6ff', '#56d4a0', '#f0b072', '#f47fa4', '#7ad3e0']

/** The pictures an agent's face can carry, by name (lucide's): one for each profile, the same one each time. */
export const GLYPHS = ['sparkle', 'bot', 'cpu', 'compass', 'wand', 'rocket', 'atom', 'telescope', 'hammer', 'brain'] as const
export type Glyph = (typeof GLYPHS)[number]

/** A number for a name, the same each time and spread over every bit: FNV-1a, then a mix, so names alike land apart. */
function hash(name: string): number {
  let h = 0x811c9dc5
  for (const char of name) h = Math.imul(h ^ char.charCodeAt(0), 0x01000193) >>> 0
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0
  return (h ^ (h >>> 16)) >>> 0
}

/** A colour for a profile the roster doesn't know, the same one each time. */
export function tint(name: string): string {
  return TINTS[hash(name) % TINTS.length]!
}

/**
 * A picture for an agent, from its profile, the same one each time. Drawn from other bits of the hash than its
 * colour, so two agents that share a colour mostly differ in picture.
 */
export function glyph(name: string): Glyph {
  return GLYPHS[Math.floor(hash(name) / TINTS.length) % GLYPHS.length]!
}
