import { describe, expect, it } from 'vitest'
import { engineRuns, pageEnv } from '../lib/key.ts'

describe('pnpm dev asks for the key on this machine only when the host runs approved work (I4)', () => {
  it('runs it on any board at a folder, the default one or another', () => {
    expect(engineRuns({})).toBe(true)
    expect(engineRuns({ MUSTER_BOARD: 'other' })).toBe(true)
    expect(engineRuns({ MUSTER_DIR: '/x', MUSTER_BOARD: 'main' })).toBe(true)
  })

  it('runs none with no agents woken, or on a board at a URL', () => {
    expect(engineRuns({ PARADE_WAKE: '0' })).toBe(false)
    expect(engineRuns({ MUSTER_URL: 'http://127.0.0.1:7777' })).toBe(false)
  })

  it('gives the page the key and PARADE_KEY_LOCAL, keeping a key set already', () => {
    expect(pageEnv({ PARADE_KEY: 'k' })).toMatchObject({ PARADE_KEY: 'k', PARADE_KEY_LOCAL: '1' })
  })
})
