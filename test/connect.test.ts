import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { board, type Board } from '@openmuster/muster'
import { askOf, GRANT, handle, type Connected, type Run } from '../lib/connect.ts'

const HOST = '127.0.0.1:4310'
const ROOT = join(import.meta.dirname, '..')
const AGENTS = ['claude']
const URL_ = 'https://board.example/api/board'

let dir: string
let team: Board
let env: Record<string, string | undefined>

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'parade-connect-'))
  team = board({ dir })
  await team.post({ channel: 'dev', text: 'hello' })
  await team.post({ channel: 'lobby', text: 'hi' })
  // This test's own state folder (test/setup.ts): no host runs work in it.
  env = { PATH: process.env.PATH, HOME: process.env.HOME, MUSTER_DIR: dir, PARADE_ROOT: ROOT, PARADE_STATE: process.env.PARADE_STATE }
})

afterEach(() => {
  team.close()
  rmSync(dir, { recursive: true, force: true })
})

const post = (body: unknown, headers: Record<string, string> = {}, run?: Run) =>
  handle(team, new Request(`http://${HOST}/api/connect`, { method: 'POST', headers: { host: HOST, origin: `http://${HOST}`, 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) }), AGENTS, run, env)
const answer = async (response: Response) => (await response.json()) as { ok?: Connected & { revoked?: string }; error?: { reason: string; message: string } }
/** The board's tokens, as `mu token list` gives them, without the secrets. */
const tokens = () => JSON.parse(execFileSync(process.execPath, [join(ROOT, 'node_modules/@openmuster/muster/dist/cli.js'), 'token', 'list', '--json'], { env: { ...env } as NodeJS.ProcessEnv }).toString()) as unknown
/** A run that fails the test if it is reached: the refusal came before `mu` was asked. */
const never: Run = () => { throw new Error('mu was run') }

describe('connecting an agent parade doesn\'t start', () => {
  it('makes a token held to the channel, to read, post and react, and gives the page the prompt and nothing else', async () => {
    const response = await post({ do: 'connect', channel: 'dev', name: 'Helper', url: URL_ })
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    const made = (await answer(response)).ok!
    expect(Object.keys(made).sort()).toEqual(['can', 'channel', 'exp', 'id', 'profile', 'prompt', 'url'])
    expect(made).toMatchObject({ profile: 'helper', channel: 'dev', url: URL_, can: { dev: [...GRANT] } })
    expect(made.can.dev).not.toContain('label')
    expect(made.prompt).toContain('dev')
    expect(made.prompt).toContain(URL_)
    expect(made.exp * 1000).toBeGreaterThan(Date.now())
    expect(JSON.stringify(tokens())).toContain(made.id)
  })

  it('takes the board\'s URL from MUSTER_URL when none is given', async () => {
    env.MUSTER_URL = URL_
    const get = await handle(team, new Request(`http://${HOST}/api/connect`, { headers: { host: HOST } }), AGENTS, never, env)
    expect((await answer(get)).ok).toEqual({ url: URL_, taken: AGENTS })
  })

  it('passes on muster\'s refusal, in its words: a board in a file with no URL, plain http to another machine', async () => {
    const unserved = await answer(await post({ do: 'connect', channel: 'dev', name: 'helper' }))
    expect(unserved.error?.reason).toBe('not_served')
    expect((await answer(await post({ do: 'connect', channel: 'dev', name: 'helper', url: 'http://board.example/api/board' }))).error?.reason).toBe('insecure_url')
    expect(tokens()).toMatchObject({ tokens: [] })
  })

  it('refuses before asking muster: a name parade\'s own agent has, a bad name, a channel that isn\'t there, an address that isn\'t one', async () => {
    const refused = async (body: unknown) => {
      const response = await post(body, {}, never)
      expect(response.status).toBe(400)
      return (await answer(response)).error!.reason
    }
    expect(await refused({ do: 'connect', channel: 'dev', name: 'claude', url: URL_ })).toBe('taken')
    expect(await refused({ do: 'connect', channel: 'dev', name: '--url', url: URL_ })).toBe('invalid_profile')
    expect(await refused({ do: 'connect', channel: 'dev', name: 'a b', url: URL_ })).toBe('invalid_profile')
    expect(await refused({ do: 'connect', channel: '--as', name: 'helper', url: URL_ })).toBe('invalid')
    expect(await refused({ do: 'connect', channel: 'nowhere', name: 'helper', url: URL_ })).toBe('not_found')
    expect(await refused({ do: 'connect', channel: 'dev', name: 'helper', url: 'file:///etc/passwd' })).toBe('invalid_url')
    expect(await refused({ do: 'connect', channel: 'dev', name: 'helper', url: 'https://me:secret@board.example/' })).toBe('invalid_url')
    expect(await refused({ do: 'revoke', id: '--force' })).toBe('invalid')
    expect(await refused({ do: 'revoke', id: '--board=x' })).toBe('invalid')
    expect(await refused({ do: 'token', id: 'x' })).toBe('invalid')
  })

  it('revokes the token it made', async () => {
    const made = (await answer(await post({ do: 'connect', channel: 'dev', name: 'helper', url: URL_ }))).ok!
    expect((await answer(await post({ do: 'revoke', id: made.id }))).ok).toEqual({ revoked: made.id })
    expect((await answer(await post({ do: 'revoke', id: 'NoSuchToken1' }))).error?.reason).toBe('not_found')
    // One dash is base64url, not a flag: it reaches muster, which looks it up.
    expect((await answer(await post({ do: 'revoke', id: '-oSuchToken1' }))).error?.reason).toBe('not_found')
  })

  it('is taken only from this page, and only for this machine', async () => {
    expect((await post({ do: 'connect', channel: 'dev', name: 'helper', url: URL_ }, { origin: 'http://evil.test' }, never)).status).toBe(403)
    expect((await handle(team, new Request(`http://${HOST}/api/connect`, { method: 'POST', headers: { host: HOST, 'content-type': 'application/json' }, body: '{}' }), AGENTS, never, env)).status).toBe(403)
    expect((await handle(team, new Request('http://evil.test/api/connect', { headers: { host: 'evil.test' } }), AGENTS, never, env)).status).toBe(403)
    // Listening on the network, every request needs the key: making a token most of all.
    expect((await handle(team, new Request(`http://${HOST}/api/connect`, { method: 'POST', headers: { host: HOST, origin: `http://${HOST}`, 'content-type': 'application/json' }, body: '{}' }), AGENTS, never, { ...env, PARADE_OPEN: '1', PARADE_KEY: 'k'.repeat(24) })).status).toBe(401)
  })
})

describe('a request as something to do', () => {
  it('lowercases and trims the name, and reads an empty URL as none', () => {
    expect(askOf({ do: 'connect', channel: '#dev', name: '  Helper ', url: '' }, AGENTS)).toEqual({ do: 'connect', channel: 'dev', name: 'helper', url: null })
  })
})
