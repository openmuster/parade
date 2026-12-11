import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { board, type Board, type Task } from '@openmuster/muster'
import { act } from '../lib/act.ts'
import { snapshot } from '../lib/snapshot.ts'
import { canMove, columnOf, COLUMNS } from '../lib/tasks.ts'

let dir: string
let team: Board
let me: string
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'parade-tasks-'))
  team = board({ dir })
  me = (await team.whoami()).principal
})
afterEach(() => {
  team.close()
  rmSync(dir, { recursive: true, force: true })
})

const make = async (extra: Record<string, unknown> = {}): Promise<Task> => (await team.taskCreate({ channel: 'work', text: 'a task', ...extra })).task
const now = async (id: number): Promise<Task> => (await team.readThread({ id })).task!
const move = (id: number, to: string) => act(team, { do: 'task', id, to })

describe('columns', () => {
  it('puts each state in one column, parked work in the backlog, and nothing for a canceled task', () => {
    const at = (state: Task['state'], kind?: string) => columnOf({ state, hold: kind ? { kind, reason: null } : null })
    expect([at('waiting'), at('blocked', 'backlog'), at('ready'), at('claimed'), at('blocked', 'needs_input'), at('completed'), at('failed'), at('canceled')]).toEqual(['backlog', 'backlog', 'ready', 'doing', 'blocked', 'done', 'failed', null])
    expect(COLUMNS).toEqual(['backlog', 'ready', 'doing', 'blocked', 'done', 'failed'])
  })

  it('offers only the moves the board allows the person, and never into In progress', async () => {
    const ready = await make()
    expect(COLUMNS.filter((to) => canMove(ready, to, me))).toEqual(['backlog', 'blocked', 'done', 'failed'])
    const forAgent = await make({ for: 'claude' })
    expect(COLUMNS.filter((to) => canMove(forAgent, to, me))).toEqual(['backlog', 'blocked'])
    const held = (await team.as('claude').taskClaim({ id: forAgent.id })).task
    expect(COLUMNS.filter((to) => canMove(held, to, me))).toEqual([])
    const waiting = await make({ needs: [ready.id] })
    expect(COLUMNS.filter((to) => canMove(waiting, to, me))).toEqual([])
    expect(canMove(ready, 'backlog', 'local:user:someone-else')).toBe(false)
  })
})

describe('moving a task', () => {
  it('parks, readies, holds and unholds it, as the person', async () => {
    const task = await make()
    await move(task.id, 'backlog')
    expect(await now(task.id)).toMatchObject({ state: 'blocked', hold: { kind: 'backlog' } })
    await move(task.id, 'ready')
    await move(task.id, 'blocked')
    expect(await now(task.id)).toMatchObject({ state: 'blocked', hold: { kind: 'needs_input' } })
    await move(task.id, 'ready')
    expect((await now(task.id)).state).toBe('ready')
  })

  it("won't trade one hold for another, which would leave the task ready for a moment", async () => {
    const parked = await make({ hold: { kind: 'backlog' } })
    expect(COLUMNS.filter((to) => canMove(parked, to, me))).toEqual(['ready'])
    await expect(move(parked.id, 'blocked')).rejects.toThrow(/Backlog, so it can't go to Blocked/)
    expect(await now(parked.id)).toMatchObject({ state: 'blocked', hold: { kind: 'backlog' } })
  })

  it('settles it by claiming and settling in one go, and says what that readied', async () => {
    const first = await make()
    const next = await make({ needs: [first.id] })
    const done = (await move(first.id, 'done')) as { task: Task; readied: number[] }
    expect(done.task.state).toBe('completed')
    expect(done.readied).toEqual([next.id])
    await move(first.id, 'ready')
    expect(await now(first.id)).toMatchObject({ state: 'ready', rounds: 1 })
    await move(first.id, 'failed')
    expect((await now(first.id)).state).toBe('failed')
    await move(first.id, 'ready')
    expect((await now(first.id)).state).toBe('ready')
  })

  it('refuses a move the board would refuse, and changes nothing', async () => {
    const task = await make({ for: 'claude' })
    await team.as('claude').taskClaim({ id: task.id })
    await expect(move(task.id, 'done')).rejects.toThrow(/In progress/)
    await expect(move(task.id, 'doing')).rejects.toThrow()
    expect((await now(task.id)).claim?.by.profile).toBe('claude')
    const plain = await team.post({ channel: 'work', text: 'not a task' })
    await expect(move(plain.id, 'done')).rejects.toThrow(/isn't a task/)
    await expect(move(task.id, 'sideways')).rejects.toThrow(/column/)
  })

  it('leaves no claim behind when settling fails after the claim', async () => {
    const task = await make()
    // The claim is real; only the settle after it is made to fail.
    const flaky = new Proxy(team, { get: (target, name) => (name === 'taskComplete' ? () => Promise.reject(new Error('the disk is full')) : Reflect.get(target, name)) })
    await expect(act(flaky, { do: 'task', id: task.id, to: 'done' })).rejects.toThrow('the disk is full')
    expect(await now(task.id)).toMatchObject({ state: 'ready', claim: null })
  })
})

describe('making and calling off a task', () => {
  it('makes one in a channel, ready or parked, from what the person wrote', async () => {
    const made = (await act(team, { do: 'task-create', channel: 'work', text: 'write the docs' })) as { task: Task }
    expect(made.task.state).toBe('ready')
    const parked = (await act(team, { do: 'task-create', channel: 'work', text: 'later', backlog: true })) as { task: Task }
    expect(parked.task).toMatchObject({ state: 'blocked', hold: { kind: 'backlog' } })
    expect((await team.readThread({ id: made.task.id })).message.text).toBe('write the docs')
  })

  it('calls one off, even while an agent holds it, and not twice', async () => {
    const task = await make({ for: 'claude' })
    await team.as('claude').taskClaim({ id: task.id })
    await act(team, { do: 'task-cancel', id: task.id })
    expect((await now(task.id)).state).toBe('canceled')
    await expect(act(team, { do: 'task-cancel', id: task.id })).rejects.toThrow()
  })
})

describe('the board in a snapshot', () => {
  it('lists a channel\'s tasks, the latest last, only when the board is asked for', async () => {
    const first = await make()
    await make({ hold: { kind: 'backlog' } })
    await team.post({ channel: 'work', text: 'just talk' })
    expect((await snapshot(team, { channel: 'work' }, {})).tasks).toBeNull()
    const view = await snapshot(team, { channel: 'work', board: true }, {})
    expect(view.tasks?.more).toBe(false)
    expect(view.tasks?.list.map((task) => task.state)).toEqual(['ready', 'blocked'])
    expect(view.tasks?.list[0]).toMatchObject({ id: first.id, text: 'a task' })
  })

  it('redacts a hold\'s kind as it redacts its reason', async () => {
    await make({ hold: { kind: 'sk-ant-api03-abcdef_0123456789-xyzxyz', reason: 'API_KEY=sk-ant-api03-AbCdEf_0123456789-xyzXYZ' } })
    const view = await snapshot(team, { channel: 'work', board: true }, {})
    expect(view.tasks!.list[0]!.hold).toEqual({ kind: '[REDACTED]', reason: 'API_KEY=[REDACTED]' })
  })

  it('cuts a long brief short: a card shows the start of it', async () => {
    await make({ text: 'x'.repeat(5000) })
    const view = await snapshot(team, { channel: 'work', board: true }, {})
    expect(view.tasks!.list[0]!.text.length).toBeLessThanOrEqual(400)
  })
})
