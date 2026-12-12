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

it('keeps login-service access private across restarts and gives Finder recovery instructions', async () => {
  const { refused } = await import('../lib/guard.ts')
  const env = { PARADE_STATE: process.env.PARADE_STATE, PARADE_SERVICE: 'login' }
  const first = pageEnv(env)
  const next = pageEnv(env)
  expect(next.PARADE_KEY).toBe(first.PARADE_KEY)
  const url = 'http://127.0.0.1:4310/api/snapshot'
  const host = '127.0.0.1:4310'
  const denial = refused(new Request(url, { headers: { host } }), {}, next)
  expect(denial?.status).toBe(401)
  const message = await denial!.text()
  expect(message).toContain('Open Parade.webloc')
  expect(message).not.toContain(first.PARADE_KEY)
  expect(refused(new Request(url, { headers: { host, cookie: 'parade_key=' + first.PARADE_KEY } }), {}, next)).toBeNull()
})
