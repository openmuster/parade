// The colours the page gives a profile the roster doesn't name. No config here: the page imports it.

export const TINTS = ['#b392f0', '#6cb6ff', '#56d4a0', '#f0b072', '#f47fa4', '#7ad3e0']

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


/** A chart's series colours: the agent tints, so a chart sits in the rail's palette, in the order charts have always
 *  used (blue, green, amber, purple, pink, cyan). */
const CHART = [1, 2, 3, 0, 4, 5]
export function chartTint(index: number): string {
  return TINTS[CHART[index % CHART.length]!]!
}
