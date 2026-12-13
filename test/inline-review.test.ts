import { expect, it } from 'vitest'
import { changedTokens } from '../lib/patch-lines.ts'

it('highlights separate replacements without marking the unchanged tokens', () => {
  const pair = changedTokens('const name = oldValue', 'const title = newValue')!
  expect(pair.map((parts) => parts.filter((t) => t.changed).map((t) => t.text))).toEqual([
    ['name', 'oldValue'],
    ['title', 'newValue'],
  ])
  expect(changedTokens('a '.repeat(100), 'b '.repeat(100))).toBeUndefined()
})
