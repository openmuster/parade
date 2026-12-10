import { describe, expect, it } from 'vitest'
import { byAgent, pickedLabel, withAgents } from '../lib/agent-filter.ts'

const me = { principal: 'lin:user:ada', profile: null }
const claude = { principal: 'lin:user:ada', profile: 'claude' }
const lead = { principal: 'lin:user:ada', profile: 'lead' }
const picked = [{ id: 'lin:user:ada+claude', profile: 'claude' }]
const thread = (extra: Partial<Parameters<typeof withAgents>[0]> = {}) => ({ message: { by: me, mentions: [] as string[] }, last: null, task: null, ...extra })

describe('the threads an agent is in', () => {
  it('are every thread while no agent is picked', () => {
    expect(withAgents(thread(), [])).toBe(true)
  })

  it('are those it started, last replied in, or is named in', () => {
    expect(withAgents(thread({ message: { by: claude, mentions: [] } }), picked)).toBe(true)
    expect(withAgents(thread({ last: { by: claude } }), picked)).toBe(true)
    expect(withAgents(thread({ message: { by: me, mentions: ['lin:user:ada+claude'] } }), picked)).toBe(true)
  })

  it('are those whose task it holds, or that wait for it by its whole ID or its bare profile', () => {
    const claim = { by: claude, until: '2026-12-10T12:00:00Z', epoch: 1 }
    expect(withAgents(thread({ task: { claim, for: null } }), picked)).toBe(true)
    expect(withAgents(thread({ task: { claim: null, for: 'lin:user:ada+claude' } }), picked)).toBe(true)
    expect(withAgents(thread({ task: { claim: null, for: 'claude' } }), picked)).toBe(true)
  })

  it('leave out threads only other agents and people are in', () => {
    expect(withAgents(thread({ message: { by: lead, mentions: ['lin:user:ada'] }, last: { by: me } }), picked)).toBe(false)
    expect(withAgents(thread({ task: { claim: { by: lead, until: '2026-12-10T12:00:00Z', epoch: 1 }, for: 'lead' } }), picked)).toBe(false)
  })
})

describe('what the picker says', () => {
  it('counts the agents with none picked, names one, and counts some or all', () => {
    const agents = [{ name: 'Claude' }, { name: 'design' }, { name: 'lead' }]
    expect(pickedLabel([], 3)).toBe('3 agents')
    expect(pickedLabel(agents, 3)).toBe('3 of 3 agents')
    expect(pickedLabel([agents[0]!], 1)).toBe('Claude')
    expect(pickedLabel([agents[0]!], 3)).toBe('Claude')
    expect(pickedLabel(agents.slice(0, 2), 3)).toBe('2 of 3 agents')
    expect(pickedLabel([], 1)).toBe('1 agent')
  })
})

describe('threads under their agents', () => {
  const isAgent = (id: string) => id.includes('+')
  const row = (thread: number, ...who: string[]) => ({ thread, with: who })

  it('puts each thread once, under the first agent in it, the groups in the order of their latest thread', () => {
    const rows = [row(9, 'ada+lead', 'ada'), row(8, 'ada', 'ada+claude', 'ada+lead'), row(7, 'ada+lead'), row(6, 'zed')]
    expect(byAgent(rows, isAgent).map((group) => [group.agent, group.rows.map((one) => one.thread)])).toEqual([
      ['ada+lead', [9, 7]],
      ['ada+claude', [8]],
      [null, [6]],
    ])
  })

  it('has no groups for no threads, and only the agentless one when no agent is in any', () => {
    expect(byAgent([], isAgent)).toEqual([])
    expect(byAgent([row(1, 'ada')], isAgent)).toEqual([{ agent: null, rows: [row(1, 'ada')] }])
  })
})
