import { mkdtempSync, rmSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { board, type Board } from '@openmuster/muster'
import { activityDir, activityFile, recorder } from '../lib/activity.ts'
import { agentRows, heldBy, HERE_FOR, isHere, QUEUE_DONE, queueOf, receiverLine, receiverOf, RESUMES_FOR, STALE, stillWorking, type AgentRow, type Held } from '../lib/agents.ts'
import { handle, peopleOf, workingOn } from '../lib/agents-store.ts'
import { members } from '../lib/roster.ts'
import type { Activity } from '../lib/working.ts'

const ME = 'local:user:ada'
const CLAUDE = `${ME}+claude`
const LEAD = `${ME}+parade-lead`
const NOW = Date.parse('2026-12-07T12:00:00Z')

describe('who is working', () => {
  const start = (at: number, pid?: number): Activity => ({ kind: 'start', at, resumed: false, ...(pid === undefined ? {} : { pid }) })
  it('is a wake that started, hasn\'t said done, isn\'t stale, and whose process lives', () => {
    expect(stillWorking([start(NOW - 1000, 7), { kind: 'tool', at: NOW, name: 'Bash', what: 'ls' }], NOW, () => true)?.since).toBe(NOW - 1000)
    expect(stillWorking([start(NOW - 1000, 7), { kind: 'done', at: NOW, ok: true }], NOW, () => true)).toBeNull()
    expect(stillWorking([start(NOW - STALE - 1, 7)], NOW, () => true)).toBeNull()
    expect(stillWorking([start(NOW - 1000, 7)], NOW, () => false)).toBeNull()
    expect(stillWorking([start(NOW - 1000)], NOW, () => false)).not.toBeNull()
    expect(stillWorking([], NOW, () => true)).toBeNull()
  })
})

describe('the task someone holds', () => {
  const task = (id: number, by: string, until: number, state = 'claimed'): Held => {
    const [principal, profile] = by.split('+') as [string, string | undefined]
    return { id, channel: 'dev', text: `task ${id}`, state, claim: { by: { principal, profile: profile ?? null }, until: new Date(until).toISOString() } }
  }
  it('is the latest claimed by them whose claim hasn\'t run out', () => {
    const tasks = [task(1, CLAUDE, NOW + 1000), task(2, CLAUDE, NOW + 1000), task(3, CLAUDE, NOW - 1), task(4, ME, NOW + 1000)]
    expect(heldBy(tasks, CLAUDE, NOW)).toEqual({ id: 2, channel: 'dev', text: 'task 2' })
    expect(heldBy([task(3, CLAUDE, NOW - 1)], CLAUDE, NOW)).toBeNull()
    expect(heldBy([task(5, CLAUDE, NOW + 1000, 'completed')], CLAUDE, NOW)).toBeNull()
  })
})

describe('the Agents list', () => {
  it('is the roster\'s agents, then the people, you first, and only the roster\'s agents can be named', () => {
    const rows = agentRows({
      members: members(ME),
      people: [{ id: 'local:user:zed', handle: 'zed' }, { id: ME, handle: 'ada' }],
      heard: (id) => (id === CLAUDE ? { id: 9, channel: 'ops', thread: 4, at: 'x' } : null),
      working: (profile) => (profile === 'claude' ? { thread: 4, since: NOW } : null),
      tasks: [],
      now: NOW,
    })
    expect(rows.map((row) => [row.id, row.kind, row.you, row.mention])).toEqual([[CLAUDE, 'agent', false, true], [LEAD, 'agent', false, true], [ME, 'person', true, false], ['local:user:zed', 'person', false, false]])
    expect(rows[0]).toMatchObject({ name: 'Claude', last: { channel: 'ops' }, working: { thread: 4 } })
  })

  it('puts an agent parade doesn\'t start after the roster\'s, by the name it writes as: never working, but named, heard from and holding', () => {
    const HELPER = `${ME}+helper`
    const asked: string[] = []
    const rows = agentRows({
      members: members(ME, [{ id: HELPER, handle: 'helper', principal: ME, profile: 'helper' }, { id: 'token:bob+scout', handle: 'scout', principal: 'token:bob', profile: 'scout' }]),
      people: [],
      heard: (id) => (id === HELPER ? { id: 3, channel: 'dev', thread: 2, at: 'x' } : null),
      working: (profile) => {
        asked.push(profile)
        return { thread: 1, since: NOW }
      },
      tasks: [{ id: 7, channel: 'dev', text: 'Look into it', state: 'claimed', claim: { by: { principal: ME, profile: 'helper' }, until: new Date(NOW + 1000).toISOString() } }],
      now: NOW,
    })
    expect(rows.map((row) => [row.id, row.kind, row.mention])).toEqual([[CLAUDE, 'agent', true], [LEAD, 'agent', true], [HELPER, 'connected', true], ['token:bob+scout', 'connected', true], [ME, 'person', false]])
    expect(rows[2]).toMatchObject({ name: 'helper', working: null, presence: null, last: { channel: 'dev' }, task: { id: 7 } })
    expect(rows[2]!.colour).toMatch(/^#/)
    // Parade only asks whether its own agents are working: it doesn't run the others.
    expect(asked).toEqual(['claude', 'parade-lead'])
  })

  it('says whether anyone is listening, or when they last checked in, from what muster says', () => {
    const HELPER = `${ME}+helper`
    const SCOUT = `${ME}+scout`
    const QUIET = `${ME}+quiet`
    const asked: string[] = []
    const said: Record<string, { seen: string | null; waiting: boolean }> = {
      [HELPER]: { seen: '2026-12-07T11:59:50Z', waiting: true },
      [SCOUT]: { seen: '2026-12-07T11:40:00Z', waiting: false },
      [QUIET]: { seen: null, waiting: false },
    }
    const rows = agentRows({
      members: members(ME, [HELPER, SCOUT, QUIET, `${ME}+gone`].map((id) => ({ id, handle: id.split('+')[1]!, principal: ME, profile: id.split('+')[1]! }))),
      people: [],
      heard: () => null,
      working: () => null,
      seen: (id) => {
        asked.push(id)
        return said[id] ?? null
      },
      tasks: [],
      now: NOW,
    })
    const presence = Object.fromEntries(rows.map((row) => [row.name, row.presence]))
    expect(presence).toEqual({
      // Not an actor yet here: muster has nothing to say of it.
      Claude: null,
      Lead: null,
      helper: { listening: true, seen: '2026-12-07T11:59:50Z' },
      scout: { listening: false, seen: '2026-12-07T11:40:00Z' },
      // Never heard since muster started keeping track, or not an actor at all: nothing to say.
      quiet: null,
      gone: null,
      ada: null,
    })
    // Asked of everyone: the roster's agents and people are actors too.
    expect(asked).toEqual([CLAUDE, LEAD, HELPER, SCOUT, QUIET, `${ME}+gone`, ME])
  })

  it('carries each agent\'s profile, which picks its picture, and none for a person', () => {
    const rows = agentRows({ members: members(ME, [{ id: `${ME}+researcher`, handle: 'researcher', principal: ME, profile: 'researcher' }]), people: [], heard: () => null, working: () => null, tasks: [], now: NOW })
    expect(rows.map((row) => [row.name, row.profile])).toEqual([['Claude', 'claude'], ['Lead', 'parade-lead'], ['researcher', 'researcher'], ['ada', null]])
  })
})

describe('who is here', () => {
  const row = (over: Partial<Pick<AgentRow, 'you' | 'working' | 'presence'>>) => ({ you: false, working: null, presence: null, ...over })
  const ago = (ms: number) => new Date(NOW - ms).toISOString()

  it('is you, an agent at work, one listening, or anyone heard from in the last five minutes', () => {
    expect(isHere(row({ you: true }), NOW)).toBe(true)
    expect(isHere(row({ working: { thread: 1, since: NOW } }), NOW)).toBe(true)
    expect(isHere(row({ presence: { listening: true, seen: null } }), NOW)).toBe(true)
    expect(isHere(row({ presence: { listening: false, seen: ago(HERE_FOR - 1000) } }), NOW)).toBe(true)
  })

  it('is not someone last heard from longer ago, or never', () => {
    expect(isHere(row({ presence: { listening: false, seen: ago(HERE_FOR + 1000) } }), NOW)).toBe(false)
    expect(isHere(row({}), NOW)).toBe(false)
    expect(isHere(row({ presence: { listening: false, seen: 'not a time' } }), NOW)).toBe(false)
  })
})

describe('who will receive an answer', () => {
  const ago = (ms: number) => new Date(NOW - ms).toISOString()

  it('resumes when it has a wait open, or checked in within the last two minutes', () => {
    expect(receiverOf({ listening: true, seen: null }, NOW)).toEqual({ resumes: true })
    expect(receiverOf({ listening: true, seen: ago(RESUMES_FOR * 10) }, NOW)).toEqual({ resumes: true })
    expect(receiverOf({ listening: false, seen: ago(RESUMES_FOR - 1000) }, NOW)).toEqual({ resumes: true })
  })

  it('counts an age of 0 as recent, and one exactly at the window as not', () => {
    expect(receiverOf({ listening: false, seen: ago(0) }, NOW)).toEqual({ resumes: true })
    expect(receiverOf({ listening: false, seen: ago(RESUMES_FOR) }, NOW)).toEqual({ resumes: false, seen: ago(RESUMES_FOR), known: true })
  })

  it('never takes a time ahead of the clock as recent, however far ahead', () => {
    for (const ahead of [1, 60_000, 365 * 24 * 60 * 60_000]) {
      expect(receiverOf({ listening: false, seen: ago(-ahead) }, NOW)).toEqual({ resumes: false, seen: null, known: true })
    }
  })

  it('leaves the answer on the board otherwise, saying when it was last seen, and "never" only when muster has nothing', () => {
    const seen = ago(RESUMES_FOR + 1000)
    expect(receiverOf({ listening: false, seen }, NOW)).toEqual({ resumes: false, seen, known: true })
    expect(receiverOf({ listening: false, seen: 'not a time' }, NOW)).toEqual({ resumes: false, seen: null, known: true })
    expect(receiverOf(null, NOW)).toEqual({ resumes: false, seen: null, known: false })
  })

  it('is worked out on the server for an agent parade doesn\'t start, and for no one else', () => {
    const HELPER = `${ME}+helper`
    const AHEAD = `${ME}+ahead`
    const said: Record<string, { seen: string | null; waiting: boolean }> = {
      [CLAUDE]: { seen: ago(RESUMES_FOR * 10), waiting: false },
      [HELPER]: { seen: ago(1000), waiting: false },
      [AHEAD]: { seen: ago(-60 * 60_000), waiting: false },
    }
    const rows = agentRows({
      members: members(ME, [HELPER, AHEAD].map((id) => ({ id, handle: id.split('+')[1]!, principal: ME, profile: id.split('+')[1]! }))),
      people: [],
      heard: () => null,
      working: () => null,
      seen: (id) => said[id] ?? null,
      tasks: [],
      now: NOW,
    })
    expect(Object.fromEntries(rows.map((row) => [row.name, row.receiver]))).toEqual({
      // The roster's are woken by parade's watcher, not by presence: the card asks the thread (lib/decide.ts).
      Claude: null,
      Lead: null,
      helper: { resumes: true },
      ahead: { resumes: false, seen: null, known: true },
      ada: null,
    })
  })
})

describe('the line under a question', () => {
  const HELPER = `${ME}+helper`
  const ROSTER = ['claude', 'parade-lead']
  const claude = { id: CLAUDE, kind: 'agent' as const, profile: 'claude' }
  const helper = { id: HELPER, kind: 'connected' as const, profile: 'helper' }
  const said = (profile: string | null, principal = ME) => ({ by: { principal, profile }, mentions: [], deleted: false, untrusted: null })
  const asked = [said(null), said('claude')]
  const none = { value: null, problem: null }
  const rows = (receiver: AgentRow['receiver']) => ({ value: { rows: [{ id: HELPER, receiver }] }, problem: null })

  it('says one of the roster\'s is woken by the answer, whatever its presence, and reads nothing for it', () => {
    expect(receiverLine(claude, asked, none, ROSTER)).toEqual({ kind: 'woken' })
    expect(receiverLine(claude, asked, { value: null, problem: 'down' }, ROSTER)).toEqual({ kind: 'woken' })
  })

  it('says the answer must name one of the roster\'s that never wrote in the thread, or in a thread with words from outside', () => {
    expect(receiverLine(claude, [said(null)], none, ROSTER)).toEqual({ kind: 'named' })
    expect(receiverLine(claude, [said(null), said(null, 'linear:user:9'), said('claude')], none, ROSTER)).toEqual({ kind: 'named' })
  })

  it('keeps a connected agent\'s place while its presence is read, then says what its row says', () => {
    expect(receiverLine(helper, asked, none, ROSTER)).toEqual({ kind: 'loading' })
    expect(receiverLine(helper, asked, rows({ resumes: true }), ROSTER)).toEqual({ kind: 'connected', resumes: true })
    expect(receiverLine(helper, asked, rows({ resumes: false, seen: null, known: false }), ROSTER)).toEqual({ kind: 'connected', resumes: false, seen: null, known: false })
  })

  it('says nothing of an asker the board doesn\'t know, one with no row, a person, or when the rows can\'t be read', () => {
    expect(receiverLine(null, asked, rows({ resumes: true }), ROSTER)).toBeNull()
    expect(receiverLine(undefined, asked, rows({ resumes: true }), ROSTER)).toBeNull()
    expect(receiverLine({ id: `${ME}+gone`, kind: 'connected', profile: 'gone' }, asked, rows({ resumes: true }), ROSTER)).toBeNull()
    expect(receiverLine({ id: ME, kind: 'person', profile: null }, asked, rows({ resumes: true }), ROSTER)).toBeNull()
    expect(receiverLine(helper, asked, { value: null, problem: 'down' }, ROSTER)).toBeNull()
  })
})

describe('/api/agents', () => {
  let dir: string
  let team: Board
  let me: string
  let env: Record<string, string>
  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'parade-agents-'))
    team = board({ dir: join(dir, 'board') })
    me = (await team.whoami()).principal
    env = { PARADE_STATE: join(dir, 'state') }
  })
  afterEach(() => {
    team.close()
    rmSync(dir, { recursive: true, force: true })
  })

  const HOST = '127.0.0.1:4310'
  const get = async (): Promise<AgentRow[]> => {
    const response = await handle(team, new Request(`http://${HOST}/api/agents`, { headers: { host: HOST } }), env)
    expect(response.status).toBe(200)
    return ((await response.json()) as { ok: { rows: AgentRow[] } }).ok.rows
  }

  it('says where each was last heard, what an agent holds, and whether it is working now', async () => {
    await team.post({ channel: 'dev', text: 'hello' })
    const root = await team.as('claude').post({ channel: 'ops', text: 'on it' })
    const later = await team.as('claude').reply({ to: root.id, text: 'nearly' })
    const helped = await team.as('helper').post({ channel: 'dev', text: 'not on the roster' })
    await team.backend.post({ principal: 'local:user:zed', profile: null }, { channel: 'studio', text: 'from someone else' })
    const job = await team.taskCreate({ channel: 'ops', text: 'Fix the flaky test', for: 'claude' })
    await team.as('claude').taskClaim({ id: job.task.id })

    let rows = await get()
    expect(rows.map((row) => [row.id, row.kind])).toEqual([[`${me}+claude`, 'agent'], [`${me}+parade-lead`, 'agent'], [`${me}+helper`, 'connected'], [me, 'person'], ['local:user:zed', 'person']])
    const claude = rows[0]!
    expect(claude).toMatchObject({ name: 'Claude', mention: true, last: { id: later.id, channel: 'ops', thread: root.id }, working: null, task: { id: job.task.id, channel: 'ops', text: 'Fix the flaky test' } })
    // An agent parade doesn't start: by the name it writes as, where it wrote, and never working.
    expect(rows[2]).toMatchObject({ name: 'helper', mention: true, last: { id: helped.id, channel: 'dev' }, working: null, task: null })
    // Its post was a call, so muster says when it checked in; it has no wait open.
    expect(rows[2]!.presence).toMatchObject({ listening: false, seen: expect.any(String) })
    // The roster's agent is an actor too: muster says when it last called the board.
    expect(rows[0]!.presence).toMatchObject({ listening: false, seen: expect.any(String) })
    // A wait opens: listening, until it says it closed.
    await team.as('helper').presence({ waiting: 60 })
    expect((await get())[2]!.presence).toMatchObject({ listening: true })
    await team.as('helper').presence({ waiting: null })
    expect((await get())[2]!.presence).toMatchObject({ listening: false, seen: expect.any(String) })
    // Making the task wrote its message, as you.
    expect(rows[3]).toMatchObject({ you: true, mention: false, last: { id: job.task.id, channel: 'ops' }, task: null })
    expect(rows[4]).toMatchObject({ name: 'zed', mention: false, last: { channel: 'studio' } })

    // Its latest message deleted, it was last heard where it wrote before.
    await team.as('claude').remove({ id: later.id })
    expect((await get())[0]?.last?.id).toBe(root.id)

    // A wake under way, in this very process: working, on that thread.
    const write = recorder(activityFile(activityDir(env), root.id, 'claude'))
    write({ kind: 'start', resumed: false, pid: process.pid })
    expect((await get())[0]?.working).toMatchObject({ thread: root.id })
    write({ kind: 'done', ok: true })
    expect((await get())[0]?.working).toBeNull()
  })

  it('is read like the rest of the board', async () => {
    const lan = { ...env, ALLOW_HOSTS: '192.168.1.20', PARADE_KEY: 'sesame' }
    const at = '192.168.1.20:4310'
    expect((await handle(team, new Request(`http://${at}/api/agents`, { headers: { host: at } }), lan)).status).toBe(401)
  })
})

describe('the activity files', () => {
  it('pass over a file nobody has written to for longer than a wake may run', () => {
    const dir = mkdtempSync(join(tmpdir(), 'parade-working-'))
    try {
      const file = activityFile(dir, 12, 'claude')
      recorder(file)({ kind: 'start', resumed: false })
      expect(workingOn(dir, 'claude', Date.now())?.thread).toBe(12)
      expect(workingOn(dir, 'other', Date.now())).toBeNull()
      const old = (Date.now() - STALE - 60_000) / 1000
      utimesSync(file, old, old)
      expect(workingOn(dir, 'claude', Date.now())).toBeNull()
      expect(workingOn(join(dir, 'nowhere'), 'claude')).toBeNull()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('the people on the board', () => {
  it('are those who write as themselves: not the board, an inbound webhook, or an agent', () => {
    const actor = (principal: string, profile: string | null = null) => ({ id: profile ? `${principal}+${profile}` : principal, handle: profile ?? principal, principal, profile })
    const people = peopleOf([actor('lin:user:ada'), actor('board'), actor('inbound:github'), actor('lin:user:ada', 'claude'), actor('lin:user:zed')])
    expect(people.map((person) => person.id)).toEqual(['lin:user:ada', 'lin:user:zed'])
  })
})

describe('an agent\'s queue', () => {
  const now = Date.parse('2026-12-10T12:00:00Z')
  const id = 'lin:user:ada+claude'
  const claim = (profile: string, until = '2026-12-10T13:00:00Z') => ({ by: { principal: 'lin:user:ada', profile }, until })
  const task = (n: number, state: string, more: Partial<Held> = {}): Held => ({ id: n, channel: 'dev', text: `task ${n}`, state, claim: null, for: null, ...more })

  it('is what it holds, then the open tasks for it by whole ID or bare profile, then what it finished', () => {
    const tasks = [
      task(1, 'ready', { for: 'claude' }),
      task(2, 'claimed', { claim: claim('claude') }),
      task(3, 'waiting', { for: id }),
      task(4, 'completed', { for: 'claude' }),
      task(5, 'ready', { for: 'lead' }),
      task(6, 'claimed', { claim: claim('lead') }),
      task(7, 'canceled', { for: 'claude' }),
    ]
    expect(queueOf(tasks, id, 'claude', now).map((item) => [item.id, item.status])).toEqual([[2, 'in_progress'], [1, 'pending'], [3, 'pending'], [4, 'completed']])
  })

  it('waits again on a task whose claim ran out, and keeps only the last few done', () => {
    const lapsed = task(1, 'claimed', { for: 'claude', claim: claim('claude', '2026-12-10T11:00:00Z') })
    const done = Array.from({ length: QUEUE_DONE + 2 }, (_, n) => task(10 + n, 'completed', { for: 'claude' }))
    const queue = queueOf([lapsed, ...done], id, 'claude', now)
    expect(queue[0]).toMatchObject({ id: 1, status: 'pending' })
    expect(queue.filter((item) => item.status === 'completed').map((item) => item.id)).toEqual([12, 13, 14])
  })

  it('is empty for a person, who has no profile to be asked by', () => {
    expect(queueOf([task(1, 'ready', { for: 'claude' })], 'lin:user:ada', null, now)).toEqual([])
  })
})
