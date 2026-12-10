import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Face, whoIs } from '../components/bits.tsx'
import { agentRows } from '../lib/agents.ts'
import { GLYPHS } from '../lib/glyphs.ts'
import { faceOf, makerOf, makerOfProfile, MAKERS } from '../lib/maker.ts'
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

describe('an agent parade doesn\'t start', () => {
  it('has a maker only when its profile is exactly a maker\'s name', () => {
    for (const maker of MAKERS) expect(makerOfProfile(maker)).toBe(maker)
    expect(makerOfProfile('Codex')).toBeNull()
    expect(makerOfProfile('codex-2')).toBeNull()
    expect(makerOfProfile('reviewer')).toBeNull()
    expect(makerOfProfile(null)).toBeNull()
  })

  it('carries it from the roster to the People and agents list', () => {
    const all = members(ME, [
      { id: `${ME}+codex`, handle: 'codex', principal: ME, profile: 'codex' },
      { id: `${ME}+reviewer`, handle: 'reviewer', principal: ME, profile: 'reviewer' },
    ])
    expect(all.map((member) => [member.name, member.kind, member.maker])).toEqual([
      ['ada', 'person', null],
      ['Claude', 'agent', 'claude'],
      ['codex', 'connected', 'codex'],
      ['reviewer', 'connected', null],
    ])
    const rows = agentRows({ members: all, people: [], heard: () => null, working: () => null, tasks: [], now: 0 })
    expect(rows.map((row) => [row.name, row.maker])).toEqual([['Claude', 'claude'], ['codex', 'codex'], ['reviewer', null], ['ada', null]])
  })

  it('is given the same maker in a message, before the roster has seen it', () => {
    const all = members(ME)
    expect(whoIs({ principal: 'local:user:zed', profile: 'codex' }, all).maker).toBe('codex')
    expect(whoIs({ principal: ME, profile: 'scout' }, all).maker).toBeNull()
    expect(whoIs({ principal: ME, profile: 'claude' }, all).maker).toBe('claude')
    expect(whoIs({ principal: ME, profile: null }, all).maker).toBeNull()
  })
})

describe('which face someone gets', () => {
  it('is the maker\'s glyph for an agent with one, and a letter for anyone else', () => {
    for (const maker of MAKERS) expect(faceOf({ name: 'x', kind: 'agent', maker })).toEqual({ kind: 'glyph', maker })
    expect(faceOf({ name: 'codex', kind: 'connected', maker: 'codex' })).toEqual({ kind: 'glyph', maker: 'codex' })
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
})

describe('the face, drawn', () => {
  const draw = (person: Pick<Member, 'name' | 'colour' | 'kind' | 'maker'>, title?: string) => renderToStaticMarkup(createElement(Face, { person, title }))

  it('draws each maker\'s glyph as a mask on its tile, with no letter', () => {
    for (const maker of MAKERS) {
      const html = draw({ name: 'Agent', colour: '#123456', kind: 'agent', maker })
      expect(html).toContain(`data-face="glyph"`)
      expect(html).toContain(`data-maker="${maker}"`)
      expect(html).toContain(`mask-image:url(${GLYPHS[maker].file})`)
      expect(html).not.toContain('>A<')
    }
  })

  it('draws a connected agent named codex with Codex\'s glyph', () => {
    const codex = members(ME, [{ id: `${ME}+codex`, handle: 'codex', principal: ME, profile: 'codex' }]).find((member) => member.kind === 'connected')!
    expect(draw(codex)).toContain('data-maker="codex"')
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
