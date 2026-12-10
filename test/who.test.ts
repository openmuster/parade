import { describe, expect, it } from 'vitest'
import { whoIs } from '../components/bits.tsx'
import type { Member } from '../lib/roster.ts'
import { tint } from '../lib/tint.ts'

const ME = 'local:user:ada'
const members: Member[] = [
  { id: ME, profile: null, name: 'ada', colour: null, kind: 'person', maker: null, source: null, claim: null },
  // An agent in parade.config.ts: its own name and colour.
  { id: `${ME}+claude`, profile: 'claude', name: 'Claude', colour: '#ff00aa', kind: 'agent', maker: 'claude', source: 'seen', claim: null },
]

describe('who wrote something', () => {
  it('keeps a configured agent\'s name and colour', () => {
    expect(whoIs({ principal: ME, profile: 'claude' }, members)).toMatchObject({ name: 'Claude', colour: '#ff00aa', kind: 'agent', via: null })
  })

  it('shows any other profile as an agent, named by it, in its own stable tint', () => {
    expect(whoIs({ principal: ME, profile: 'scout' }, members)).toMatchObject({ name: 'scout', colour: tint(`${ME}+scout`), kind: 'agent', via: null, profile: 'scout' })
    // Another principal's agent says whose it is, and is coloured by its own whole ID, not by the name it shares.
    expect(whoIs({ principal: 'local:user:zed', profile: 'scout' }, members)).toMatchObject({ name: 'scout', colour: tint('local:user:zed+scout'), kind: 'agent', via: 'zed' })
  })

  it('shows a principal without a profile as a person', () => {
    expect(whoIs({ principal: ME, profile: null }, members)).toMatchObject({ name: 'ada', kind: 'person', via: null })
    expect(whoIs({ principal: 'local:user:zed', profile: null }, members)).toMatchObject({ name: 'zed', kind: 'person' })
  })
})
