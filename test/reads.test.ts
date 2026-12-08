import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { board, type Board } from '@openmuster/muster'
import { advance, emptyMarks, firstUnread, notifying, rewind, titled, totals, isUnread, markAsk, marksOf, NO_READS, postOf, summarize, toMark, unreadAsk, type Post, type Reads } from '../lib/reads.ts'
import { handle, readsFile } from '../lib/reads-store.ts'

const ME = 'local:user:ada'
const CLAUDE = `${ME}+claude`
const post = (id: number, more: Partial<Post> = {}): Post => ({ id, channel: 'dev', thread: id, root: true, by: CLAUDE, mentionsMe: false, text: '', ...more })
const reply = (id: number, thread: number, more: Partial<Post> = {}): Post => post(id, { thread, root: false, ...more })

describe('what is unread', () => {
  it('counts a new thread, and the replies past a thread\'s mark, never your own', () => {
    const marks = { since: 1, channels: { dev: 3 }, threads: { 2: 5 } }
    const posts = [post(2), reply(4, 2), reply(6, 2), post(7), reply(8, 7), reply(9, 2, { by: ME }), post(10, { by: ME })]
    expect(posts.filter((one) => isUnread(one, marks, ME)).map((one) => one.id)).toEqual([6, 7, 8])
    expect(summarize(posts, marks, ME)).toEqual({
      channels: { dev: { threads: 1, replies: 2, mentions: 0 } },
      threads: { 2: { root: false, replies: 1, mentions: 0, after: 5 }, 7: { root: true, replies: 1, mentions: 0, after: 1 } },
      mentions: [],
    })
  })
  it('takes nothing before `since` as new, and a thread you opened as read, whatever its channel\'s mark', () => {
    const marks = { since: 5, channels: {}, threads: { 7: 7 } }
    expect([post(3), reply(4, 3), post(7), reply(8, 3)].filter((one) => isUnread(one, marks, ME)).map((one) => one.id)).toEqual([8])
  })
  it('counts mentions of you among what is new, the latest last', () => {
    const marks = emptyMarks(0)
    const out = summarize([reply(3, 1, { mentionsMe: true, text: 'look' }), post(1), reply(2, 1)], marks, ME)
    expect(out.channels.dev).toEqual({ threads: 1, replies: 2, mentions: 1 })
    expect(out.mentions).toEqual([{ id: 3, thread: 1, channel: 'dev', by: CLAUDE, text: 'look' }])
  })
})

describe('what the page marks', () => {
  const by = (profile: string | null) => ({ principal: ME, profile })
  const list = { channel: 'dev', board: false, threads: [{ message: { id: 4 } }, { message: { id: 9 } }, { message: { id: 2 } }], open: null }
  const reads = (more: Partial<Reads>): Reads => ({ ...NO_READS, ...more })
  it('in a list, the newest thread shown, and only when one is new there', () => {
    expect(toMark(list, reads({ channels: { dev: { threads: 1, replies: 0, mentions: 0 } } }))).toEqual({ channel: 'dev', root: 9 })
    expect(toMark(list, reads({ channels: { dev: { threads: 0, replies: 3, mentions: 0 } } }))).toBeNull()
    expect(toMark({ ...list, board: true }, reads({ channels: { dev: { threads: 1, replies: 0, mentions: 0 } } }))).toBeNull()
  })
  it('in an open thread, its newest message, and only when something there is new', () => {
    const open = { message: { id: 4 }, replies: [{ id: 6 }, { id: 11 }] }
    expect(toMark({ ...list, open }, reads({ threads: { 4: { root: false, replies: 1, mentions: 0, after: 6 } } }))).toEqual({ thread: 4, reply: 11 })
    expect(toMark({ ...list, open: { message: { id: 4 }, replies: [] } }, reads({ threads: { 4: { root: true, replies: 0, mentions: 0, after: 1 } } }))).toEqual({ thread: 4, reply: 4 })
    expect(toMark({ ...list, open }, reads({ channels: { dev: { threads: 1, replies: 0, mentions: 0 } } }))).toBeNull()
  })
  it('draws the "New" line before the first reply past the mark that isn\'t yours', () => {
    const replies = [{ id: 5, by: by('claude') }, { id: 7, by: by(null) }, { id: 8, by: by('claude'), deleted: true }, { id: 9, by: by('claude') }]
    expect(firstUnread(replies, 5, ME)).toBe(9)
    expect(firstUnread(replies, 4, ME)).toBe(5)
    expect(firstUnread(replies, 9, ME)).toBeNull()
    expect(firstUnread(replies, null, ME)).toBeNull()
  })
})

describe('the tab\'s title', () => {
  const reads = (channels: Reads['channels']): Reads => ({ ...NO_READS, channels })
  it('says how many mention you, or only that something is new', () => {
    const counts = totals(reads({ dev: { threads: 1, replies: 2, mentions: 1 }, ops: { threads: 0, replies: 1, mentions: 2 } }))
    expect(counts).toEqual({ unread: 4, mentions: 3 })
    expect(titled('parade', counts)).toBe('(3) parade')
    expect(titled('parade', totals(reads({ dev: { threads: 0, replies: 1, mentions: 0 } })))).toBe('* parade')
    expect(titled('parade', totals(reads({})))).toBe('parade')
  })
  it('puts it before the title there is, never twice', () => {
    expect(titled('(3) parade', { unread: 1, mentions: 0 })).toBe('* parade')
    expect(titled('* parade', { unread: 0, mentions: 0 })).toBe('parade')
    expect(titled('(12) #dev - parade', { unread: 2, mentions: 2 })).toBe('(2) #dev - parade')
  })
})

describe('a notification', () => {
  const mention = (id: number) => ({ id, thread: 1, channel: 'dev', by: CLAUDE, text: `m${id}` })
  it('is raised once per mention, only while the tab is hidden', () => {
    let step = notifying([mention(3), mention(5)], 4, true)
    expect(step).toEqual({ show: [mention(5)], raised: 5 })
    step = notifying([mention(3), mention(5)], step.raised, true)
    expect(step.show).toEqual([])
    step = notifying([mention(5), mention(8)], step.raised, false)
    expect(step).toEqual({ show: [], raised: 8 })
    expect(notifying([mention(8)], step.raised, true).show).toEqual([])
    expect(notifying([], 2, true)).toEqual({ show: [], raised: 2 })
  })
})

describe('a mention', () => {
  const event = (by: { principal: string; profile: string | null }, mentions: string[]) => ({ seq: 9, type: 'message.posted', by, channel: 'dev', thread: 4, data: { re: 4, text: 'hi', mentions } })
  it('is what muster recorded, from your own principal: you, or one of your agents', () => {
    expect(postOf(event({ principal: ME, profile: 'claude' }, [ME]), ME)?.mentionsMe).toBe(true)
    expect(postOf(event({ principal: ME, profile: 'claude' }, []), ME)?.mentionsMe).toBe(false)
  })
  it('never comes from outside, nor from you', () => {
    expect(postOf(event({ principal: 'local:user:zed', profile: null }, [ME]), ME)?.mentionsMe).toBe(false)
    expect(postOf(event({ principal: 'lin:user:u-nico', profile: null }, [ME]), ME)?.mentionsMe).toBe(false)
    expect(postOf(event({ principal: ME, profile: null }, [ME]), ME)?.mentionsMe).toBe(false)
  })
})

describe('a mark', () => {
  it('only moves forward', () => {
    const marks = advance(advance(emptyMarks(1), { channel: 'dev', root: 5 }), { thread: 3, reply: 9 })
    expect(marks).toEqual({ since: 1, channels: { dev: 5 }, threads: { 3: 9 } })
    expect(advance(marks, { channel: 'dev', root: 4 })).toBe(marks)
    expect(advance(marks, { thread: 3, reply: 8 })).toBe(marks)
  })
  it('is held to its shape', () => {
    expect(markAsk({ channel: 'dev/api', root: 3 })).toEqual({ channel: 'dev/api', root: 3 })
    expect(markAsk({ thread: 3, reply: 3 })).toEqual({ thread: 3, reply: 3 })
    for (const bad of [null, [], 'x', {}, { channel: 'dev', root: 3, thread: 3 }, { channel: 'dev', root: '3' }, { channel: '../x', root: 3 }, { channel: 'dev', root: 0 }, { channel: 'dev', root: 1.5 }, { thread: 3, reply: 2 }, { thread: 3 }, { thread: -1, reply: 4 }, { channel: 'dev', root: 3, extra: 1 }])
      expect(markAsk(bad)).toBeNull()
  })
  it('goes back to just before a reply, in its thread, and never forward', () => {
    const marks = { since: 1, channels: { dev: 9 }, threads: { 3: 9 } }
    const back = rewind(marks, { id: 6, channel: 'dev', thread: 3, root: false })
    expect(back).toEqual({ since: 1, channels: { dev: 9 }, threads: { 3: 5 } })
    expect([reply(4, 3), reply(6, 3), reply(8, 3)].filter((one) => isUnread(one, back, ME)).map((one) => one.id)).toEqual([6, 8])
    // Already unread from before it: nothing moves.
    expect(rewind(back, { id: 8, channel: 'dev', thread: 3, root: false })).toBe(back)
    // A thread never opened is unread from `since` already.
    expect(rewind(emptyMarks(1), { id: 6, channel: 'dev', thread: 3, root: false })).toEqual(emptyMarks(1))
  })
  it('for a thread\'s first message, goes back in its channel and in the thread itself', () => {
    const marks = { since: 1, channels: { dev: 9, ops: 9 }, threads: { 3: 9, 7: 9 } }
    const back = rewind(marks, { id: 3, channel: 'dev', thread: 3, root: true })
    expect(back).toEqual({ since: 1, channels: { dev: 2, ops: 9 }, threads: { 3: 2, 7: 9 } })
    expect([post(3), reply(4, 3), post(7), reply(8, 7)].filter((one) => isUnread(one, back, ME)).map((one) => one.id)).toEqual([3, 4])
    expect(summarize([post(3), reply(4, 3)], back, ME).channels.dev).toEqual({ threads: 1, replies: 1, mentions: 0 })
    // A look moves it forward again, as before.
    expect(advance(back, { thread: 3, reply: 4 }).threads[3]).toBe(4)
  })
  it('is asked for by a message\'s ID alone', () => {
    expect(unreadAsk({ unread: 4 })).toEqual({ unread: 4 })
    for (const bad of [null, [], {}, { unread: 0 }, { unread: '4' }, { unread: 1.5 }, { unread: 4, thread: 3 }, { unread: -2 }]) expect(unreadAsk(bad)).toBeNull()
  })
  it('read from a file keeps only what has the shape', () => {
    expect(marksOf({ since: 2, channels: { dev: 3, '../x': 4, ok: 'no' }, threads: { 5: 6, x: 7, 8: -1 } })).toEqual({ since: 2, channels: { dev: 3 }, threads: { 5: 6 } })
    expect(marksOf({ channels: {} })).toBeNull()
  })
})

describe('/api/reads', () => {
  let dir: string
  let team: Board
  let me: string
  let env: Record<string, string>
  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'parade-reads-'))
    team = board({ dir: join(dir, 'board') })
    me = (await team.whoami()).principal
    env = { PARADE_STATE: join(dir, 'state') }
  })
  afterEach(() => {
    team.close()
    rmSync(dir, { recursive: true, force: true })
  })

  const HOST = '127.0.0.1:4310'
  const get = async (): Promise<Reads> => ((await (await handle(team, new Request(`http://${HOST}/api/reads`, { headers: { host: HOST } }), env)).json()) as { ok: Reads }).ok
  const send = (body: unknown, headers: Record<string, string> = {}) =>
    handle(team, new Request(`http://${HOST}/api/reads`, { method: 'POST', headers: { host: HOST, origin: `http://${HOST}`, 'content-type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) }), env)
  const mark = async (body: unknown): Promise<Reads> => {
    const response = await send(body)
    expect(response.status).toBe(200)
    return ((await response.json()) as { ok: Reads }).ok
  }

  it('starts from where the board stands, then counts what an agent writes, until it is marked', async () => {
    expect(await get()).toEqual({ rev: 0, cursor: 0, channels: {}, threads: {}, mentions: [] })
    const old = await team.as('claude').post({ channel: 'dev', text: 'before parade looked' })
    expect((await get()).channels).toEqual({})

    const root = await team.post({ channel: 'dev', text: 'mine' })
    const answer = await team.as('claude').reply({ to: root.id, text: `done, @[${me}]` })
    await team.as('claude').reply({ to: old.id, text: 'and here' })
    const fresh = await team.as('claude').post({ channel: 'dev', text: 'a new thread' })
    let reads = await get()
    expect(reads.channels.dev).toEqual({ threads: 1, replies: 2, mentions: 1 })
    expect(reads.threads[root.id]).toEqual({ root: false, replies: 1, mentions: 1, after: old.id })
    expect(reads.mentions).toEqual([{ id: answer.id, thread: root.id, channel: 'dev', by: `${me}+claude`, text: `done, @[${me}]` }])

    reads = await mark({ thread: root.id, reply: answer.id })
    expect(reads.channels.dev).toEqual({ threads: 1, replies: 1, mentions: 0 })
    expect(reads.rev).toBe(1)
    reads = await mark({ channel: 'dev', root: fresh.id })
    expect(reads.channels.dev).toEqual({ threads: 0, replies: 1, mentions: 0 })
    expect(Object.keys(reads.threads)).toEqual([String(old.id)])
    // A mark that would go back is taken and changes nothing.
    expect((await mark({ thread: root.id, reply: root.id })).rev).toBe(2)
  })

  it('keeps the marks in a file of parade\'s own, written whole', async () => {
    const root = await team.as('claude').post({ channel: 'dev', text: 'one' })
    await get()
    await team.as('claude').reply({ to: root.id, text: 'two' })
    await mark({ thread: root.id, reply: root.id + 1 })
    const file = readsFile(env, (await team.whoami()).where)
    expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({ rev: 1, since: root.id, threads: { [root.id]: root.id + 1 } })
    expect(statSync(file).mode & 0o777).toBe(0o600)
    expect(readdirSync(join(file, '..'))).toEqual([file.split('/').at(-1)])
  })

  it('starts afresh on a board made again at the same place', async () => {
    await team.post({ channel: 'dev', text: 'first board' })
    await get()
    for (let n = 0; n < 4; n++) await team.as('claude').post({ channel: 'dev', text: `old ${n}` })
    await mark({ channel: 'dev', root: await team.head() })
    expect((await get()).channels).toEqual({})
    team.close()
    rmSync(join(dir, 'board'), { recursive: true, force: true })
    await new Promise((wait) => setTimeout(wait, 5))

    team = board({ dir: join(dir, 'board') })
    await team.post({ channel: 'dev', text: 'second board' })
    await get()
    const next = await team.as('claude').post({ channel: 'dev', text: 'new here' })
    // Under the first board's marks this would read as seen: its channel was marked past this ID.
    expect(next.id).toBeLessThan(5)
    const reads = await get()
    expect(reads.channels.dev).toEqual({ threads: 1, replies: 0, mentions: 0 })
    expect(reads.rev).toBe(0)
  })

  it('reads the log again after a read of it failed', async () => {
    await team.post({ channel: 'dev', text: 'start' })
    await get()
    await team.as('claude').post({ channel: 'dev', text: 'news' })
    const real = team
    let fail = true
    const events: Board['events'] = (request) => (request?.filter && fail ? ((fail = false), Promise.reject(new Error('the board went away'))) : real.events(request))
    team = new Proxy(real, { get: (target, name) => (name === 'events' ? events : Reflect.get(target, name)) })
    try {
      // The first look at the log fails; the next one reads it again from where it was.
      const first = await handle(team, new Request(`http://${HOST}/api/reads`, { headers: { host: HOST } }), env)
      expect(first.status).toBe(500)
      expect((await get()).channels.dev).toEqual({ threads: 1, replies: 0, mentions: 0 })
    } finally {
      team = real
    }
  })

  it('lets go of a deleted message', async () => {
    await team.post({ channel: 'dev', text: 'start' })
    await get()
    const gone = await team.as('claude').post({ channel: 'dev', text: 'oops' })
    expect((await get()).channels.dev?.threads).toBe(1)
    await team.as('claude').remove({ id: gone.id })
    expect((await get()).channels).toEqual({})
  })

  it('takes a mark only from this page, as JSON, of something on the board', async () => {
    const root = await team.post({ channel: 'dev', text: 'here' })
    await get()
    expect((await send({ channel: 'dev', root: root.id }, { origin: 'http://evil.test' })).status).toBe(403)
    expect((await handle(team, new Request(`http://${HOST}/api/reads`, { method: 'POST', headers: { host: HOST, 'content-type': 'application/json' }, body: '{}' }), env)).status).toBe(403)
    expect((await handle(team, new Request('http://evil.test/api/reads', { headers: { host: 'evil.test' } }), env)).status).toBe(403)
    expect((await send({ channel: 'dev', root: root.id }, { 'content-type': 'text/plain' })).status).toBe(415)
    for (const bad of ['{', { channel: 'dev', root: root.id, threads: {} }, { channel: 'nowhere', root: root.id }, { channel: 'dev', root: root.id + 50 }, { thread: root.id + 50, reply: root.id + 50 }, { thread: root.id, reply: root.id + 50 }, `{"channel":"dev","root":1,"x":"${'a'.repeat(2000)}"}`]) {
      const response = await send(bad)
      expect(response.status, JSON.stringify(bad).slice(0, 80)).toBe(400)
      expect(((await response.json()) as { error: { reason: string } }).error.reason).toBe('invalid')
    }
    // A reply is not a thread.
    const answer = await team.as('claude').reply({ to: root.id, text: 'x' })
    expect((await send({ thread: answer.id, reply: answer.id })).status).toBe(400)
  })

  it('makes a reply new again, and a thread\'s first message, until it is read again', async () => {
    const start = await team.post({ channel: 'dev', text: 'start' })
    await get()
    const root = await team.post({ channel: 'dev', text: 'mine' })
    const first = await team.as('claude').reply({ to: root.id, text: 'one' })
    const second = await team.as('claude').reply({ to: root.id, text: 'two' })
    const other = await team.as('claude').post({ channel: 'dev', text: 'another thread' })
    await mark({ thread: root.id, reply: second.id })
    await mark({ channel: 'dev', root: other.id })
    expect((await get()).channels).toEqual({})

    // From the second reply: the first stays read.
    let reads = await mark({ unread: second.id })
    expect(reads.channels.dev).toEqual({ threads: 0, replies: 1, mentions: 0 })
    expect(reads.threads[root.id]).toEqual({ root: false, replies: 1, mentions: 0, after: first.id })
    expect(reads.rev).toBe(3)
    // Held as the file says, after the answer too.
    expect((await get()).channels.dev).toEqual({ threads: 0, replies: 1, mentions: 0 })

    // From the thread's first message: it and both replies, and, like any thread past the channel's mark that was
    // never opened, the agent's thread after it. Your own first message is never new.
    reads = await mark({ unread: root.id })
    expect(reads.channels.dev).toEqual({ threads: 1, replies: 2, mentions: 0 })
    expect(reads.threads[root.id]).toEqual({ root: false, replies: 2, mentions: 0, after: root.id - 1 })
    expect(reads.threads[other.id]).toEqual({ root: true, replies: 0, mentions: 0, after: start.id })
    expect(JSON.parse(readFileSync(readsFile(env, (await team.whoami()).where), 'utf8'))).toMatchObject({ channels: { dev: root.id - 1 }, threads: { [root.id]: root.id - 1 } })
    // Already new: asking again changes nothing.
    expect((await mark({ unread: other.id })).rev).toBe(reads.rev)

    // Opening it again reads it again.
    reads = await mark({ thread: root.id, reply: second.id })
    expect(reads.channels.dev).toEqual({ threads: 1, replies: 0, mentions: 0 })
  })

  it('takes "unread" only from this page, of a message on the board since parade kept marks', async () => {
    const old = await team.post({ channel: 'dev', text: 'before parade looked' })
    await get()
    const root = await team.as('claude').post({ channel: 'dev', text: 'here' })
    const gone = await team.as('claude').reply({ to: root.id, text: 'soon gone' })
    await team.as('claude').remove({ id: gone.id })
    expect((await send({ unread: root.id }, { origin: 'http://evil.test' })).status).toBe(403)
    expect((await handle(team, new Request(`http://${HOST}/api/reads`, { method: 'POST', headers: { host: HOST, 'content-type': 'application/json' }, body: JSON.stringify({ unread: root.id }) }), env)).status).toBe(403)
    expect((await send({ unread: root.id }, { 'content-type': 'text/plain' })).status).toBe(415)
    for (const bad of [{ unread: old.id }, { unread: gone.id }, { unread: root.id + 50 }, { unread: root.id, thread: root.id }, { unread: String(root.id) }]) {
      const response = await send(bad)
      expect(response.status, JSON.stringify(bad)).toBe(400)
      expect(((await response.json()) as { error: { reason: string } }).error.reason).toBe('invalid')
    }
    expect((await get()).rev).toBe(0)
  })

  it('asks another device for the key, for a read and for a mark', async () => {
    const lan = { ...env, ALLOW_HOSTS: '192.168.1.20', PARADE_KEY: 'sesame' }
    const at = '192.168.1.20:4310'
    expect((await handle(team, new Request(`http://${at}/api/reads`, { headers: { host: at } }), lan)).status).toBe(401)
    expect((await handle(team, new Request(`http://${at}/api/reads`, { headers: { host: at, cookie: 'parade_key=sesame' } }), lan)).status).toBe(200)
  })
})
