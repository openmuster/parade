// The colours the page gives a profile the roster doesn't name. No config here: the page imports it.

export const TINTS = ['#b392f0', '#6cb6ff', '#56d4a0', '#f0b072', '#f47fa4', '#7ad3e0']

/** A colour for a profile the roster doesn't know, the same one each time. */
export function tint(name: string): string {
  let sum = 0
  for (const char of name) sum = (sum * 31 + char.charCodeAt(0)) >>> 0
  return TINTS[sum % TINTS.length]!
}
