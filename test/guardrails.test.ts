import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/** Every `.ts` and `.tsx` under `dir`, but not the parts copied from Keystone's docs. */
const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile() && /\.tsx?$/.test(entry.name))
    .map((entry) => join(entry.parentPath, entry.name))
    .filter((file) => !/components\/kit\//.test(file))

const page = [...sources('app'), ...sources('components'), ...sources('hooks'), ...sources('lib')]

describe("the page's own code", () => {
  it('finds the files it checks', () => {
    expect(page.length).toBeGreaterThan(50)
  })

  // parade runs no linter (`pnpm check` is tsc and vitest), so a comment that silences one hides nothing and
  // reads as though a check ran. Say why in words instead, or set up the linter first.
  const linted = readdirSync('.').some((name) => /^(eslint\.config\.|\.eslintrc|biome\.json)/.test(name))

  it.skipIf(linted).each(page)('%s silences no linter that never runs', (file) => {
    const lines = readFileSync(file, 'utf8').split('\n')
    expect(lines.filter((line) => /eslint-disable/.test(line))).toEqual([])
  })

  // Colours are Keystone's tokens, named once in app/globals.css. A colour written into a class is one more
  // place to change it; one worked out from a token (`oklch(from var(--x) …)`) is still the token.
  const raw = /-\[(#[0-9a-f]{3,8}|rgba?\(|hsla?\(|oklch\((?!from)|oklab\()/i

  it.each(sources('components'))('%s writes no colour into a class', (file) => {
    const lines = readFileSync(file, 'utf8').split('\n')
    expect(lines.filter((line) => raw.test(line))).toEqual([])
  })

  it('knows a colour written into a class when it sees one', () => {
    expect(raw.test('bg-[#09090b]')).toBe(true)
    expect(raw.test('text-[rgb(1_2_3)]')).toBe(true)
    expect(raw.test('bg-[oklch(0.3_0.1_200)]')).toBe(true)
    expect(raw.test('bg-[oklch(from_var(--name)_0.34_c_h)]')).toBe(false)
  })
})
