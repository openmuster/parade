import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { board, type Board } from '@openmuster/muster'
import { act, previewUrl, Refusal } from '../lib/act.ts'
import { channelPath } from '../lib/channel.ts'
import { feed, feedCursor } from '../lib/feed.ts'
import { fileHeaders, pictureType } from '../lib/files.ts'
import { carriesKey, refused } from '../lib/guard.ts'
import { hostRecord, workDefaults } from '../lib/jobs.ts'
import { snapshot, THREAD_PAGE } from '../lib/snapshot.ts'
import { MAX_PAGES, sendKey, sendRequest, type Pending } from '../lib/store.ts'

let dir: string
let team: Board
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'parade-server-'))
  team = board({ dir })
})
afterEach(() => {
  team.close()
  rmSync(dir, { recursive: true, force: true })
})

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64')

describe('snapshot', () => {
  it('reads the channels, a channel\'s threads and an open thread, with the roster', async () => {
    const root = await team.post({ channel: 'dev', text: 'first' })
    await team.as('claude').reply({ to: root.id, text: 'second' })
    await team.post({ channel: 'studio', text: 'elsewhere' })
    const view = await snapshot(team, { channel: 'dev', thread: root.id }, {})
    expect(view.channels.map((channel) => channel.path).sort()).toEqual(['dev', 'studio'])
    expect(view.threads.map((thread) => [thread.message.text, thread.replies])).toEqual([['first', 1]])
    expect(view.open?.replies.map((reply) => reply.by.profile)).toEqual(['claude'])
    expect(view.members.map((member) => member.kind)).toEqual(['person', 'agent', 'agent'])
    expect(view.members[1]?.id).toBe(`${view.me.id}+claude`)
    expect(view.cursor).toBe(await team.head())
    expect(view.work).toBeNull()
  })
  it('offers new work, with the channel\'s defaults, only while a host runs work and to a page with the key', async () => {
    const state = mkdtempSync(join(tmpdir(), 'parade-snapshot-state-'))
    try {
      const env = { PARADE_STATE: state }
      expect((await snapshot(team, { channel: 'dev', keyed: true }, env)).newWork).toBeNull()
      writeFileSync(hostRecord(env), JSON.stringify({ pid: process.pid, url: 'http://127.0.0.1:1', board: 'b' }))
      expect((await snapshot(team, { channel: 'dev', keyed: true }, env)).newWork).toEqual(workDefaults('dev', env))
      // A page without the key couldn't start anything: it keeps New task, and learns no repo paths.
      expect((await snapshot(team, { channel: 'dev' }, env)).newWork).toBeNull()
      expect((await snapshot(team, { channel: 'dev', keyed: false }, env)).newWork).toBeNull()
    } finally {
      rmSync(state, { recursive: true, force: true })
    }
  })
  it('lists an agent parade doesn\'t start among the members once it has written, after the roster and apart from it', async () => {
    const me = (await team.whoami()).principal
    expect((await snapshot(team, {}, {})).members.map((member) => member.kind)).toEqual(['person', 'agent', 'agent'])
    await team.as('helper').post({ channel: 'dev', text: 'connected from elsewhere' })
    const view = await snapshot(team, {}, {})
    expect(view.members.map((member) => [member.id, member.kind])).toEqual([[me, 'person'], [`${me}+claude`, 'agent'], [`${me}+parade-lead`, 'agent'], [`${me}+helper`, 'connected']])
    expect(view.members[3]).toMatchObject({ name: 'helper', profile: 'helper', handle: '@helper' })
    expect(view.me.id).toBe(me)
  })
  it('reads a channel further back a page at a time, and a read again keeps every page asked for', async () => {
    const roots: number[] = []
    for (let n = 0; n < THREAD_PAGE + 30; n++) roots.push((await team.post({ channel: 'dev', text: `thread ${n}` })).id)
    const first = await snapshot(team, { channel: 'dev' }, {})
    expect(first).toMatchObject({ pages: 1, older: true })
    expect(first.threads).toHaveLength(THREAD_PAGE)
    expect(first.threads.map((thread) => thread.message.id)).not.toContain(roots[0])
    // Where the next page starts: the threads not read started before it.
    expect(first.before).toBe(first.threads.at(-1)!.message.id)
    expect(roots.slice(0, 30).every((id) => id < first.before!)).toBe(true)
    const both = await snapshot(team, { channel: 'dev', pages: 2 }, {})
    expect(both).toMatchObject({ pages: 2, older: false, before: null })
    expect(new Set(both.threads.map((thread) => thread.message.id))).toEqual(new Set(roots))
    // Something lands: the oldest thread is replied to, a new one starts. The page reads again as deep.
    await team.as('claude').reply({ to: roots[0]!, text: 'back to the top' })
    roots.push((await team.post({ channel: 'dev', text: 'one more' })).id)
    const again = await snapshot(team, { channel: 'dev', pages: 2 }, {})
    expect(again.threads.map((thread) => thread.message.id).sort((a, b) => a - b)).toEqual(roots)
    expect(again.threads[1]?.message.id).toBe(roots[0])
    // No read goes further back than MAX_PAGES, however far the address asks.
    expect((await snapshot(team, { channel: 'dev', pages: 99 }, {})).pages).toBe(MAX_PAGES)
  })
  it('reads a thread that is gone, or a board with nothing on it, as empty', async () => {
    expect(await snapshot(team, { thread: 99 }, {})).toMatchObject({ open: null, channel: null, threads: [] })
  })
  it('opens a thread\'s own channel, whatever channel the link names', async () => {
    const root = await team.post({ channel: 'studio', text: 'here' })
    await team.post({ channel: 'dev', text: 'there' })
    expect((await snapshot(team, { channel: 'dev', thread: root.id }, {})).channel).toBe('studio')
  })
})

describe('act', () => {
  it('posts, replies, reacts and sets a preview as the person', async () => {
    const root = (await act(team, { do: 'post', channel: 'dev', text: 'hello' })) as { id: number }
    await act(team, { do: 'reply', to: root.id, text: 'again' })
    await act(team, { do: 'react', id: root.id, emoji: 'eyes' })
    await act(team, { do: 'preview', id: root.id, url: 'http://localhost:3001/' })
    const read = await team.readThread({ id: root.id })
    expect(read.replies).toHaveLength(1)
    expect(Object.keys(read.message.reactions)).toEqual(['eyes'])
    expect(read.message.labels.preview).toBe('http://localhost:3001/')
    await act(team, { do: 'preview', id: root.id, url: null })
    expect((await team.readThread({ id: root.id })).message.labels.preview).toBeUndefined()
  })
  it('refuses what the page doesn\'t do, and fields of the wrong kind', async () => {
    await expect(act(team, { do: 'remove', id: 1 })).rejects.toMatchObject({ reason: 'invalid' })
    await expect(act(team, { do: 'reply', to: '1; drop', text: 'x' })).rejects.toMatchObject({ reason: 'invalid' })
    await expect(act(team, { do: 'post', channel: 'dev', text: '  ' })).rejects.toMatchObject({ reason: 'invalid' })
    await expect(act(team, { do: 'post', channel: 'dev', text: 'x', attachments: [{ id: '../etc', name: 'a', type: 'b', size: 1 }] })).rejects.toMatchObject({ reason: 'invalid' })
  })
  it('takes only an http address as a preview', () => {
    expect(() => previewUrl('javascript:alert(1)')).toThrow()
    expect(() => previewUrl('file:///etc/passwd')).toThrow()
    expect(() => previewUrl(`http://x.test/${'a'.repeat(260)}`)).toThrow()
    expect(previewUrl(' http://localhost:3001 ')).toBe('http://localhost:3001/')
  })
  it('writes a send once under its key, however often it is sent again', async () => {
    // The first answer is lost on the way back (a dropped connection, a reload): the page sends it again.
    const key = 'send-0123456789abcdef'
    const first = (await act(team, { do: 'post', channel: 'dev', text: 'once', idempotencyKey: key })) as { id: number }
    const again = (await act(team, { do: 'post', channel: 'dev', text: 'once', idempotencyKey: key })) as { id: number }
    expect(again.id).toBe(first.id)
    await act(team, { do: 'reply', to: first.id, text: 'and once more', idempotencyKey: 'send-reply-0001' })
    await act(team, { do: 'reply', to: first.id, text: 'and once more', idempotencyKey: 'send-reply-0001' })
    expect((await team.readChannel({ channel: 'dev' })).threads).toHaveLength(1)
    expect((await team.readThread({ id: first.id })).replies.map((reply) => reply.text)).toEqual(['and once more'])
  })
  it('writes a refused send once when it is tried again', async () => {
    // Refused the first time (its file isn't stored yet), taken the second, under the same key: one message.
    const file = { id: createHash('sha256').update(PNG).digest('hex'), name: 'dot.png', type: 'image/png', size: PNG.length }
    const ask = { do: 'post', channel: 'dev', text: 'with a file', attachments: [file], idempotencyKey: 'send-refused-01' }
    await expect(act(team, ask)).rejects.toThrow()
    expect(await team.filePut({ name: 'dot.png', type: 'image/png', data: PNG.toString('base64') })).toEqual(file)
    await act(team, ask)
    await act(team, ask)
    expect((await team.readChannel({ channel: 'dev' })).threads.map((thread) => thread.message.text)).toEqual(['with a file'])
  })
  it('lands a pending send once, the way the page sends it and sends it again', async () => {
    const root = (await act(team, sendRequest({ key: sendKey(), thread: null, channel: 'dev', text: 'see @Claude', body: 'see someone', attachments: [] }))) as { id: number }
    const reply: Pending = { key: sendKey(), thread: root.id, channel: 'dev', text: 'again', body: 'again', attachments: [] }
    await act(team, sendRequest(reply))
    await act(team, sendRequest(reply))
    expect((await team.readChannel({ channel: 'dev' })).threads.map((thread) => thread.message.text)).toEqual(['see someone'])
    expect((await team.readThread({ id: root.id })).replies.map((message) => message.text)).toEqual(['again'])
  })
  it('takes a send\'s key only as a short plain word', async () => {
    for (const idempotencyKey of [7, '', 'short', 'x'.repeat(65), 'has space in it', 'line\nbreak-key']) {
      await expect(act(team, { do: 'post', channel: 'dev', text: 'x', idempotencyKey })).rejects.toMatchObject({ reason: 'invalid' })
    }
    expect((await team.readChannel({ channel: 'dev' })).threads).toHaveLength(0)
  })
  it('makes a channel on the board, and says so when one is already there', async () => {
    expect(await act(team, { do: 'channel-create', path: 'design/posters' })).toEqual({ path: 'design/posters', created: true })
    expect(await act(team, { do: 'channel-create', path: '#design/posters' })).toEqual({ path: 'design/posters', created: false })
    await act(team, { do: 'channel-create', path: 'q4.launch_v2-b' })
    expect((await team.channels()).channels.map((entry) => entry.path).sort()).toEqual(['design/posters', 'q4.launch_v2-b'])
    // A channel made empty is one the page lists and opens, with nothing in it yet.
    expect(await snapshot(team, { channel: 'design/posters' }, {})).toMatchObject({ channel: 'design/posters', threads: [], older: false })
  })
  it('refuses a channel name the board would refuse, before the board sees it', async () => {
    for (const path of [undefined, 7, '', '#', 'Design', 'has space', '-lead', '.hidden', 'a//b', 'a/', '/a', '../etc', 'a/../b', 'é', 'x'.repeat(2049), 'line\nbreak']) {
      // Refused by the page's own rule, not left to the board's: a Refusal is lib/act.ts's.
      await expect(act(team, { do: 'channel-create', path })).rejects.toBeInstanceOf(Refusal)
      await expect(act(team, { do: 'channel-create', path })).rejects.toMatchObject({ reason: 'invalid_channel' })
    }
    expect((await team.channels()).channels).toEqual([])
  })
  it('names channels by the board\'s own rules: what the page takes, the board takes, and the same for refusals', async () => {
    for (const path of ['dev', 'a/b/c', '0', 'a.b-c_d', '#dev2', 'Dev', 'a b', '_x', 'a/.b', 'a/', '', 'ü', 'tab\there']) {
      const taken = await team.createChannel({ path }).then(() => true, () => false)
      expect([path, channelPath(path) !== null]).toEqual([path, taken])
    }
  })
  it('carries a stored file on a message', async () => {
    const file = await team.filePut({ name: 'dot.png', type: 'image/png', data: PNG.toString('base64') })
    const root = (await act(team, { do: 'post', channel: 'dev', text: 'look', attachments: [file] })) as { id: number }
    expect((await team.fileGet({ message: root.id, id: file.id })).data).toBe(PNG.toString('base64'))
  })
})

describe('a stored file', () => {
  it('is shown in place only when its bytes are a picture', () => {
    expect(pictureType(PNG)).toBe('image/png')
    expect(fileHeaders('dot.png', PNG)['content-disposition']).toMatch(/^inline/)
    const page = Buffer.from('<html><script>alert(1)</script></html>')
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')
    for (const [name, bytes] of [['x.html', page], ['x.svg', svg], ['x.png', page]] as const) {
      const headers = fileHeaders(name, bytes)
      expect(headers['content-type']).toBe('application/octet-stream')
      expect(headers['content-disposition']).toMatch(/^attachment/)
      expect(headers['x-content-type-options']).toBe('nosniff')
    }
  })
  it('keeps a name\'s quotes and line breaks out of the header', () => {
    expect(fileHeaders('a"\r\nx: y.png', PNG)['content-disposition']).not.toMatch(/[\r\n]|"a"/)
  })
})

const request = (headers: Record<string, string>, method = 'GET') => new Request('http://x/api/act', { method, headers })

describe('who a request is taken from', () => {
  it('knows a request that carries the right key in its cookie', () => {
    const env = { PARADE_KEY: 'k-0123456789' }
    expect(carriesKey(request({ host: '127.0.0.1:4310', cookie: 'a=b; parade_key=k-0123456789' }), env)).toBe(true)
    expect(carriesKey(request({ host: '127.0.0.1:4310', cookie: 'parade_key=nope' }), env)).toBe(false)
    expect(carriesKey(request({ host: '127.0.0.1:4310' }), env)).toBe(false)
    expect(carriesKey(request({ host: '127.0.0.1:4310', cookie: 'parade_key=k-0123456789' }), {})).toBe(false)
  })
  it('this machine reads without a key, and writes only from its own page', () => {
    // This test's own state folder (test/setup.ts), with no host running work in it.
    const local = { PARADE_STATE: process.env.PARADE_STATE }
    expect(refused(request({ host: '127.0.0.1:4310' }), {}, local)).toBeNull()
    expect(refused(request({ host: '127.0.0.1:4310', origin: 'http://127.0.0.1:4310' }, 'POST'), { write: true }, local)).toBeNull()
    expect(refused(request({ host: '127.0.0.1:4310', origin: 'http://evil.test' }, 'POST'), { write: true }, local)?.status).toBe(403)
    expect(refused(request({ host: '127.0.0.1:4310', origin: 'http://127.0.0.1:4311' }, 'POST'), { write: true }, local)?.status).toBe(403)
    expect(refused(request({ host: '127.0.0.1:4310' }, 'POST'), { write: true }, local)?.status).toBe(403)
  })
  it('refuses a name it was not told to answer for', () => {
    expect(refused(request({ host: 'evil.test' }), {}, {})?.status).toBe(403)
    expect(refused(request({}), {}, {})?.status).toBe(403)
  })
  it('asks another device for the key, and takes no key when none was set', () => {
    const env = { ALLOW_HOSTS: '192.168.1.20', PARADE_KEY: 'sesame' }
    expect(refused(request({ host: '192.168.1.20:4310' }), {}, env)?.status).toBe(401)
    expect(refused(request({ host: '192.168.1.20:4310', cookie: 'parade_key=wrong' }), {}, env)?.status).toBe(401)
    expect(refused(request({ host: '192.168.1.20:4310', cookie: 'a=b; parade_key=sesame' }), {}, env)).toBeNull()
    expect(refused(request({ host: '192.168.1.20:4310', cookie: 'parade_key=' }), {}, { ALLOW_HOSTS: '192.168.1.20' })?.status).toBe(401)
  })

  it('trusts no Host once it listens on the network: this machine\'s own name needs the key too', () => {
    // Anyone on the network can send `Host: 127.0.0.1` and an Origin to match.
    const env = { ALLOW_HOSTS: '192.168.1.20', PARADE_KEY: 'sesame', PARADE_OPEN: '1' }
    expect(refused(request({ host: '127.0.0.1:4310' }), {}, env)?.status).toBe(401)
    expect(refused(request({ host: '127.0.0.1:4310', origin: 'http://127.0.0.1:4310' }, 'POST'), { write: true }, env)?.status).toBe(401)
    expect(refused(request({ host: '127.0.0.1:4310', origin: 'http://127.0.0.1:4310', cookie: 'parade_key=sesame' }, 'POST'), { write: true }, env)).toBeNull()
  })
})

describe('the feed', () => {
  it('starts fresh tabs at the head and preserves explicit replay and reconnect cursors', () => {
    const url = 'http://localhost/api/feed'
    expect(feedCursor(new Request(url))).toBeNull()
    expect(feedCursor(new Request(url + '?after=0'))).toBe(0)
    expect(feedCursor(new Request(url + '?after=0', { headers: { 'last-event-id': '42' } }))).toBe(42)
  })

  it('says hello with the cursor, then sends news when something lands, and resumes from a cursor', async () => {
    await team.post({ channel: 'dev', text: 'before' })
    const stop = new AbortController()
    const reader = feed(team, { after: null, signal: stop.signal, every: 20 }).getReader()
    const decode = new TextDecoder()
    const hello = decode.decode((await reader.read()).value)
    const head = await team.head()
    expect(hello).toContain(`id: ${head}\nevent: hello`)
    await team.post({ channel: 'dev', text: 'after' })
    const news = decode.decode((await reader.read()).value)
    expect(news).toContain('event: news')
    expect(news).toContain(`"cursor":${await team.head()}`)
    stop.abort()
    expect((await reader.read()).done).toBe(true)

    const again = feed(team, { after: head, every: 20 }).getReader()
    await again.read()
    expect(decode.decode((await again.read()).value)).toContain('event: news')
    await again.cancel()
  })
})
