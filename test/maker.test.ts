import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Face, whoIs } from '../components/bits.tsx'
import { agentRows } from '../lib/agents.ts'
import { GLYPHS } from '../lib/glyphs.ts'
import { clientOf, faceOf, identityOf, makerOf, MAKERS, sourceText } from '../lib/maker.ts'
import { members, type Member } from '../lib/roster.ts'

const ME = 'local:user:ada'

describe('a roster agent\'s maker', () => {
  it('is the one it names, before anything else', () => {
    expect(makerOf({ maker: 'gemini', stream: 'claude', command: ['codex'] })).toBe('gemini')
  })

  it('is Claude\'s for an agent whose stream is Claude Code\'s, whatever its command', () => {
    expect(makerOf({ stream: 'claude', command: ['/opt/wrappers/run-it'] })).toBe('claude')
  })

  it('is the one its command runs, by the executable\'s name, for each maker', () => {
    expect(makerOf({ command: ['claude', '--print'] })).toBe('claude')
    expect(makerOf({ command: ['codex', 'exec', '-'] })).toBe('codex')
    expect(makerOf({ command: ['/usr/local/bin/gemini'] })).toBe('gemini')
    expect(makerOf({ command: ['C:\\tools\\grok'] })).toBe('grok')
  })

  it('is none for any other command, an empty one, or a name that only starts like a maker\'s', () => {
    expect(makerOf({ command: ['node', 'codex.js'] })).toBeNull()
    expect(makerOf({ command: [] })).toBeNull()
    expect(makerOf({ command: ['codex-nightly'] })).toBeNull()
  })
})

describe('the client an agent claims', () => {
  it('stands for a maker by one map: Claude Code, Codex, Codex CLI, Gemini CLI, and anything Grok', () => {
    expect(clientOf('claude-code')).toEqual({ maker: 'claude', name: 'Claude Code' })
    expect(clientOf('codex')).toEqual({ maker: 'codex', name: 'Codex' })
    expect(clientOf('codex-cli')).toEqual({ maker: 'codex', name: 'Codex CLI' })
    expect(clientOf('gemini-cli')).toEqual({ maker: 'gemini', name: 'Gemini CLI' })
    expect(clientOf('grok-cli')).toEqual({ maker: 'grok', name: 'grok-cli' })
    expect(clientOf('Claude-Code')?.maker).toBe('claude')
  })

  it('stands for none when it is another client, a maker\'s bare name, or nothing', () => {
    for (const client of ['claude', 'gemini', 'cursor', 'my-bot', '', null, undefined]) expect(clientOf(client)).toBeNull()
  })
})

describe('where an agent\'s maker comes from', () => {
  it('is what the owner confirmed first, then what parade runs, then what it claims, then nothing', () => {
    expect(identityOf({ confirmed: 'gemini', roster: 'claude', client: 'codex' })).toEqual({ maker: 'gemini', source: 'confirmed', claim: 'codex' })
    expect(identityOf({ roster: 'claude', client: 'codex' })).toEqual({ maker: 'claude', source: 'seen', claim: 'codex' })
    expect(identityOf({ client: 'codex' })).toEqual({ maker: 'codex', source: 'claimed', claim: 'codex' })
    expect(identityOf({ client: 'my-bot' })).toEqual({ maker: null, source: null, claim: 'my-bot' })
    expect(identityOf({})).toEqual({ maker: null, source: null, claim: null })
  })

  it('keeps a confirmed name parade draws no glyph for as confirmed, with no maker, over what is seen or claimed', () => {
    expect(identityOf({ confirmed: 'mistral', client: 'claude-code' })).toEqual({ maker: null, source: 'confirmed', claim: 'claude-code' })
    expect(identityOf({ confirmed: 'mistral', roster: 'codex' })).toEqual({ maker: null, source: 'confirmed', claim: null })
    expect(faceOf({ name: 'helper', kind: 'connected', ...identityOf({ confirmed: 'mistral', client: 'claude-code' }) })).toEqual({ kind: 'letter', letter: 'H', tinted: true })
  })

  it('says what a claim is in the tooltip, and that a confirmation is the owner\'s', () => {
    expect(sourceText({ source: 'claimed', claim: 'claude-code' })).toBe("Says it's Claude Code (not confirmed)")
    expect(sourceText({ source: 'confirmed', claim: null })).toBe("Confirmed by the board's owner")
    expect(sourceText({ source: 'seen', claim: null })).toBeNull()
  })

  it('reads a profile\'s name as no sign of a maker, from the roster to the People and agents list', () => {
    const all = members(ME, [
      { id: `${ME}+codex`, handle: 'codex', principal: ME, profile: 'codex' },
      { id: `${ME}+reviewer`, handle: 'reviewer', principal: ME, profile: 'reviewer', client: { name: 'claude-code' }, maker: null },
      { id: `${ME}+vouched`, handle: 'vouched', principal: ME, profile: 'vouched', client: { name: 'claude-code' }, maker: { value: 'codex' } },
      { id: `${ME}+claude`, handle: 'claude', principal: ME, profile: 'claude', client: null, maker: { value: 'grok' } },
    ])
    expect(all.map((member) => [member.name, member.kind, member.maker, member.source])).toEqual([
      ['ada', 'person', null, null],
      ['Claude', 'agent', 'grok', 'confirmed'],
      ['Lead', 'agent', 'claude', 'seen'],
      ['codex', 'connected', null, null],
      ['reviewer', 'connected', 'claude', 'claimed'],
      ['vouched', 'connected', 'codex', 'confirmed'],
    ])
    const rows = agentRows({ members: all, people: [], heard: () => null, working: () => null, tasks: [], now: 0 })
    expect(rows.map((row) => [row.name, row.maker, row.source, row.claim])).toEqual([
      ['Claude', 'grok', 'confirmed', null],
      ['Lead', 'claude', 'seen', null],
      ['codex', null, null, null],
      ['reviewer', 'claude', 'claimed', 'claude-code'],
      ['vouched', 'codex', 'confirmed', 'claude-code'],
      ['ada', null, null, null],
    ])
  })

  it('gives a roster agent its seen maker when muster says nothing of it', () => {
    expect(members(ME).find((member) => member.kind === 'agent')).toMatchObject({ maker: 'claude', source: 'seen' })
  })

  it('is the member\'s in a message, and nothing for an agent not yet among the members', () => {
    const all = members(ME, [{ id: `${ME}+helper`, handle: 'helper', principal: ME, profile: 'helper', client: { name: 'codex' } }])
    expect(whoIs({ principal: ME, profile: 'helper' }, all)).toMatchObject({ maker: 'codex', source: 'claimed', claim: 'codex' })
    expect(whoIs({ principal: 'local:user:zed', profile: 'codex' }, all)).toMatchObject({ maker: null, source: null })
    expect(whoIs({ principal: ME, profile: 'claude' }, all)).toMatchObject({ maker: 'claude', source: 'seen' })
    expect(whoIs({ principal: ME, profile: null }, all).maker).toBeNull()
  })
})

describe('which face someone gets', () => {
  it('is the maker\'s glyph for an agent with one, and a letter for anyone else', () => {
    for (const maker of MAKERS) expect(faceOf({ name: 'x', kind: 'agent', maker })).toEqual({ kind: 'glyph', maker, muted: false })
    expect(faceOf({ name: 'codex', kind: 'connected', maker: 'codex', source: 'confirmed' })).toEqual({ kind: 'glyph', maker: 'codex', muted: false })
    // Only what an agent claims is muted.
    expect(faceOf({ name: 'x', kind: 'connected', maker: 'codex', source: 'claimed' })).toEqual({ kind: 'glyph', maker: 'codex', muted: true })
    expect(faceOf({ name: 'reviewer', kind: 'agent', maker: null })).toEqual({ kind: 'letter', letter: 'R', tinted: true })
    expect(faceOf({ name: 'alice', kind: 'person', maker: null })).toEqual({ kind: 'letter', letter: 'A', tinted: false })
    // A person never gets a glyph, whatever they are called.
    expect(faceOf({ name: 'claude', kind: 'person', maker: 'claude' })).toEqual({ kind: 'letter', letter: 'C', tinted: false })
  })

  it('takes a whole first letter, and an empty name', () => {
    expect(faceOf({ name: 'ëmile', kind: 'person', maker: null })).toMatchObject({ letter: 'Ë' })
    expect(faceOf({ name: '🦊fox', kind: 'agent', maker: null })).toMatchObject({ letter: '🦊' })
    expect(faceOf({ name: '', kind: 'agent', maker: null })).toMatchObject({ letter: '?' })
  })

  it('takes a whole character, past leading spaces: an emoji sequence, a flag, a letter and its accent', () => {
    expect(faceOf({ name: '👩‍💻dev', kind: 'agent', maker: null })).toMatchObject({ letter: '👩‍💻' })
    expect(faceOf({ name: '🇷🇴ro', kind: 'agent', maker: null })).toMatchObject({ letter: '🇷🇴' })
    expect(faceOf({ name: 'e\u0301mile', kind: 'person', maker: null })).toMatchObject({ letter: 'E\u0301' })
    expect(faceOf({ name: '  alice', kind: 'person', maker: null })).toMatchObject({ letter: 'A' })
    expect(faceOf({ name: '   ', kind: 'person', maker: null })).toMatchObject({ letter: '?' })
  })
})

describe('the face, drawn', () => {
  const draw = (person: Pick<Member, 'name' | 'colour' | 'kind' | 'maker'> & Partial<Pick<Member, 'source' | 'claim'>>, title?: string) => renderToStaticMarkup(createElement(Face, { person, title }))

  it('draws each maker\'s glyph as a mask on its tile, with no letter', () => {
    for (const maker of MAKERS) {
      const html = draw({ name: 'Agent', colour: '#123456', kind: 'agent', maker })
      expect(html).toContain(`data-face="glyph"`)
      expect(html).toContain(`data-maker="${maker}"`)
      expect(html).toContain(`mask-image:url(${GLYPHS[maker].file})`)
      expect(html).not.toContain('>A<')
    }
  })

  it('draws a connected agent named codex that claims nothing as its letter: a name is no sign', () => {
    const codex = members(ME, [{ id: `${ME}+codex`, handle: 'codex', principal: ME, profile: 'codex' }]).find((member) => member.kind === 'connected')!
    expect(draw(codex)).toContain('data-face="letter"')
    expect(draw(codex)).not.toContain('data-maker')
  })

  it('draws a claimed maker muted, saying what it claims, and a seen or confirmed one at full strength', () => {
    const claimed = draw({ name: 'helper', colour: '#123456', kind: 'connected', maker: 'claude', source: 'claimed', claim: 'claude-code' })
    expect(claimed).toContain('data-source="claimed"')
    expect(claimed).toContain('data-muted=""')
    expect(claimed).toContain('grayscale')
    expect(claimed).toContain('title="Says it&#x27;s Claude Code (not confirmed)"')
    expect(claimed).not.toContain('aria-hidden')
    const confirmed = draw({ name: 'helper', colour: '#123456', kind: 'connected', maker: 'claude', source: 'confirmed', claim: 'claude-code' })
    expect(confirmed).toContain('data-source="confirmed"')
    expect(confirmed).not.toContain('data-muted')
    expect(confirmed).not.toContain('grayscale')
    const seen = draw({ name: 'Claude', colour: '#e8935a', kind: 'agent', maker: 'claude' })
    expect(seen).toContain('data-source="seen"')
    expect(seen).not.toContain('title=')
    // A title of the page's own comes first, and the claim after it.
    expect(draw({ name: 'helper', colour: null, kind: 'connected', maker: 'codex', source: 'claimed', claim: 'codex' }, 'helper is working')).toContain('title="helper is working. Says it&#x27;s Codex (not confirmed)"')
  })

  it('draws what an agent claims as text, whatever it says', () => {
    const html = draw({ name: 'x', colour: null, kind: 'connected', maker: 'grok', source: 'claimed', claim: 'grok"><img src=x>' })
    expect(html).not.toContain('<img')
  })

  it('draws an agent with no maker as its letter in its tint, and a person as their letter on the solid face', () => {
    const agent = draw({ name: 'reviewer', colour: '#123456', kind: 'agent', maker: null })
    expect(agent).toContain('data-face="letter"')
    expect(agent).toContain('>R<')
    expect(agent).toContain('--tint:#123456')
    const person = draw({ name: 'alice', colour: null, kind: 'person', maker: null })
    expect(person).toContain('data-face="letter"')
    expect(person).toContain('bg-person')
    expect(person).toContain('>A<')
    expect(person).not.toContain('data-maker')
  })

  it('is hidden from assistive technology unless it has a title of its own', () => {
    expect(draw({ name: 'alice', colour: null, kind: 'person', maker: null })).toContain('aria-hidden="true"')
    const titled = draw({ name: 'Claude', colour: '#e8935a', kind: 'agent', maker: 'claude' }, 'Claude is working')
    expect(titled).toContain('title="Claude is working"')
    expect(titled).not.toContain('aria-hidden')
  })
})
