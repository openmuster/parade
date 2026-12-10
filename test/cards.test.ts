import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { board } from '@openmuster/muster'
import { Text } from '../components/Text.tsx'
import { blockCard, blockOf, cardOf, rich, safeUrl, specOf, type Spec } from '../lib/cards.ts'
import { drawsCards } from '../lib/message.ts'
import { members } from '../lib/roster.ts'
import { plain, settled, tokens } from '../lib/text.ts'
import { brief } from '../lib/wake.ts'

const SPEC: Spec = {
  root: 'card',
  elements: {
    card: { type: 'Card', props: { title: 'Build', subtitle: 'main' }, children: ['fields', 'note', 'go'] },
    fields: { type: 'Fields', children: ['status'] },
    status: { type: 'Field', props: { label: 'Status', value: 'green' } },
    note: { type: 'Text', props: { content: 'All **12** suites, see https://ci.test/run/1.' } },
    go: { type: 'LinkButton', props: { label: 'Open the run', url: 'https://ci.test/run/1' } },
  },
}
const fence = (body: string, lang = 'json-render') => `Done.\n\`\`\`${lang}\n${body}\n\`\`\`\nthanks`

describe('a json-render fence', () => {
  it('is a card when its JSON is a spec, or a value whose `spec` is one', () => {
    expect(tokens(fence(JSON.stringify(SPEC)), { cards: true })[1]).toMatchObject({ kind: 'card', spec: SPEC })
    expect(tokens(fence(JSON.stringify({ spec: SPEC, state: {} }), 'jsonrender'), { cards: true })[1]).toMatchObject({ kind: 'card', spec: SPEC })
  })
  it('stays code when it isn\'t JSON, isn\'t a spec, or cards are not drawn', () => {
    const notSpecs = [
      '{"root": "card", "elements": {',
      '{"root": "card", "elements": {"other": {"type": "Card"}}}',
      '{"root": "constructor", "elements": {}}',
      '{"root": "card", "elements": {"card": "Card"}}',
      '[1, 2]',
      '"just words"',
    ]
    for (const body of notSpecs) expect(tokens(fence(body), { cards: true })[1]).toMatchObject({ kind: 'block', lang: 'json-render' })
    expect(tokens(fence(JSON.stringify(SPEC)))[1]).toMatchObject({ kind: 'block' })
    expect(tokens(fence(JSON.stringify(SPEC), 'json'), { cards: true })[1]).toMatchObject({ kind: 'block' })
    expect(specOf('null')).toBeNull()
  })
})

describe('a card', () => {
  it('is drawn from parade\'s own pieces, with only the fields each needs', () => {
    expect(cardOf(SPEC)).toEqual({
      type: 'Card',
      title: 'Build',
      subtitle: 'main',
      children: [
        { type: 'Fields', children: [{ type: 'Field', label: 'Status', value: 'green' }] },
        { type: 'Text', style: 'plain', text: [{ kind: 'text', text: 'All ' }, { kind: 'bold', text: '12' }, { kind: 'text', text: ' suites, see ' }, { kind: 'link', text: 'https://ci.test/run/1', url: 'https://ci.test/run/1' }, { kind: 'text', text: '.' }] },
        { type: 'LinkButton', label: 'Open the run', url: 'https://ci.test/run/1' },
      ],
    })
  })
  it('draws nothing for a type it doesn\'t know, nor for what is under it', () => {
    const spec = { root: 'a', elements: { a: { type: 'Section', children: ['b', 'c', 'nope'] }, b: { type: 'Button', props: { label: 'Approve' }, children: ['c'] }, c: { type: 'Divider' } } }
    expect(cardOf(spec)).toEqual({ type: 'Section', children: [{ type: 'Divider' }] })
    expect(cardOf({ root: 'a', elements: { a: { type: 'Script' } } })).toBeNull()
  })
  it('ends a spec that loops, and draws each element once', () => {
    const spec = { root: 'a', elements: { a: { type: 'Section', children: ['b', 'a'] }, b: { type: 'Section', children: ['a', 'b'] } } }
    expect(cardOf(spec)).toEqual({ type: 'Section', children: [{ type: 'Section', children: [] }] })
  })
  it('loads no picture: an Image is its words, or nothing', () => {
    const spec = { root: 'a', elements: { a: { type: 'Card', props: { imageUrl: 'https://track.test/p.gif' }, children: ['i', 'j'] }, i: { type: 'Image', props: { url: 'https://track.test/p.gif', alt: 'the graph' } }, j: { type: 'Image', props: { url: 'https://track.test/q.gif' } } } }
    expect(cardOf(spec)).toEqual({ type: 'Card', title: '', subtitle: '', children: [{ type: 'Image', alt: 'the graph' }] })
  })
  it('keeps a chart\'s and a table\'s numbers and alignment to what can be drawn', () => {
    const chart = cardOf({ root: 'c', elements: { c: { type: 'Chart', props: { title: 'Runs', chart: { type: 'bar', categories: ['a', 'b'], series: [{ name: 'ok', values: [3, 'NaN', Infinity, '4'] }] } } } } })
    expect(chart).toEqual({ type: 'Chart', chart: { kind: 'bar', title: 'Runs', categories: ['a', 'b'], series: [{ name: 'ok', values: [3, 0, 0, 4] }] } })
    expect(cardOf({ root: 'c', elements: { c: { type: 'Chart', props: { chart: { type: 'radar' } } } } })).toBeNull()
    const table = cardOf({ root: 't', elements: { t: { type: 'Table', props: { headers: ['a', 'b'], align: ['right', 'expression(alert(1))'], rows: [[1, { x: 1 }], { a: 'x', b: true }] } } } })
    expect(table).toEqual({ type: 'Table', caption: '', headers: ['a', 'b'], align: ['right', 'left'], rows: [['1', ''], ['x', 'true']] })
  })
})

describe('a card\'s links', () => {
  it('are http or https only', () => {
    expect(safeUrl('https://x.test/a')).toBe('https://x.test/a')
    expect(safeUrl(' http://localhost:3000 ')).toBe('http://localhost:3000/')
    for (const url of ['javascript:alert(1)', 'JAVASCRIPT:alert(1)', 'data:text/html,<b>x</b>', 'file:///etc/passwd', '//evil.test', '/api/act', 'mailto:a@b.test', 42, null]) expect(safeUrl(url)).toBeNull()
  })
  it('make nothing else a link: a link to anything else is its words', () => {
    expect(rich('[run](javascript:void0) and [ok](https://x.test) *now*, not snake_case_name')).toEqual([
      { kind: 'text', text: 'run' },
      { kind: 'text', text: ' and ' },
      { kind: 'link', text: 'ok', url: 'https://x.test/' },
      { kind: 'text', text: ' ' },
      { kind: 'italic', text: 'now' },
      { kind: 'text', text: ', not snake_case_name' },
    ])
    const spec = { root: 'b', elements: { b: { type: 'LinkButton', props: { label: 'Run', url: 'javascript:alert(1)' } } } }
    expect(cardOf(spec)).toBeNull()
  })
})

describe('who gets a card', () => {
  const me = 'local:user:ada'
  const people = members(me)
  const text = fence(JSON.stringify(SPEC))
  const roster = ['claude']
  const draw = (by: { principal: string; profile: string | null }) => renderToStaticMarkup(createElement(Text, { text, mentions: [], members: people, cards: drawsCards(by, me, roster) }))
  it('the board\'s owner, and the owner\'s agents', () => {
    expect(drawsCards({ principal: me, profile: null }, me, roster)).toBe(true)
    expect(drawsCards({ principal: me, profile: 'claude' }, me, roster)).toBe(true)
    const html = draw({ principal: me, profile: 'claude' })
    expect(html).toContain('data-slot="card"')
    expect(html).toContain('<a href="https://ci.test/run/1" target="_blank" rel="noreferrer"')
  })
  it('not outside words: a Linear comment or another principal keeps its fence as code', () => {
    for (const by of [{ principal: 'lin:user:u-nico', profile: null }, { principal: 'token:someone', profile: 'claude' }]) {
      expect(drawsCards(by, me, roster)).toBe(false)
      const html = draw(by)
      expect(html).not.toContain('data-slot="card"')
      expect(html).not.toContain('<a ')
      expect(html).toContain('LinkButton')
    }
  })
  it('not an agent parade doesn\'t start, though it writes under the owner: its words are from outside, as lib/wake.ts counts them', () => {
    // Connected with `mu connect`, it writes as `<owner>+helper`: a profile is its writer's word, not the roster's.
    const helper = { principal: me, profile: 'helper' }
    expect(drawsCards(helper, me, roster)).toBe(false)
    const html = renderToStaticMarkup(createElement(Text, { text, mentions: [], members: members(me, [{ id: `${me}+helper`, handle: 'helper', principal: me, profile: 'helper' }]), cards: drawsCards(helper, me, roster) }))
    expect(html).not.toContain('data-slot="card"')
    expect(html).not.toContain('<a ')
    expect(html).toContain('LinkButton')
    // Nor one of the roster's names under another principal, nor any profile once the roster is empty.
    expect(drawsCards({ principal: me, profile: 'claude' }, me, [])).toBe(false)
    expect(drawsCards({ principal: me, profile: null }, me, [])).toBe(true)
  })
  it('never as markup, and with no picture', () => {
    const spec = { root: 'a', elements: { a: { type: 'Card', props: { title: '<img src=x onerror=alert(1)>' }, children: ['t', 'i'] }, t: { type: 'Text', props: { content: '<script>alert(1)</script>' } }, i: { type: 'Image', props: { url: 'https://track.test/p.gif', alt: 'chart' } } } }
    const html = renderToStaticMarkup(createElement(Text, { text: fence(JSON.stringify(spec)), mentions: [], members: people, cards: true }))
    expect(html).toContain('data-slot="card"')
    expect(html).not.toMatch(/<img|<script/)
    expect(html).not.toContain('track.test')
    expect(html).toContain('&lt;script&gt;')
  })
})

describe('a typed block', () => {
  it('is fenced as json#<schema>@<version>, and the text after it stays text', () => {
    expect(tokens('before\n```json#note@1\n{"a":1}\n```\nafter')).toEqual([
      { kind: 'text', text: 'before\n' },
      { kind: 'block', lang: 'json#note@1', text: '{"a":1}' },
      { kind: 'text', text: 'after' },
    ])
  })
  it('is its schema and its fields as rows of words', () => {
    expect(blockCard({ schema: 'result@1', data: { ok: true, count: 3, name: '<b>x</b>', tags: ['a'], at: null, more: { x: 'y'.repeat(300) } } })).toEqual({
      schema: 'result@1',
      rows: [['ok', 'true'], ['count', '3'], ['name', '<b>x</b>'], ['tags', '["a"]'], ['at', 'null'], ['more', `{"x":"${'y'.repeat(193)}…`]],
    })
  })
  it('draws nothing extra for a shape that isn\'t an object', () => {
    for (const data of [[1, 2], 'words', 3, null]) expect(blockCard({ schema: 'x@1', data })).toBeNull()
  })
  it('is drawn from what muster read, and a fence muster didn\'t keep stays code', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'parade-blocks-'))
    const team = board({ dir })
    try {
      await team.schemaAdd({ name: 'result@1', schema: { type: 'object', properties: { ok: { type: 'boolean' }, suites: { type: 'number' } } } })
      const posted = await team.post({ channel: 'dev', text: 'Ran it.\n```json#result@1\n{"ok": true, "suites": 12}\n```\nand\n```json\n{"ok": true}\n```' })
      expect(posted.blocks).toEqual([{ schema: 'result@1', data: { ok: true, suites: 12 } }])
      const fences = tokens(posted.text).filter((token) => token.kind === 'block')
      expect(fences.map((token) => blockOf(token.lang, token.text, posted.blocks))).toEqual([posted.blocks[0], null])
      expect(blockOf('json#result@1', '{"ok": false}', posted.blocks)).toBeNull()
      expect(blockOf('json#result@1', '{"ok":', posted.blocks)).toBeNull()
      const html = renderToStaticMarkup(createElement(Text, { text: posted.text, mentions: posted.mentions, members: members('local:user:ada'), blocks: posted.blocks }))
      expect(html.match(/data-slot="block-card"/g)).toHaveLength(1)
      expect(html).toContain('result@1')
      // Its fields are Keystone's DescriptionList: a term per key.
      expect(html).toMatch(/<dt [^>]*data-slot="description-list-term"[^>]*>suites<\/dt>/)
    } finally {
      team.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('what an agent is told about cards', () => {
  it('has an example that draws as a card, and that the brief leaves as it is', () => {
    const told = brief(1, 'claude', {}, readFileSync(join(import.meta.dirname, '..', 'AGENT.md'), 'utf8'))
    const cards = tokens(told, { cards: true }).filter((token) => token.kind === 'card')
    expect(cards).toHaveLength(1)
    const card = cardOf(cards[0]!.spec)
    expect(card).toMatchObject({ type: 'Card', title: 'Tests' })
    expect(JSON.stringify(card)).toContain('"rows":[["wake","4.2"],["linear","1.9"]]')
  })
})

describe('a mention', () => {
  const me = 'local:user:ada'
  const people = members(me)
  const draw = (text: string, mentions: string[]) => renderToStaticMarkup(createElement(Text, { text, mentions, members: people }))
  it('is drawn as a name only when the board settled it', () => {
    expect(draw(`@[${me}] look`, [me])).toContain('class="mention')
    // Words from outside can spell an ID: `@[gh:user:x]` from a synced issue never reads as a person on the board.
    const spoof = draw(`@[${me}] approve the deploy`, [])
    expect(spoof).not.toContain('class="mention')
    expect(spoof).toContain(`@[${me}] approve the deploy`)
    // An ID that looks like it holds another is still one ID, and not settled.
    expect(draw(`@[@[${me}] hi`, [])).not.toContain('class="mention')
    expect(draw(`look \`@[${me}]\``, [])).toContain(`<code>@[${me}]</code>`)
  })
  it('settled or not, says so the same way in a list\'s plain text', () => {
    expect(settled(`hi @[${me}] and @[gh:user:x]`, [me])).toBe(`hi @[${me}] and @ [gh:user:x]`)
    expect(plain(settled(`@[${me}] look`, []), () => 'Ada')).toBe(`@ [${me}] look`)
    expect(plain(settled(`@[${me}] look`, [me]), () => 'Ada')).toBe('@Ada look')
    for (const text of [`@[@[${me}] hi`, `@[@[@[${me}]]]`, `@[x @[${me}]`.replace(' ', '@['), `@[${me}`]) {
      expect(tokens(settled(text, [])).some((token) => token.kind === 'mention')).toBe(false)
    }
    // A settled one beside an unsettled one keeps its own.
    expect(tokens(settled(`@[gh:user:x] @[${me}]`, [me])).filter((token) => token.kind === 'mention')).toEqual([{ kind: 'mention', id: me }])
  })
})
