import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// Turbopack's root is the repository's, so with no proxy of its own the docs build takes parade's
// `proxy.ts` (the page's guard) and runs it in front of every docs page.
describe("the docs site's proxy", () => {
  it('is its own while parade has one at the root, and matches no route', () => {
    const own = new URL('../proxy.ts', import.meta.url)
    if (existsSync(new URL('../../../proxy.ts', import.meta.url))) expect(existsSync(own)).toBe(true)
    if (existsSync(own)) expect(readFileSync(own, 'utf8')).toMatch(/matcher: \['\/__parade-docs-no-proxy'\]/)
  })
})
