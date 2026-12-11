import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { board, type Board } from '@openmuster/muster'
import { members } from '../lib/roster.ts'
import { fit, jumps, keepRecent, lastWrote, latestOnly, MAX_RECENT, parseSearch, readRecent, recentKey, searchBoard, snippet, type RecentStore } from '../lib/search.ts'

describe('a search as typed', () => {
  it('takes its words apart from the operators it can honour', () => {
    expect(parseSearch('deploy the poster from:@Claude in:#dev has:file is:thread')).toEqual({ words: ['deploy', 'the', 'poster'], from: ['claude'], in: ['dev'], has: ['file'], is: ['thread'], ignored: [] })
  })
  it('keeps a subtree, and sets aside what it can\'t honour rather than search for it as words', () => {
    expect(parseSearch('in:design/ has:link is:task before:2026-01-01 in:Not_A_Channel! words')).toEqual({ words: ['words'], from: [], in: ['design/'], has: [], is: [], ignored: ['has:link', 'is:task', 'before:2026-01-01', 'in:Not_A_Channel!'] })
  })
  it('reads quotes as words, since the board matches words, and an address as words too', () => {
    expect(parseSearch('"the poster" https://x.test/a').words).toEqual(['the', 'poster', 'https://x.test/a'])
    expect(parseSearch('   ').words).toEqual([])
    expect(parseSearch('"unclosed quote').words).toEqual(['unclosed', 'quote'])
  })
})

describe('jumping', () => {
  const roster = members('local:user:ada')
  it('scores a whole name over a prefix over a word inside over anywhere over letters in order', () => {
    const order = ['dev', 'devops', 'web/dev', 'webdev', 'd-e-v'].map((name) => fit(name, 'dev')!)
    expect(order).toEqual([...order].sort((a, b) => b - a))
    expect(fit('studio', 'dev')).toBeNull()
  })
  it('puts a prefix ahead of a substring even when the substring was opened lately', () => {
    const found = jumps('dev', ['webdev', 'devops'], [], ['webdev'], null)
    expect(found).toEqual([{ kind: 'channel', path: 'devops' }, { kind: 'channel', path: 'webdev' }])
  })
  it('puts a recent channel first among equals, and with nothing typed lists recents first, never the one you are in', () => {
    expect(jumps('d', ['dx', 'dy'], [], ['dy'], null)[0]).toEqual({ kind: 'channel', path: 'dy' })
    expect(jumps('', ['a', 'b', 'c', 'd'], [], ['c', 'gone', 'a'], 'a').map((jump) => (jump.kind === 'channel' ? jump.path : ''))).toEqual(['c', 'b', 'd'])
  })
  it('offers the lists beside the channels by name, and only when typed for', () => {
    const views = [{ list: 'threads', name: 'Threads' }, { list: 'activity', name: 'Activity' }]
    expect(jumps('activ', ['actions', 'dev'], [], [], null, { views })).toEqual([{ kind: 'view', list: 'activity', name: 'Activity' }])
    expect(jumps('', ['dev'], [], [], null, { views })).toEqual([{ kind: 'channel', path: 'dev' }])
  })
  it('finds people and agents by name or profile', () => {
    expect(jumps('@clau', [], roster, [], null)).toEqual([{ kind: 'member', member: roster[1] }])
    // Ada by her name first; Lead's profile, parade-lead, holds the letters in order too.
    expect(jumps('ada', [], roster, [], null)[0]).toEqual({ kind: 'member', member: roster[0] })
  })
})

describe('recent channels', () => {
  const memory = (): RecentStore & { items: Map<string, string> } => {
    const items = new Map<string, string>()
    return { items, getItem: (key) => items.get(key) ?? null, setItem: (key, value) => void items.set(key, value) }
  }
  it('keep the latest first, once each, up to a few, per board person', () => {
    const store = memory()
    const key = recentKey('local:ada')
    for (const path of ['a', 'b', 'a', ...Array.from({ length: MAX_RECENT }, (_, n) => `c${n}`)]) keepRecent(store, key, path)
    const list = readRecent(store, key)
    expect(list).toHaveLength(MAX_RECENT)
    expect(list[0]).toBe(`c${MAX_RECENT - 1}`)
    expect(new Set(list).size).toBe(list.length)
    expect(readRecent(store, recentKey('local:bob'))).toEqual([])
  })
  it('survive a store that holds nonsense or refuses', () => {
    expect(readRecent({ getItem: () => '{not json', setItem: () => {} }, 'k')).toEqual([])
    expect(readRecent({ getItem: () => '[1, "dev", null]', setItem: () => {} }, 'k')).toEqual(['dev'])
    expect(keepRecent({ getItem: () => { throw new Error('no') }, setItem: () => { throw new Error('full') } }, 'k', 'dev')).toEqual(['dev'])
    expect(readRecent(null, 'k')).toEqual([])
  })
})

describe('answers', () => {
  it('take only the newest question\'s answer: an older one arriving late is dropped', () => {
    const asks = latestOnly()
    const first = asks.ask()
    const second = asks.ask()
    expect(asks.isLatest(first)).toBe(false)
    expect(asks.isLatest(second)).toBe(true)
  })
  it('show a line around the first word found', () => {
    const text = `${'a '.repeat(200)}the needle is here ${'b '.repeat(200)}`
    const cut = snippet(text, ['needle'], 60)
    expect(cut).toContain('needle')
    expect(cut.startsWith('…') && cut.endsWith('…')).toBe(true)
    expect(snippet('short\n\n text', ['x'])).toBe('short text')
  })
})

describe('searching the board', () => {
  let dir: string
  let team: Board
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'parade-search-'))
    team = board({ dir })
  })
  afterEach(() => {
    team.close()
    rmSync(dir, { recursive: true, force: true })
  })
  const roster = async () => members((await team.whoami()).principal)
  const texts = (found: { messages: { text: string }[] }) => found.messages.map((message) => message.text)

  it('finds whole words, newest first, and only in the channel `in:` names, or under it', async () => {
    await team.post({ channel: 'dev', text: 'ship the poster' })
    await team.post({ channel: 'design/print', text: 'poster proofs' })
    await team.post({ channel: 'studio', text: 'a poster here too' })
    const all = await roster()
    expect(texts(await searchBoard(team, parseSearch('poster'), all))).toEqual(['a poster here too', 'poster proofs', 'ship the poster'])
    expect(texts(await searchBoard(team, parseSearch('post'), all))).toEqual([])
    expect(texts(await searchBoard(team, parseSearch('poster in:dev'), all))).toEqual(['ship the poster'])
    expect(texts(await searchBoard(team, parseSearch('poster in:design/'), all))).toEqual(['poster proofs'])
    expect(texts(await searchBoard(team, parseSearch('poster in:dev in:studio'), all))).toEqual(['a poster here too', 'ship the poster'])
  })
  it('narrows by who wrote it, with a person never matching their own agents', async () => {
    const root = await team.post({ channel: 'dev', text: 'deploy it' })
    await team.as('claude').reply({ to: root.id, text: 'deploy done' })
    const all = await roster()
    expect(texts(await searchBoard(team, parseSearch('deploy from:claude'), all))).toEqual(['deploy done'])
    expect(texts(await searchBoard(team, parseSearch('deploy from:me'), all))).toEqual(['deploy it'])
    expect(texts(await searchBoard(team, parseSearch(`deploy from:${all[0]!.name}`), all))).toEqual(['deploy it'])
    expect(texts(await searchBoard(team, parseSearch('deploy from:nobody'), all))).toEqual([])
  })
  it('narrows to replies, and to messages with a file', async () => {
    const root = await team.post({ channel: 'dev', text: 'logo draft' })
    await team.reply({ to: root.id, text: 'logo again' })
    const file = await team.filePut({ name: 'logo.png', type: 'image/png', data: Buffer.from('png').toString('base64') })
    await team.post({ channel: 'dev', text: 'logo attached', attachments: [file] })
    const all = await roster()
    expect(texts(await searchBoard(team, parseSearch('logo is:thread'), all))).toEqual(['logo again'])
    expect(texts(await searchBoard(team, parseSearch('logo has:file'), all))).toEqual(['logo attached'])
  })
  it('asks nothing for operators alone, says back what it set aside, and takes punctuation calmly', async () => {
    await team.post({ channel: 'dev', text: 'anything' })
    const all = await roster()
    expect(await searchBoard(team, parseSearch('from:me has:link'), all)).toEqual({ messages: [], ignored: ['has:link'] })
    expect(texts(await searchBoard(team, parseSearch('- " *'), all))).toEqual([])
  })
  it('finds the last message someone wrote, past a run of other people\'s, and not their agents\'', async () => {
    const principal = (await team.whoami()).principal
    const mine = await team.post({ channel: 'studio', text: 'mine' })
    for (let n = 0; n < 2_100; n++) await team.as('claude').reply({ to: mine.id, text: `agent ${n}` })
    expect((await lastWrote(team, principal))?.id).toBe(mine.id)
    expect((await lastWrote(team, `${principal}+claude`))?.text).toBe('agent 2099')
    expect(await lastWrote(team, `${principal}+nobody`)).toBeNull()
  }, 60_000)
})
