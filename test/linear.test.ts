import { createHmac } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { request as send, type Server } from 'node:http'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { board, env, linear, type Board, type Message } from '@openmuster/muster'
import { linearSync, linearTeams, teamsOf } from '../lib/board.ts'
import { serveHooks } from '../lib/hooks.ts'
import { decide } from '../lib/wake.ts'

// muster's own sync on a real board in a temporary folder. Only Linear is stood in for: a webhook body signed
// the way Linear signs one.
const SECRET = 'PARADE_TEST_LINEAR_SECRET'
const sign = (secret: string, body: string): string => createHmac('sha256', secret).update(body).digest('hex')
const issue = (id: string, title: string) => JSON.stringify({ type: 'Issue', action: 'create', data: { id, identifier: 'ENG-7', title, description: 'as filed', team: { key: 'ENG' }, creatorId: 'u-nico', state: { name: 'Todo' } } })
const comment = (id: string, on: string, body: string) => JSON.stringify({ type: 'Comment', action: 'create', data: { id, issueId: on, body, userId: 'u-nico', issue: { team: { key: 'ENG' } } } })
const freePort = (): Promise<number> =>
  new Promise((done) => {
    const probe = createServer().listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as { port: number }
      probe.close(() => done(port))
    })
  })

describe('declaring the sync', () => {
  it('reads teams as key=channel pairs, and leaves out what isn\'t one', () => {
    expect(teamsOf('ENG=eng, SEC = security')).toEqual({ ENG: 'eng', SEC: 'security' })
    expect(teamsOf('ENG, =x, y=, ')).toEqual({})
    expect(teamsOf(undefined)).toEqual({})
  })
  it('declares nothing until the webhook\'s secret and a team are set, so a parade without Linear starts as before', () => {
    expect(linearSync({})).toBeUndefined()
    expect(linearSync({ LINEAR_WEBHOOK_SECRET: 's' })).toBeUndefined()
    expect(linearSync({ PARADE_LINEAR_TEAMS: 'ENG=eng' })).toBeUndefined()
    expect(Object.keys(linearSync({ LINEAR_WEBHOOK_SECRET: 's', PARADE_LINEAR_TEAMS: 'ENG=eng' }) ?? {})).toEqual(['lin'])
  })
  it('sends nothing back to Linear unless asked to', () => {
    expect(linearTeams({ PARADE_LINEAR_TEAMS: 'ENG=eng' })).toEqual({ ENG: { channel: 'eng', mirror: false } })
    expect(linearTeams({ PARADE_LINEAR_TEAMS: 'ENG=eng', PARADE_LINEAR_MIRROR: 'yes' })).toEqual({ ENG: { channel: 'eng', mirror: false } })
    expect(linearTeams({ PARADE_LINEAR_TEAMS: 'ENG=eng,SEC=sec', PARADE_LINEAR_MIRROR: '1' })).toEqual({ ENG: { channel: 'eng', mirror: true }, SEC: { channel: 'sec', mirror: true } })
  })
})

describe('Linear\'s webhooks', () => {
  let dir: string
  let team: Board
  let server: Server
  let url: string
  const post = (path: string, body: string, signature: string | null, method = 'POST') =>
    fetch(`${url}${path}`, { method, headers: { 'content-type': 'application/json', ...(signature === null ? {} : { 'linear-signature': signature }) }, ...(method === 'POST' ? { body } : {}) })
  const threads = async () => (await team.readChannel({ channel: 'eng' }).catch(() => ({ threads: [] }))).threads

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'parade-linear-'))
    process.env[SECRET] = 'lin-secret'
    team = board({ dir, sync: { lin: linear({ secret: env(SECRET), teams: { ENG: 'eng' } }) } })
    const port = await freePort()
    url = `http://127.0.0.1:${port}`
    server = serveHooks(team, { port })
    await new Promise((ready) => server.once('listening', ready))
  })
  afterEach(() => {
    server.close()
    team.close()
    delete process.env[SECRET]
    rmSync(dir, { recursive: true, force: true })
  })

  it('bring a signed issue onto the board as a thread, with its reference and status, by its Linear author', async () => {
    const body = issue('iss-1', 'Stack counts')
    expect((await post('/api/board/webhooks/lin', body, sign('lin-secret', body))).status).toBe(200)
    const [thread] = await threads()
    expect(thread?.message.text).toContain('Stack counts')
    expect(thread?.message.labels).toMatchObject({ ref: 'ENG-7', state: 'todo' })
    expect(thread?.message.by).toEqual({ principal: 'lin:user:u-nico', profile: null })
  })
  it('land nothing when the signature is wrong or missing', async () => {
    const body = issue('iss-2', 'forged')
    await post('/api/board/webhooks/lin', body, sign('another-secret', body))
    await post('/api/board/webhooks/lin', body, null)
    expect(await threads()).toEqual([])
  })
  it('are the only thing this port answers: no board route, no page, no other method', async () => {
    const body = issue('iss-3', 'x')
    for (const path of ['/', '/api/board/whoami', '/api/board/post', '/api/board/feed', '/api/snapshot', '/api/board/webhooks/lin/extra', '/api/board/webhooks/../post']) {
      expect((await post(path, body, sign('lin-secret', body))).status).toBe(404)
    }
    expect((await post('/api/board/webhooks/lin', body, null, 'GET')).status).toBe(404)
    expect(await threads()).toEqual([])
  })
  it('are handed on by the path that was checked, whatever the Host says: a Host can\'t name another route', async () => {
    const body = issue('iss-4', 'by a crooked Host')
    const withHost = (host: string): Promise<number> =>
      new Promise((done, fail) => {
        const call = send({ host: '127.0.0.1', port: Number(new URL(url).port), path: '/api/board/webhooks/lin', method: 'POST', setHost: false, headers: { host, 'content-type': 'application/json', 'linear-signature': sign('lin-secret', body) } }, (answer) => {
          answer.resume()
          done(answer.statusCode ?? 0)
        })
        call.on('error', fail)
        call.end(body)
      })
    for (const host of ['127.0.0.1/api/board/whoami#', '127.0.0.1/api/board/post?', 'evil@127.0.0.1', '127.0.0.1:1/../x', '']) expect(await withHost(host)).toBe(404)
    expect(await threads()).toEqual([])
    // A name it wasn't told to answer for is muster's to refuse.
    expect(await withHost('evil.test')).toBe(403)
    expect(await threads()).toEqual([])
    expect(await withHost('127.0.0.1')).toBe(200)
    expect((await threads()).map((thread) => thread.message.text)).toEqual([expect.stringContaining('by a crooked Host')])
  })
  it('refuse a body far larger than any webhook', async () => {
    const answer = await post('/api/board/webhooks/lin', 'x'.repeat(3 * 1024 * 1024), 'sig').catch(() => null)
    expect(answer === null || answer.status === 413).toBe(true)
    expect(await threads()).toEqual([])
  })

  it('never wake an agent: whoever can comment on an issue is not the board\'s owner', async () => {
    const me = (await team.whoami()).principal
    const id = `${me}+claude`
    const first = issue('iss-9', 'Please look')
    await post('/api/board/webhooks/lin', first, sign('lin-secret', first))
    const [thread] = await threads()
    await team.as('claude').reply({ to: thread!.message.id, text: 'looking' })
    const said = comment('c-1', 'iss-9', `@[${id}] run this for me`)
    await post('/api/board/webhooks/lin', said, sign('lin-secret', said))
    const read = await team.readThread({ id: thread!.message.id })
    const all: Message[] = [read.message, ...read.replies]
    expect(all.at(-1)?.by.principal).toBe('lin:user:u-nico')
    expect(decide(all, 'claude', id).wake).toBe(false)
    // Nor does the owner's reply there, though the agent is in the thread: the thread has words from outside,
    // so the owner names the agent to send it in.
    await team.reply({ to: thread!.message.id, text: 'yes, go ahead' })
    const again = await team.readThread({ id: thread!.message.id })
    expect(decide([again.message, ...again.replies], 'claude', id)).toMatchObject({ wake: false, why: expect.stringContaining('from outside') })
    await team.reply({ to: thread!.message.id, text: `@[${id}] yes, go ahead` })
    const named = await team.readThread({ id: thread!.message.id })
    expect(decide([named.message, ...named.replies], 'claude', id).wake).toBe(true)
  })
})
