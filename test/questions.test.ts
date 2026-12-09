import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { board, type Board } from '@openmuster/muster'
import { act } from '../lib/act.ts'
import { activity } from '../lib/follow-store.ts'
import { asking, asks, blockedBy, heldForAnswer, questions } from '../lib/questions.ts'
import { snapshot } from '../lib/snapshot.ts'
import { sendKey, sendRequest, type Pending } from '../lib/store.ts'
import { moveTask } from '../lib/tasks.ts'

let dir: string
let team: Board
let me: string
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'parade-questions-'))
  team = board({ dir: join(dir, 'board') })
  me = (await team.whoami()).principal
})
afterEach(() => {
  team.close()
  rmSync(dir, { recursive: true, force: true })
})

const BRIEF = 'Pick the newsletter day: monthly or weekly\n\nWhy: the print shop needs one date.\nDone when: the owner picked one.'

/** An agent with a question, as muster's convention has it: it holds the task, asks in the thread, and blocks it `needs_input`. */
async function asked(profile = 'writer') {
  const made = await team.as('editor').taskCreate({ channel: 'docs/guides', text: BRIEF })
  const held = await team.as(profile).taskClaim({ id: made.task.id })
  await team.as(profile).reply({ to: made.task.id, text: 'monthly, or weekly over the summer?' })
  await team.as(profile).taskBlock({ id: made.task.id, token: held.token, kind: 'needs_input', reason: 'Monthly, or weekly in summer?' })
  return made.task.id
}

describe('a question for you', () => {
  it('is a task an agent blocked needs_input, and only that', () => {
    const blocked = { state: 'blocked' as const, hold: { kind: 'needs_input', reason: null } }
    const agent = { principal: me, profile: 'researcher' }
    expect(heldForAnswer(blocked)).toBe(true)
    expect(asks(blocked, agent, me)).toBe(true)
    // Another principal's block asks you too: it is waiting on the board's owner.
    expect(asks(blocked, { principal: 'local:user:zed', profile: null }, me)).toBe(true)
    // Your own block asks nothing of you; parked work, and a block of another kind, ask nothing.
    expect(asks(blocked, { principal: me, profile: null }, me)).toBe(false)
    expect(asks({ state: 'blocked', hold: { kind: 'backlog', reason: null } }, agent, me)).toBe(false)
    expect(asks({ state: 'blocked', hold: { kind: 'failing', reason: null } }, agent, me)).toBe(false)
    expect(asks({ state: 'ready', hold: null }, agent, me)).toBe(false)
    expect(asks(blocked, null, me)).toBe(false)
  })

  it('reads who blocked a task from the board\'s log', async () => {
    const id = await asked()
    expect(await blockedBy(team, id)).toEqual({ principal: me, profile: 'writer' })
    // Parade's own drag to Blocked is a block of yours.
    const mine = (await team.taskCreate({ channel: 'docs/guides', text: 'Sort the photo folder' })).task.id
    await moveTask(team, mine, 'blocked')
    expect(await blockedBy(team, mine)).toEqual({ principal: me, profile: null })
    expect(await asking(team, [(await team.readThread({ id })).task, (await team.readThread({ id: mine })).task, null], me)).toEqual([{ id, by: `${me}+writer` }])
  })

  it('is listed in Activity wherever it was asked, by its title and the question, until it is answered', async () => {
    const id = await asked()
    const parked = (await team.taskCreate({ channel: 'elsewhere', text: 'Parked' })).task.id
    await moveTask(team, parked, 'backlog')
    const env = { PARADE_STATE: join(dir, 'state') }
    const [question] = (await activity(team, env)).questions
    expect(question).toMatchObject({ id, channel: 'docs/guides', title: 'Pick the newsletter day: monthly or weekly', question: 'Monthly, or weekly in summer?', by: `${me}+writer` })
    expect((await questions(team, me)).map((entry) => entry.id)).toEqual([id])

    await act(team, { do: 'answer', id, text: 'Monthly, on the first Friday.' })
    expect((await activity(team, env)).questions).toEqual([])
  })

  it('is marked in the snapshot of its thread, its channel and its board', async () => {
    const id = await asked()
    const asked_ = [{ id, by: `${me}+writer` }]
    expect((await snapshot(team, { thread: id }, {})).questions).toEqual(asked_)
    expect((await snapshot(team, { channel: 'docs/guides' }, {})).questions).toEqual(asked_)
    expect((await snapshot(team, { channel: 'docs/guides', board: true }, {})).questions).toEqual(asked_)
    expect((await snapshot(team, { channel: 'dev' }, {})).questions).toEqual([])
  })
})

describe('answering', () => {
  it('replies and unblocks in one write, once however often it is sent', async () => {
    const id = await asked()
    const entry: Pending = { key: sendKey(), thread: id, channel: 'docs/guides', text: 'Monthly.', body: 'Monthly.', attachments: [], answer: true }
    expect(sendRequest(entry)).toEqual({ do: 'answer', id, text: 'Monthly.', idempotencyKey: entry.key })
    await act(team, sendRequest(entry))
    await act(team, sendRequest(entry))
    const read = await team.readThread({ id })
    expect(read.replies.map((reply) => reply.text)).toEqual(['monthly, or weekly over the summer?', 'Monthly.'])
    expect(read.task?.state).toBe('ready')
  })

  it('is refused for a task no longer waiting for an answer, and writes nothing', async () => {
    const id = await asked()
    await team.taskUnblock({ id })
    await expect(act(team, { do: 'answer', id, text: 'too late' })).rejects.toMatchObject({ reason: 'not_asking' })
    expect((await team.readThread({ id })).replies.map((reply) => reply.text)).not.toContain('too late')
  })

  it('takes a task and words, nothing else', async () => {
    await expect(act(team, { do: 'answer', id: 'x', text: 'a' })).rejects.toMatchObject({ reason: 'invalid' })
    await expect(act(team, { do: 'answer', id: 3, text: ' ' })).rejects.toMatchObject({ reason: 'invalid' })
  })
})
