import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { board, type Board } from '@openmuster/muster'
import { activityOf, choose, followAsk, followedThreads, follows, followsOf, latest, listOf, MAX_ACTIVITY, MAX_FOLLOWS, type ActivityItem, type Mentioned, type Summary, type ThreadRow } from '../lib/follow.ts'
import { handleActivity as activityRoute, handle as threadsRoute } from '../lib/follow-store.ts'
import { handle as readsRoute, readsFile } from '../lib/reads-store.ts'

const ME = 'local:user:ada'
const by = (profile: string | null, principal = ME) => ({ principal, profile })
const summary = (id: number, last: number | null, more: Partial<Summary['message']> = {}): Summary => ({
  message: { id, channel: 'dev', text: `thread ${id}`, mentions: [], by: by('claude'), ...more },
  replies: last === null ? 0 : 1,
  last: last === null ? null : { id: last, at: `t${last}`, text: `reply ${last}`, mentions: [], by: by('claude') },
})

describe('what you follow', () => {
  it('is your own choice when you made one, else whether you wrote in the thread or were named there', () => {
    expect(follows(undefined, true)).toBe(true)
    expect(follows(undefined, false)).toBe(false)
    expect(follows(false, true)).toBe(false)
    expect(follows(true, false)).toBe(true)
  })

  it('lists followed threads with replies, the latest reply first, with what is unread in each', () => {
    const threads = [summary(1, 9), summary(2, 4), summary(3, null), summary(5, 12, { channel: 'ops' }), summary(6, 7)]
    const rows = followedThreads(threads, { chosen: { 6: false, 2: true }, involved: (thread) => thread !== 2, unread: { 5: { root: false, replies: 2, mentions: 1, after: 5 } } })
    expect(rows.map((row) => row.thread)).toEqual([5, 1, 2])
    expect(rows[0]).toEqual({ thread: 5, channel: 'ops', text: 'thread 5', replies: 1, last: { id: 12, by: `${ME}+claude`, at: 't12' }, unread: 2, mentions: 1, with: [`${ME}+claude`] })
    expect(rows[1]?.unread).toBe(0)
  })

  it('says who is in each thread: the latest reply\'s writer, who started it, then who it names, each once', () => {
    const [row] = followedThreads([summary(4, 9, { by: by(null), mentions: [`${ME}+lead`, `${ME}+claude`] })], { chosen: {}, involved: () => true, unread: {} })
    expect(row?.with).toEqual([`${ME}+claude`, ME, `${ME}+lead`])
  })

  it('sends the start of a long first message, as the board wrote it', () => {
    const [row] = followedThreads([summary(1, 2, { text: 'x'.repeat(1000) })], { chosen: {}, involved: () => true, unread: {} }) as [ThreadRow]
    expect(row.text).toHaveLength(300)
    expect(row.text.endsWith('…')).toBe(true)
  })

  it('looks through the latest active threads of every channel, the latest first', () => {
    expect(latest([[summary(1, 9), summary(2, null)], [summary(4, 5), summary(7, null)]], 3).map((thread) => thread.message.id)).toEqual([1, 7, 4])
  })

  it('keeps a choice, leaving a thread as well as following one, and only so many', () => {
    const chosen = choose(choose({}, { thread: 4, follow: true }), { thread: 9, follow: false })
    expect(chosen).toEqual({ 4: true, 9: false })
    expect(choose(chosen, { thread: 4, follow: true })).toBe(chosen)
    expect(choose(chosen, { thread: 4, follow: false })).toEqual({ 4: false, 9: false })
    const many = Object.fromEntries(Array.from({ length: MAX_FOLLOWS }, (_, index) => [index + 1, true]))
    const next = choose(many, { thread: MAX_FOLLOWS + 1, follow: true })
    expect(Object.keys(next)).toHaveLength(MAX_FOLLOWS)
    expect(next[1]).toBeUndefined()
  })

  it('takes a follow only in its shape, and reads one from a file the same way', () => {
    expect(followAsk({ thread: 3, follow: false })).toEqual({ thread: 3, follow: false })
    for (const bad of [null, [], {}, { thread: 3 }, { thread: 3, follow: 'yes' }, { thread: 0, follow: true }, { thread: 1.5, follow: true }, { thread: 3, follow: true, reply: 3 }])
      expect(followAsk(bad)).toBeNull()
    expect(followsOf({ 3: true, 4: false, x: true, 0: true, 5: 'yes' })).toEqual({ 3: true, 4: false })
    expect(followsOf(undefined)).toEqual({})
  })

  it('is a list in the address only by its name', () => {
    expect(listOf('threads')).toBe('threads')
    expect(listOf('board')).toBeNull()
    expect(listOf(null)).toBeNull()
  })
})

describe('/api/threads', () => {
  let dir: string
  let team: Board
  let me: string
  let env: Record<string, string>
  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'parade-follow-'))
    team = board({ dir: join(dir, 'board') })
    me = (await team.whoami()).principal
    env = { PARADE_STATE: join(dir, 'state') }
  })
  afterEach(() => {
    team.close()
    rmSync(dir, { recursive: true, force: true })
  })

  const HOST = '127.0.0.1:4310'
  const list = async (): Promise<ThreadRow[]> => {
    const response = await threadsRoute(team, new Request(`http://${HOST}/api/threads`, { headers: { host: HOST } }), env)
    expect(response.status).toBe(200)
    return ((await response.json()) as { ok: { threads: ThreadRow[] } }).ok.threads
  }
  const one = async (thread: number) => ((await (await threadsRoute(team, new Request(`http://${HOST}/api/threads?t=${thread}`, { headers: { host: HOST } }), env)).json()) as { ok: { following: boolean; chosen: boolean } }).ok
  const send = (body: unknown, headers: Record<string, string> = {}) =>
    readsRoute(team, new Request(`http://${HOST}/api/reads`, { method: 'POST', headers: { host: HOST, origin: `http://${HOST}`, 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) }), env)
  // Another principal on the same board: a person who isn't you, or a comment synced in from outside.
  const outside = (request: { channel: string; text: string } | { to: number; text: string }) =>
    'to' in request ? team.backend.reply({ principal: 'local:user:zed', profile: null }, request) : team.backend.post({ principal: 'local:user:zed', profile: null }, request)

  it('lists the threads you wrote in or were named in, across channels, the latest reply first', async () => {
    const mine = await team.post({ channel: 'dev', text: 'my question' })
    const theirs = await team.as('claude').post({ channel: 'ops', text: 'an agent\'s thread' })
    const named = await team.as('claude').post({ channel: 'studio', text: `look, @[${me}]` })
    const elsewhere = await team.as('claude').post({ channel: 'dev', text: 'nothing to do with you' })
    const shouted = await outside({ channel: 'dev', text: `from outside, @[${me}]` })
    const quiet = await team.post({ channel: 'dev', text: 'no one answered' })
    await team.reply({ to: theirs.id, text: 'I chimed in' })
    for (const root of [elsewhere, shouted, named]) await team.as('claude').reply({ to: root.id, text: 'a reply' })
    await team.as('claude').reply({ to: theirs.id, text: 'thanks' })
    await team.as('claude').reply({ to: mine.id, text: 'an answer' })
    void quiet

    const rows = await list()
    expect(rows.map((row) => [row.channel, row.thread])).toEqual([['dev', mine.id], ['ops', theirs.id], ['studio', named.id]])
    expect(rows[0]).toMatchObject({ text: 'my question', replies: 1, last: { by: `${me}+claude` } })
    expect(typeof rows[0]?.last.at).toBe('string')
  })

  it('counts the unread replies by the read state, and lets you follow or leave a thread', async () => {
    const theirs = await team.as('claude').post({ channel: 'dev', text: 'not yours' })
    await list()
    await team.as('claude').reply({ to: theirs.id, text: 'one' })
    const two = await team.as('claude').reply({ to: theirs.id, text: 'two' })
    expect(await list()).toEqual([])
    expect(await one(theirs.id)).toEqual({ thread: theirs.id, following: false, chosen: false })

    expect((await send({ thread: theirs.id, follow: true })).status).toBe(200)
    expect(await one(theirs.id)).toEqual({ thread: theirs.id, following: true, chosen: true })
    expect((await list()).map((row) => [row.thread, row.unread])).toEqual([[theirs.id, 2]])
    // A mark taken after keeps the choice: both are written to the same file.
    expect((await send({ thread: theirs.id, reply: two.id })).status).toBe(200)
    expect((await list()).map((row) => [row.thread, row.unread])).toEqual([[theirs.id, 0]])
    const file = JSON.parse(readFileSync(readsFile(env, (await team.whoami()).where), 'utf8')) as { follow: unknown; rev: number }
    expect(file).toMatchObject({ follow: { [theirs.id]: true }, rev: 2 })

    // Leaving a thread you wrote in beats having written there.
    const mine = await team.post({ channel: 'dev', text: 'mine' })
    await team.as('claude').reply({ to: mine.id, text: 'answer' })
    expect((await list()).map((row) => row.thread)).toEqual([mine.id, theirs.id])
    await send({ thread: mine.id, follow: false })
    expect((await list()).map((row) => row.thread)).toEqual([theirs.id])
    expect(await one(mine.id)).toMatchObject({ following: false, chosen: true })
  })

  it('lets go of a thread you are in only by a message that was deleted', async () => {
    const theirs = await team.as('claude').post({ channel: 'dev', text: 'a thread' })
    const said = await team.reply({ to: theirs.id, text: 'oops, wrong thread' })
    await team.as('claude').reply({ to: theirs.id, text: 'hm?' })
    expect((await list()).map((row) => row.thread)).toEqual([theirs.id])
    await team.remove({ id: said.id })
    expect(await list()).toEqual([])
  })

  it('looks only through the latest active threads', async () => {
    const old = await team.post({ channel: 'dev', text: 'long ago' })
    await team.as('claude').reply({ to: old.id, text: 'answered' })
    for (let n = 0; n < 200; n++) await team.as('claude').post({ channel: n % 2 ? 'dev' : 'ops', text: `busy ${n}` })
    expect(await list()).toEqual([])
    await team.as('claude').reply({ to: old.id, text: 'and again' })
    expect((await list()).map((row) => row.thread)).toEqual([old.id])
  })

  it('takes a follow only of a thread on the board, from this page, and is read like the rest of the board', async () => {
    const root = await team.post({ channel: 'dev', text: 'here' })
    const answer = await team.as('claude').reply({ to: root.id, text: 'x' })
    for (const bad of [{ thread: answer.id, follow: true }, { thread: root.id + 50, follow: true }, { thread: root.id, follow: 'yes' }, { thread: root.id, follow: true, reply: root.id }]) {
      const response = await send(bad)
      expect(response.status, JSON.stringify(bad)).toBe(400)
    }
    expect((await send({ thread: root.id, follow: true }, { origin: 'http://evil.test' })).status).toBe(403)
    expect((await threadsRoute(team, new Request(`http://${HOST}/api/threads?t=x`, { headers: { host: HOST } }), env)).status).toBe(400)
    const lan = { ...env, ALLOW_HOSTS: '192.168.1.20', PARADE_KEY: 'sesame' }
    const at = '192.168.1.20:4310'
    expect((await threadsRoute(team, new Request(`http://${at}/api/threads`, { headers: { host: at } }), lan)).status).toBe(401)
    expect((await threadsRoute(team, new Request(`http://${at}/api/threads`, { headers: { host: at, cookie: 'parade_key=sesame' } }), lan)).status).toBe(200)
  })
})

describe('activity', () => {
  const marks = { since: 1, channels: {}, threads: { 3: 9 } }
  const mention = (id: number, thread: number, more: Partial<Mentioned> = {}): Mentioned => ({ id, channel: 'ops', thread, root: id === thread, by: `${ME}+claude`, mentionsMe: true, text: `m${id}`, at: `t${id}`, ...more })
  const given = (more: Partial<Parameters<typeof activityOf>[2]> = {}) => ({ chosen: {}, involved: () => true, me: ME, marks, unread: {}, ...more })

  it('lists mentions of you and the latest answer in each thread you follow, the newest first', () => {
    const threads = [summary(3, 8), summary(4, 12), summary(5, 20)]
    const { items, unread } = activityOf([mention(6, 6), mention(9, 3)], threads, given({ involved: (thread) => thread !== 5, unread: { 4: { root: false, replies: 2, mentions: 0, after: 1 } } }))
    expect(items.map((item) => [item.kind, item.id, item.unread])).toEqual([['reply', 12, true], ['mention', 9, false], ['reply', 8, false], ['mention', 6, true]])
    expect(items[0]).toMatchObject({ thread: 4, channel: 'dev', by: `${ME}+claude`, text: 'reply 12', at: 't12', replies: 2, root: 'thread 4' })
    expect(unread).toBe(2)
  })

  it('lists a reply that names you once, as the mention, and none whose last word is yours or that you left', () => {
    const threads = [summary(3, 10), { ...summary(4, 11), last: { id: 11, at: 't11', text: 'me', mentions: [], by: by(null) } }, summary(5, 12)]
    const { items } = activityOf([mention(10, 3)], threads, given({ chosen: { 5: false } }))
    expect(items.map((item) => [item.kind, item.id])).toEqual([['mention', 10]])
  })

  it('keeps only the newest', () => {
    const many = Array.from({ length: MAX_ACTIVITY + 5 }, (_, index) => mention(index + 2, index + 2))
    const { items } = activityOf(many, [], given())
    expect(items).toHaveLength(MAX_ACTIVITY)
    expect(items.at(-1)?.id).toBe(7)
  })
})

describe('/api/for-me', () => {
  let dir: string
  let team: Board
  let me: string
  let env: Record<string, string>
  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'parade-for-me-'))
    team = board({ dir: join(dir, 'board') })
    me = (await team.whoami()).principal
    env = { PARADE_STATE: join(dir, 'state') }
  })
  afterEach(() => {
    team.close()
    rmSync(dir, { recursive: true, force: true })
  })

  const HOST = '127.0.0.1:4310'
  const get = async (): Promise<{ items: ActivityItem[]; unread: number }> => {
    const response = await activityRoute(team, new Request(`http://${HOST}/api/for-me`, { headers: { host: HOST } }), env)
    expect(response.status).toBe(200)
    return ((await response.json()) as { ok: { items: ActivityItem[]; unread: number } }).ok
  }
  const mark = (body: unknown) =>
    readsRoute(team, new Request(`http://${HOST}/api/reads`, { method: 'POST', headers: { host: HOST, origin: `http://${HOST}`, 'content-type': 'application/json' }, body: JSON.stringify(body) }), env)

  it('brings an agent\'s question to you wherever it was asked, and answers in your threads, unread until opened', async () => {
    await team.post({ channel: 'dev', text: 'start' })
    expect(await get()).toEqual({ cursor: expect.any(Number), items: [], unread: 0, questions: [] })
    const mine = await team.post({ channel: 'dev', text: 'my thread' })
    const elsewhere = await team.as('claude').post({ channel: 'deep/nested', text: 'working on it' })
    const asked = await team.as('claude').reply({ to: elsewhere.id, text: `which region, @[${me}]?` })
    await team.backend.post({ principal: 'local:user:zed', profile: null }, { channel: 'dev', text: `from outside, @[${me}]` })
    const answer = await team.as('claude').reply({ to: mine.id, text: 'done' })

    let now = await get()
    expect(now.items.map((item) => [item.kind, item.id, item.channel, item.unread])).toEqual([['reply', answer.id, 'dev', true], ['mention', asked.id, 'deep/nested', true]])
    expect(now.items[1]).toMatchObject({ thread: elsewhere.id, by: `${me}+claude`, text: `which region, @[${me}]?`, root: null })
    expect(now.unread).toBe(2)

    // Opening the thread marks it read, here as everywhere.
    expect((await mark({ thread: elsewhere.id, reply: asked.id })).status).toBe(200)
    now = await get()
    expect(now.items.map((item) => [item.id, item.unread])).toEqual([[answer.id, true], [asked.id, false]])
    expect(now.unread).toBe(1)

    // Your own answer is the last word: nothing new there.
    await team.reply({ to: mine.id, text: 'thanks' })
    expect((await get()).items.map((item) => item.id)).toEqual([asked.id])
  })

  it('keeps a mention\'s text as edited, lets one deleted go, and drops a thread you left', async () => {
    await team.post({ channel: 'dev', text: 'start' })
    await get()
    const theirs = await team.as('claude').post({ channel: 'dev', text: `a question for @[${me}]` })
    const mine = await team.post({ channel: 'dev', text: 'mine' })
    await team.as('claude').reply({ to: mine.id, text: 'answered' })
    expect((await get()).items.map((item) => item.kind)).toEqual(['reply', 'mention'])
    await team.as('claude').edit({ id: theirs.id, text: `the question, put better, @[${me}]` })
    expect((await get()).items[1]?.text).toBe(`the question, put better, @[${me}]`)
    await team.as('claude').remove({ id: theirs.id })
    expect((await mark({ thread: mine.id, follow: false })).status).toBe(200)
    expect(await get()).toMatchObject({ items: [], unread: 0 })
  })

  it('is read like the rest of the board', async () => {
    const lan = { ...env, ALLOW_HOSTS: '192.168.1.20', PARADE_KEY: 'sesame' }
    const at = '192.168.1.20:4310'
    expect((await activityRoute(team, new Request(`http://${at}/api/for-me`, { headers: { host: at } }), lan)).status).toBe(401)
    expect((await activityRoute(team, new Request('http://evil.test/api/for-me', { headers: { host: 'evil.test' } }), env)).status).toBe(403)
  })
})
