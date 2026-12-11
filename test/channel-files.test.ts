import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { board, type Attachment, type Board, type Message } from '@openmuster/muster'
import { filesOf, handle, MAX_THREADS, type ChannelFiles } from '../lib/channel-files.ts'

const ME = 'local:user:ada'
const file = (name: string): Attachment => ({ id: name.padEnd(64, '0'), name, type: 'text/plain', size: 3 })
const message = (id: number, more: Partial<Message> = {}): Message => ({
  id, channel: 'dev', thread: id, re: null, replyTo: null, by: { principal: ME, profile: 'claude' }, text: `thread ${id}`, labels: {}, reactions: {}, mentions: [], untrusted: null, attachments: [], blocks: [], revision: 1, deleted: false, noSync: false, at: `t${id}`, editedAt: null, ...more,
})

describe('a channel\'s files', () => {
  it('lists each file once, the newest message first, a message\'s in the order attached, never a deleted one\'s', () => {
    const one = message(1, { attachments: [file('a.txt')] })
    const two = message(5, { attachments: [file('b.txt'), file('c.txt')] })
    const replies = [message(2, { re: 1, thread: 1, attachments: [file('d.txt')] }), message(3, { re: 1, thread: 1, deleted: true, attachments: [file('gone.txt')] }), message(6, { re: 1, thread: 1, by: { principal: ME, profile: null } })]
    const { files, more } = filesOf([{ message: one, replies }, { message: two, replies: [] }])
    expect(files.map((entry) => [entry.message, entry.file.name])).toEqual([[5, 'b.txt'], [5, 'c.txt'], [2, 'd.txt'], [1, 'a.txt']])
    expect(files[2]).toEqual({ message: 2, thread: 1, by: `${ME}+claude`, at: 't2', file: file('d.txt'), topic: 'thread 1' })
    expect(more).toBe(false)
  })

  it('keeps only the newest, says it did, and sends the start of a long first message', () => {
    const root = message(1, { text: 'x'.repeat(1000), attachments: [file('a.txt'), file('b.txt'), file('c.txt')] })
    const { files, more } = filesOf([{ message: root, replies: [] }], 2)
    expect(files.map((entry) => entry.file.name)).toEqual(['a.txt', 'b.txt'])
    expect(more).toBe(true)
    expect(files[0]!.topic).toHaveLength(200)
  })
})

describe('/api/channel-files', () => {
  let dir: string
  let team: Board
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'parade-files-'))
    team = board({ dir: join(dir, 'board') })
  })
  afterEach(() => {
    team.close()
    rmSync(dir, { recursive: true, force: true })
  })

  const HOST = '127.0.0.1:4310'
  const call = (query: string, headers: Record<string, string> = {}, env: Record<string, string> = {}) => handle(team, new Request(`http://${HOST}/api/channel-files${query}`, { headers: { host: HOST, ...headers } }), { PARADE_STATE: process.env.PARADE_STATE, ...env })
  const list = async (channel: string): Promise<ChannelFiles> => {
    const response = await call(`?c=${encodeURIComponent(channel)}`)
    expect(response.status).toBe(200)
    return ((await response.json()) as { ok: ChannelFiles }).ok
  }
  const put = async (name: string) => team.filePut({ name, type: 'text/plain', data: Buffer.from(name).toString('base64') })

  it('lists the files in a channel\'s threads and their replies, the newest first, with who and where', async () => {
    const root = await team.post({ channel: 'dev', text: 'the plan, with notes', attachments: [await put('plan.txt')] })
    await team.as('claude').reply({ to: root.id, text: 'a draft', attachments: [await put('draft.txt')] })
    await team.as('claude').reply({ to: root.id, text: 'no file here' })
    const last = await team.as('claude').reply({ to: root.id, text: 'the final one', attachments: [await put('final.txt')] })
    const gone = await team.as('claude').reply({ to: root.id, text: 'wrong file', attachments: [await put('wrong.txt')] })
    await team.as('claude').remove({ id: gone.id })
    await team.post({ channel: 'elsewhere', text: 'not this channel', attachments: [await put('other.txt')] })
    const plain = await team.post({ channel: 'dev', text: 'one reply', attachments: [] })
    await team.reply({ to: plain.id, text: 'with a file', attachments: [await put('only.txt')] })
    await team.as('claude').post({ channel: 'dev', text: 'no replies at all', attachments: [await put('alone.txt')] })

    const { files, more, cursor } = await list('dev')
    expect(files.map((entry) => entry.file.name)).toEqual(['alone.txt', 'only.txt', 'final.txt', 'draft.txt', 'plan.txt'])
    expect(files[2]).toMatchObject({ message: last.id, thread: root.id, by: `${(await team.whoami()).principal}+claude`, topic: 'the plan, with notes', file: { name: 'final.txt', type: 'text/plain', size: 9 } })
    expect(more).toBe(false)
    expect(cursor).toBe(await team.head())
    expect((await list('nowhere')).files).toEqual([])
  })

  it('looks through only the latest active threads, and says so', async () => {
    const first = await team.post({ channel: 'busy', text: 'the oldest', attachments: [await put('oldest.txt')] })
    for (let n = 0; n < MAX_THREADS; n++) await team.post({ channel: 'busy', text: `thread ${n}` })
    let read = await list('busy')
    expect(read.files).toEqual([])
    expect(read.more).toBe(true)
    // A reply makes it active again: it is among the latest now.
    await team.reply({ to: first.id, text: 'bump' })
    read = await list('busy')
    expect(read.files.map((entry) => entry.file.name)).toEqual(['oldest.txt'])
  })

  it('is read like the rest of the board, and only of a channel by its name', async () => {
    expect((await call('?c=dev', { host: 'evil.test' })).status).toBe(403)
    expect((await call('?c=dev', {}, { PARADE_OPEN: '1', PARADE_KEY: 'sesame' })).status).toBe(401)
    expect((await call('?c=dev', { cookie: 'parade_key=sesame' }, { PARADE_OPEN: '1', PARADE_KEY: 'sesame' })).status).toBe(200)
    for (const bad of ['', '?c=', '?c=..%2Fx', '?c=Dev', `?c=${'a'.repeat(300)}`]) expect((await call(bad)).status, bad).toBe(400)
  })
})
