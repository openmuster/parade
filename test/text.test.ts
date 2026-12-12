import { describe, expect, it } from 'vitest'
import type { Message } from '@openmuster/muster'
import { loopback, previewFor, shown } from '../lib/preview.ts'
import { members } from '../lib/roster.ts'
import { initial, MAX_PAGES, pagesOf, reduce, sendKey, viewKey } from '../lib/store.ts'
import { fromBoard, handle, plain, toBoard, tokens } from '../lib/text.ts'
import type { Snapshot } from '../lib/snapshot.ts'

const people = members('local:user:ada')

describe('a message as pieces', () => {
  it('finds mentions, addresses, code in a line and fenced code', () => {
    expect(tokens('hi @[local:user:ada+claude], see https://x.test/a?b=1. Run `mu read 2`\n```ts\nconst a = 1\n```\nbye')).toEqual([
      { kind: 'text', text: 'hi ' },
      { kind: 'mention', id: 'local:user:ada+claude' },
      { kind: 'text', text: ', see ' },
      { kind: 'link', url: 'https://x.test/a?b=1' },
      { kind: 'text', text: '. Run ' },
      { kind: 'code', text: 'mu read 2' },
      { kind: 'text', text: '\n' },
      { kind: 'block', lang: 'ts', text: 'const a = 1' },
      { kind: 'text', text: 'bye' },
    ])
  })
  it('reads as plain text for a card: names for mentions, and a block still ends its line', () => {
    expect(plain('ask @[local:user:ada+claude]:\n```ts\n}\n```\nand after', () => 'Claude')).toBe('ask @Claude:\n}\nand after')
  })
  it('takes the line break after a fence with it, since the block already ends the line', () => {
    expect(tokens('```\na\n```\n\nafter')).toEqual([{ kind: 'block', lang: '', text: 'a' }, { kind: 'text', text: '\nafter' }])
  })
  it('keeps markup as text, and takes only http addresses as links', () => {
    expect(tokens('<img src=x onerror=alert(1)> javascript:alert(1)')).toEqual([{ kind: 'text', text: '<img src=x onerror=alert(1)> javascript:alert(1)' }])
  })
})

describe('a draft as the board takes it', () => {
  it('turns handles into actor IDs, the longest first', () => {
    expect(handle(people[1]!, people[0]!)).toBe('@ada/claude')
    expect(toBoard('@ada/claude look, and @ada too (@claude)', people)).toBe('@[local:user:ada+claude] look, and @[local:user:ada] too (@[local:user:ada+claude])')
  })
  it('leaves an address, and a name that only starts like a handle, alone', () => {
    expect(toBoard('mail ada@ada.test or @adam and @ada/claudette', people)).toBe('mail ada@ada.test or @adam and @ada/claudette')
  })
})

describe('an agent parade doesn\'t start', () => {
  const ADA = 'local:user:ada'
  const actor = (principal: string, profile: string | null) => ({ id: profile ? `${principal}+${profile}` : principal, handle: profile ?? principal.split(':').at(-1)!, principal, profile })
  const board = [actor(ADA, null), actor(ADA, 'claude'), actor(ADA, 'helper'), actor('local:user:zed', null), actor('token:bob', 'scout')]

  it('is a member after the roster, by the name it writes as and the handle muster settles', () => {
    const all = members(ADA, board)
    expect(all.map((member) => [member.id, member.kind])).toEqual([[ADA, 'person'], [`${ADA}+claude`, 'agent'], [`${ADA}+parade-lead`, 'agent'], [`${ADA}+helper`, 'connected'], ['token:bob+scout', 'connected']])
    const helper = all[3]!
    expect(helper).toMatchObject({ profile: 'helper', name: 'helper' })
    expect(helper.colour).toMatch(/^#[0-9a-f]{6}$/)
    expect(handle(helper, all[0]!)).toBe('@helper')
    expect(handle(all[4]!, all[0]!)).toBe('@scout')
  })

  it('is named by its whole ID, and given back as its handle to edit', () => {
    const all = members(ADA, board)
    const text = `ask @[${ADA}+helper] and @[token:bob+scout], not @[${ADA}+claude] alone`
    expect(toBoard('ask @helper and @scout, not @claude alone', all)).toBe(text)
    expect(fromBoard(text, all)).toBe('ask @helper and @scout, not @ada/claude alone')
    expect(toBoard(fromBoard(text, all), all)).toBe(text)
  })

  it('is told apart by whose it is when its name is taken, and by its whole ID when even that is', () => {
    const all = members(ADA, [...board, actor(ADA, 'ada'), actor('token:bob', 'claude'), actor('token:cy', 'scout'), actor('slack:user:bob', 'claude')])
    const handles = Object.fromEntries(all.map((member) => [member.id, handle(member, all[0]!)]))
    // Your own name, the roster's agent and two principals' "scout" each name someone else already.
    expect(handles[`${ADA}+ada`]).toBe('@ada/ada')
    expect(handles['token:bob+scout']).toBe('@bob/scout')
    expect(handles['token:cy+scout']).toBe('@cy/scout')
    // Two principals both ending in "bob" with a "claude": nothing shorter than the ID says which.
    expect(handles['token:bob+claude']).toBe('@[token:bob+claude]')
    expect(handles['slack:user:bob+claude']).toBe('@[slack:user:bob+claude]')
    expect(new Set(Object.values(handles)).size).toBe(all.length)
    for (const member of all) expect(toBoard(`hi ${handles[member.id]} there`, all)).toBe(`hi @[${member.id}] there`)
    expect(toBoard('@ada and @claude', all)).toBe(`@[${ADA}] and @[${ADA}+claude]`)
  })

  it('is never taken for one of the roster: only the roster is an agent', () => {
    const all = members(ADA, board)
    expect(all.filter((member) => member.kind === 'agent').map((member) => member.profile)).toEqual(['claude', 'parade-lead'])
    expect(all.filter((member) => member.kind === 'connected').map((member) => member.id)).toEqual([`${ADA}+helper`, 'token:bob+scout'])
    // The roster's own agent, written under its profile, stays the roster's and is not listed twice.
    expect(all.filter((member) => member.profile === 'claude')).toHaveLength(1)
    // The roster itself, as it was.
    expect(members(ADA)).toEqual(members(ADA, []))
  })
})

const message = (id: number, labels: Record<string, string> = {}, attachments: Message['attachments'] = [], deleted = false): Message =>
  ({ id, channel: 'dev', thread: 1, by: { principal: 'local:user:ada', profile: null }, text: '', labels, reactions: {}, attachments, blocks: [], revision: 1, deleted, at: id }) as unknown as Message

describe('what a preview opens', () => {
  const local = { protocol: 'http:', hostname: '127.0.0.1', port: '4310' }
  const lan = { protocol: 'http:', hostname: '192.168.1.20', port: '4310' }
  it.each([
    ['http://localhost:3001/', local, 'http://localhost:3001/'],
    ['http://localhost:3001/a', lan, 'http://192.168.1.20:3001/a'],
    ['https://example.test/x', lan, 'https://example.test/x'],
    ['http://127.0.0.1:4310/', local, null],
    ['http://localhost:4310/api/snapshot', local, null],
    ['http://127.1:4310/', local, null],
    ['http://[::1]:4310/', local, null],
    ['http://0.0.0.0:4310/', local, null],
    ['http://localhost:4310/', lan, null],
    ['http://192.168.1.20:4310/', lan, null],
    ['javascript:alert(1)', local, null],
    ['data:text/html,<script>1</script>', local, null],
    ['http://user:pw@localhost:3001/', local, null],
    [`http://x.test/${'a'.repeat(260)}`, local, null],
    ['not an address', local, null],
  ] as const)('%s', (label, page, want) => {
    expect(previewFor(label, page)).toBe(want)
  })
  it('opens the agents\' folders under their capability, which the label never carries (R23)', () => {
    const work = { port: 4311, cap: 'c'.repeat(32) }
    expect(previewFor('http://localhost:4311/claude/', { ...local, work })).toBe(`http://127.0.0.1:4311/${'c'.repeat(32)}/claude/`)
    expect(previewFor('http://localhost:4311/claude/a.html?x=1', { ...lan, work })).toBe(`http://192.168.1.20:4311/${'c'.repeat(32)}/claude/a.html?x=1`)
    // Once only, and nothing for another port or another host.
    expect(previewFor(`http://localhost:4311/${'c'.repeat(32)}/claude/`, { ...local, work })).toBe(`http://127.0.0.1:4311/${'c'.repeat(32)}/claude/`)
    expect(previewFor('http://localhost:3001/claude/', { ...local, work })).toBe('http://localhost:3001/claude/')
    expect(previewFor('https://example.test:4311/claude/', { ...local, work })).toBe('https://example.test:4311/claude/')
  })
  it('knows this machine by its spellings', () => {
    for (const name of ['localhost', '127.0.0.1', '127.9.9.9', '[::1]', '0.0.0.0', 'app.localhost']) expect(loopback(name)).toBe(true)
    for (const name of ['192.168.1.20', 'localhost.evil.test', '1127.0.0.1']) expect(loopback(name)).toBe(false)
  })
  it('shows the latest label that opens something, else the latest picture, else nothing', () => {
    const picture = { id: 'a'.repeat(64), name: 'a.png', type: 'image/png', size: 1 }
    const page = { id: 'b'.repeat(64), name: 'a.html', type: 'text/html', size: 1 }
    expect(shown([message(1, { preview: 'http://localhost:3001/' }), message(2, { preview: 'http://localhost:3002/' }), message(3, {}, [picture])], local)).toEqual({ kind: 'url', url: 'http://localhost:3002/', from: 2 })
    expect(shown([message(1, { preview: 'http://localhost:3001/' }), message(2, { preview: 'http://127.0.0.1:4310/' })], local)).toMatchObject({ from: 1 })
    expect(shown([message(1, {}, [picture]), message(2, {}, [page]), message(3, { preview: 'http://localhost:3001/' }, [], true)], local)).toEqual({ kind: 'picture', message: 1, file: picture })
    expect(shown([message(1, {}, [page])], local)).toEqual({ kind: 'none' })
  })
})

const snap = (cursor: number, channel = 'dev', pages = 1): Snapshot => ({ cursor, channel, channels: [], threads: [], pages, older: false, before: null, open: null, me: people[0]!, members: people, work: null, tasks: null, questions: [], newWork: null })

describe('the page\'s state', () => {
  it('never lets an older snapshot of the same view replace a newer one', () => {
    let state = reduce(initial, { type: 'view', view: viewKey('dev', null) })
    state = reduce(state, { type: 'snapshot', view: viewKey('dev', null), snapshot: snap(9) })
    state = reduce(state, { type: 'snapshot', view: viewKey('dev', null), snapshot: snap(7) })
    expect(state.snapshot?.cursor).toBe(9)
  })
  it('drops a snapshot of a view the reader has left, and takes the new view\'s whatever its cursor', () => {
    let state = reduce(initial, { type: 'view', view: viewKey('dev', null) })
    state = reduce(state, { type: 'snapshot', view: viewKey('dev', null), snapshot: snap(9) })
    state = reduce(state, { type: 'view', view: viewKey('studio', null) })
    state = reduce(state, { type: 'snapshot', view: viewKey('dev', null), snapshot: snap(12) })
    expect(state.snapshot?.cursor).toBe(9)
    state = reduce(state, { type: 'snapshot', view: viewKey('studio', null), snapshot: snap(8, 'studio') })
    expect(state.snapshot).toMatchObject({ cursor: 8, channel: 'studio' })
  })
  it('keeps a channel\'s board and its thread list apart: a late read of one never lands in the other', () => {
    let state = reduce(initial, { type: 'view', view: viewKey('dev', null) })
    state = reduce(state, { type: 'view', view: viewKey('dev', null, true) })
    state = reduce(state, { type: 'snapshot', view: viewKey('dev', null, true), snapshot: { ...snap(9), tasks: { list: [], more: false } } })
    state = reduce(state, { type: 'snapshot', view: viewKey('dev', null), snapshot: snap(10) })
    expect(state.snapshot?.tasks).toEqual({ list: [], more: false })
    // The same view read again: a board snapshot with a newer cursor replaces it, an older one doesn't.
    state = reduce(state, { type: 'snapshot', view: viewKey('dev', null, true), snapshot: { ...snap(8), tasks: { list: [], more: true } } })
    expect(state.snapshot?.cursor).toBe(9)
  })
  it('keeps the older threads a reader asked for: a late read of fewer never replaces them', () => {
    let state = reduce(initial, { type: 'view', view: viewKey('dev', null) })
    state = reduce(state, { type: 'snapshot', view: viewKey('dev', null), snapshot: snap(9) })
    state = reduce(state, { type: 'view', view: viewKey('dev', null, false, 2) })
    // A read of one page, sent before the reader asked for two, comes back after: dropped, whatever its cursor.
    state = reduce(state, { type: 'snapshot', view: viewKey('dev', null), snapshot: snap(10) })
    expect(state.snapshot?.cursor).toBe(9)
    state = reduce(state, { type: 'snapshot', view: viewKey('dev', null, false, 2), snapshot: snap(10, 'dev', 2) })
    state = reduce(state, { type: 'snapshot', view: viewKey('dev', null, false, 2), snapshot: snap(11, 'dev', 2) })
    expect(state.snapshot).toMatchObject({ cursor: 11, pages: 2 })
  })
  it('reads one to MAX_PAGES pages back, whatever the address says', () => {
    expect([pagesOf('2'), pagesOf(null), pagesOf('x'), pagesOf('0'), pagesOf('-3'), pagesOf('1.5'), pagesOf(String(MAX_PAGES + 5))]).toEqual([2, 1, 1, 1, 1, 1, MAX_PAGES])
  })
  it('keeps a refused write, with why, until it is dismissed', () => {
    let state = reduce(initial, { type: 'sending', pending: { key: 'k', thread: null, channel: 'dev', text: 'x', body: 'x', attachments: [] } })
    state = reduce(state, { type: 'refused', key: 'k', error: 'no' })
    expect(state.pending).toEqual([{ key: 'k', thread: null, channel: 'dev', text: 'x', body: 'x', attachments: [], error: 'no' }])
    expect(reduce(state, { type: 'dismiss', key: 'k' }).pending).toEqual([])
  })
  it('sends a refused write again as it was, under the same key, and leaves the others alone', () => {
    const file = { id: 'a'.repeat(64), name: 'a.png', type: 'image/png', size: 1 }
    let state = reduce(initial, { type: 'sending', pending: { key: 'k', thread: 4, channel: 'dev', text: 'see @Claude', body: 'see @[x+claude]', attachments: [file] } })
    state = reduce(state, { type: 'sending', pending: { key: 'j', thread: 4, channel: 'dev', text: 'y', body: 'y', attachments: [] } })
    state = reduce(state, { type: 'refused', key: 'k', error: 'no' })
    state = reduce(state, { type: 'refused', key: 'j', error: 'nor this' })
    state = reduce(state, { type: 'retry', key: 'k' })
    expect(state.pending).toEqual([
      { key: 'k', thread: 4, channel: 'dev', text: 'see @Claude', body: 'see @[x+claude]', attachments: [file] },
      { key: 'j', thread: 4, channel: 'dev', text: 'y', body: 'y', attachments: [], error: 'nor this' },
    ])
  })
  it('names each send apart, plainly enough for the board to take as a key', () => {
    const keys = new Set(Array.from({ length: 50 }, sendKey))
    expect(keys.size).toBe(50)
    for (const key of keys) expect(key).toMatch(/^[\w-]{8,64}$/)
  })
})

it('offers local server addresses announced by agents only, excluding Parade itself',()=>{
 const page={protocol:'http:',hostname:'127.0.0.1',port:'4310'}
 const agent=message(7)
 agent.text='Ready http://localhost:5173/demo'
 expect(shown([agent],page).kind).toBe('none')
 const reply={...agent,by:{...agent.by,profile:'claude'}}
 expect(shown([reply],page)).toMatchObject({kind:'url',url:'http://localhost:5173/demo'})
 expect(shown([{...reply,text:'http://localhost:4310/'}],page).kind).toBe('none')
})
