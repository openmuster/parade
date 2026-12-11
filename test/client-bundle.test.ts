import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = join(import.meta.dirname, '..')

/** Every module the page's own code reaches through `@/` and `./` imports, from components/ and hooks/. */
function reached(): Map<string, string> {
  const seen = new Map<string, string>()
  const queue = ['components', 'hooks'].flatMap((dir) => readdirSync(join(ROOT, dir), { recursive: true, encoding: 'utf8' }).filter((file) => /\.tsx?$/.test(file)).map((file) => join(ROOT, dir, file)))
  while (queue.length > 0) {
    const file = queue.pop()!
    if (seen.has(file)) continue
    const source = readFileSync(file, 'utf8')
    seen.set(file, source)
    for (const [, spec] of source.matchAll(/^import (?!type )[^'\n]*from '((?:@\/|\.\.?\/)[^']+)'/gm)) {
      const base = spec!.startsWith('@/') ? join(ROOT, spec!.slice(2)) : join(file, '..', spec!)
      const found = [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts')].find((path) => /\.tsx?$/.test(path) && existsSync(path))
      if (found) queue.push(found)
    }
  }
  return seen
}

describe('what the page bundles', () => {
  // muster's runtime reads the board from disk (node:fs): Turbopack refuses to put it in the browser's bundle, and
  // the page then fails to build at all. Its types are fine.
  it('takes only types from muster', () => {
    const offenders = [...reached()].filter(([, source]) => /^import (?!type )[^\n]*from '@openmuster\/muster'/m.test(source)).map(([file]) => file.slice(ROOT.length + 1))
    expect(offenders).toEqual([])
  })
  // The roster's commands and folders are the host's: the page knows its agents from the snapshot's members.
  it('never takes parade.config.ts', () => {
    expect([...reached().keys()].map((file) => file.slice(ROOT.length + 1))).not.toContain('parade.config.ts')
  })
})
