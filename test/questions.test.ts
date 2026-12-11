import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { board, type Board } from '@openmuster/muster'
import { act, Refusal } from '../lib/act.ts'
import { activity } from '../lib/follow-store.ts'
import { asking, asks, blockedBy, heldForAnswer, questions } from '../lib/questions.ts'
import { boardOf, cardHash, saveJob, type Job } from '../lib/jobs.ts'
import { snapshot } from '../lib/snapshot.ts'
import { answering, asReply, sendKey, sendRequest, type Pending } from '../lib/store.ts'
import { moveTask } from '../lib/tasks.ts'

let dir: string
let team: Board
let me: string
/** This board, as jobs name it. */
let here: string
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'parade-questions-'))
  team = board({ dir: join(dir, 'board') })
  me = (await team.whoami()).principal
  here = await boardOf(team)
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

/** When the latest `needs_input` block of a task went on, from the log. */
async function blockAt(id: number, kind = 'needs_input'): Promise<{ seq: number; at: string }> {
  const page = await team.events({ after: 0, filter: { re: id, types: ['task.blocked'], kinds: [kind] }, limit: 500 })
  const last = page.events.at(-1)!
  return { seq: last.seq, at: last.at }
}

describe('a question for you', () => {
  it('is a task an agent blocked needs_input, whoever\'s agent it is, and only that', () => {
    const blocked = { state: 'blocked' as const, hold: { kind: 'needs_input', reason: null } }
    const agent = { principal: me, profile: 'researcher' }
    expect(heldForAnswer(blocked)).toBe(true)
    expect(asks(blocked, agent)).toBe(true)
    // Another principal's agent asks you too: it is waiting on the board's owner.
    expect(asks(blocked, { principal: 'local:user:zed', profile: 'scout' })).toBe(true)
    // A person's block, yours or another's, holds the task and asks nothing.
    expect(asks(blocked, { principal: me, profile: null })).toBe(false)
    expect(asks(blocked, { principal: 'local:user:zed', profile: null })).toBe(false)
    // Parked work, and a block of another kind, ask nothing.
    expect(asks({ state: 'blocked', hold: { kind: 'backlog', reason: null } }, agent)).toBe(false)
    expect(asks({ state: 'blocked', hold: { kind: 'failing', reason: null } }, agent)).toBe(false)
    expect(asks({ state: 'ready', hold: null }, agent)).toBe(false)
    expect(asks(blocked, null)).toBe(false)
  })

  it('reads who blocked a task from the board\'s log, and which block it was', async () => {
    const id = await asked()
    expect(await blockedBy(team, id)).toEqual({ principal: me, profile: 'writer' })
    // Parade's own drag to Blocked is a block of yours.
    const mine = (await team.taskCreate({ channel: 'docs/guides', text: 'Sort the photo folder' })).task.id
    await moveTask(team, mine, 'blocked')
    expect(await blockedBy(team, mine)).toEqual({ principal: me, profile: null })
    expect(await asking(team, [(await team.readThread({ id })).task, (await team.readThread({ id: mine })).task, null])).toEqual([{ id, by: `${me}+writer`, seq: (await blockAt(id)).seq }])
  })

  it('reads the log on from where it stopped, past a page of it, to the latest block', async () => {
    const id = await asked()
    // More than one read's worth of the log after the first question; then the same task asks again, by another agent.
    for (let n = 0; n < 1100; n++) await team.post({ channel: 'busy', text: `noise ${n}` })
    expect(await blockedBy(team, id)).toEqual({ principal: me, profile: 'writer' })
    await team.taskUnblock({ id })
    for (let n = 0; n < 1100; n++) await team.post({ channel: 'busy', text: `more noise ${n}` })
    const held = await team.as('reviewer').taskClaim({ id })
    await team.as('reviewer').taskBlock({ id, token: held.token, kind: 'needs_input', reason: 'Which Friday?' })
    expect(await blockedBy(team, id)).toEqual({ principal: me, profile: 'reviewer' })
    expect((await questions(team)).map((question) => [question.id, question.by, question.question])).toEqual([[id, `${me}+reviewer`, 'Which Friday?']])
  })

  it('is listed in Activity wherever it was asked, by its title and the question, as of when it was asked, until it is answered', async () => {
    const id = await asked()
    const parked = (await team.taskCreate({ channel: 'elsewhere', text: 'Parked' })).task.id
    await moveTask(team, parked, 'backlog')
    const env = { PARADE_STATE: join(dir, 'state') }
    const [question] = (await activity(team, env)).questions
    const block = await blockAt(id)
    expect(question).toEqual({ id, channel: 'docs/guides', title: 'Pick the newsletter day: monthly or weekly', question: 'Monthly, or weekly in summer?', by: `${me}+writer`, at: block.at, seq: block.seq })
    expect((await questions(team)).map((entry) => entry.id)).toEqual([id])

    await act(team, { do: 'answer', id, text: 'Monthly, on the first Friday.' })
    expect((await activity(team, env)).questions).toEqual([])
  })

  it('is listed however many tasks are parked or blocked otherwise', async () => {
    const id = await asked()
    for (let n = 0; n < 210; n++) await moveTask(team, (await team.taskCreate({ channel: 'parked', text: `Parked ${n}` })).task.id, 'backlog')
    expect((await questions(team)).map((entry) => entry.id)).toEqual([id])
  })

  it('is not a question when a person, not an agent, put the hold on', async () => {
    const zed = { principal: 'local:user:zed', profile: null }
    const theirs = (await team.backend.taskCreate(zed, { channel: 'docs/guides', text: 'Held by a colleague' })).task
    await team.backend.taskBlock(zed, { id: theirs.id, kind: 'needs_input' })
    expect(await asking(team, [(await team.readThread({ id: theirs.id })).task])).toEqual([])
    expect(await questions(team)).toEqual([])
  })

  it('is still listed when the read marks can\'t be read', async () => {
    const id = await asked()
    // A board whose marks can't be placed (no first event to name it by) still has its questions.
    const blind = new Proxy(team, {
      get: (target, key) => {
        const value = Reflect.get(target, key) as unknown
        if (key === 'events') return (ask: { after?: number; limit?: number }) => (ask.after === 0 && ask.limit === 1 ? Promise.resolve({ events: [], cursor: 0 }) : target.events(ask as never))
        return typeof value === 'function' ? value.bind(target) : value
      },
    }) as Board
    const read = await activity(blind, { PARADE_STATE: join(dir, 'state') })
    expect(read.items).toEqual([])
    expect(read.questions.map((question) => question.id)).toEqual([id])
  })

  it('is marked in the snapshot of its thread, its channel and its board', async () => {
    const id = await asked()
    const asked_ = [{ id, by: `${me}+writer`, seq: (await blockAt(id)).seq }]
    expect((await snapshot(team, { thread: id }, {})).questions).toEqual(asked_)
    expect((await snapshot(team, { channel: 'docs/guides' }, {})).questions).toEqual(asked_)
    expect((await snapshot(team, { channel: 'docs/guides', board: true }, {})).questions).toEqual(asked_)
    expect((await snapshot(team, { channel: 'dev' }, {})).questions).toEqual([])
  })
  it('shows an agent\'s status lines with secrets as [REDACTED], wherever they are listed, and leaves the thread\'s messages as written', async () => {
    const made = await team.as('editor').taskCreate({ channel: 'docs/guides', text: 'Deploy the site' })
    const held = await team.as('writer').taskClaim({ id: made.task.id })
    await team.as('writer').reply({ to: made.task.id, text: 'stuck on PASSWORD=opensesame' })
    await team.as('writer').taskBlock({ id: made.task.id, token: held.token, kind: 'needs_input', reason: 'Is ghp_ABCDEFGHIJKLMNOPQRSTUVWX the right token?' })
    const done = await team.as('editor').taskCreate({ channel: 'docs/guides', text: 'Rotate the key' })
    const doing = await team.as('writer').taskClaim({ id: done.task.id })
    await team.as('writer').taskComplete({ id: done.task.id, token: doing.token, result: 'set API_KEY=abc123abc123 on the host' })
    const shown = '[REDACTED]'
    const open = (await snapshot(team, { thread: made.task.id }, {})).open!
    expect(open.task?.hold?.reason).toBe(`Is ${shown} the right token?`)
    expect(open.replies[0]?.text).toBe('stuck on PASSWORD=opensesame')
    const tasks = (await snapshot(team, { channel: 'docs/guides', board: true }, {})).tasks!.list
    expect(tasks.find((task) => task.id === made.task.id)?.hold?.reason).toBe(`Is ${shown} the right token?`)
    expect(tasks.find((task) => task.id === done.task.id)?.result).toBe(`set API_KEY=${shown} on the host`)
    const threads = (await snapshot(team, { channel: 'docs/guides' }, {})).threads
    expect(threads.find((thread) => thread.message.id === done.task.id)?.task?.result).toBe(`set API_KEY=${shown} on the host`)
    const [question] = (await activity(team, { PARADE_STATE: join(dir, 'state') })).questions
    expect(question?.question).toBe(`Is ${shown} the right token?`)
  })
})

describe('who a question is for', () => {
  const approved = { channel: 'docs/guides', repo: '/work/repo', base: 'main', access: 'sandboxed' as const, hosts: [], budget: 5, timeout: '45m', questions: 'lead' as const, tasks: [] as { id: number; worker: string; check: string | null }[] }
  /** A job holding `id`, saved in a state folder of this test's own, so no real board's jobs are read or written. */
  const jobWith = (id: number, over: Partial<Job> = {}): Record<string, string> => {
    const env = { PARADE_STATE: join(dir, 'state') }
    const card = { ...approved, tasks: [{ id, worker: 'claude', check: null }] }
    saveJob({ id: 'job-a-1111', board: here, ...card, card: cardHash({ board: here, ...card }), approvedAt: '2026-12-11T10:00:00.000Z', answers: {}, runs: {}, escalated: [], closed: false, ...over }, env)
    return env
  }
  /** A task held for approval by an agent, as the work supervisor holds one. */
  async function approval() {
    const made = await team.as('editor').taskCreate({ channel: 'docs/guides', text: BRIEF })
    const held = await team.as('writer').taskClaim({ id: made.task.id })
    await team.as('writer').taskBlock({ id: made.task.id, token: held.token, kind: 'awaiting_approval', reason: 'Merge it?' })
    return made.task.id
  }
  const read = async (id: number) => (await team.readThread({ id })).task

  it('a question inside a lead-first job doesn\'t show as yours until it\'s escalated', async () => {
    const id = await asked()
    const env = jobWith(id)
    const block = await blockAt(id)
    const soon = Date.parse(block.at) + 60_000
    expect(await asking(team, [await read(id)], env, soon)).toEqual([])
    expect(await questions(team, env, soon)).toEqual([])

    // Lead sends it up: the owner sees it, and it was never dropped from the log's open asks meanwhile.
    jobWith(id, { escalated: [id] })
    expect((await questions(team, env, soon)).map((entry) => entry.id)).toEqual([id])
    expect((await asking(team, [await read(id)], env, soon)).map((entry) => entry.id)).toEqual([id])
  })

  it('shows once lead has had ten minutes, and when the job says the owner answers', async () => {
    const id = await asked()
    const env = jobWith(id)
    const at = Date.parse((await blockAt(id)).at)
    expect(await questions(team, env, at + 599_000)).toEqual([])
    expect((await questions(team, env, at + 600_001)).map((entry) => entry.id)).toEqual([id])
    jobWith(id, { questions: 'owner' })
    expect((await questions(team, env, at + 1000)).map((entry) => entry.id)).toEqual([id])
  })

  it('an approval hold in a job reaches the owner only once it is routed there', async () => {
    const id = await approval()
    const env = jobWith(id)
    const at = Date.parse((await blockAt(id, 'awaiting_approval')).at)
    expect(await questions(team, env, at + 1000)).toEqual([])
    expect((await questions(team, env, at + 601_000)).map((entry) => [entry.id, entry.question])).toEqual([[id, 'Merge it?']])
    jobWith(id, { escalated: [id] })
    expect((await asking(team, [await read(id)], env, at + 1000)).map((entry) => entry.id)).toEqual([id])
  })

  it('reads no thread for an approval hold in no job, and makes no jobs folder', async () => {
    await approval()
    const state = join(dir, 'state')
    const env = { PARADE_STATE: state }
    let reads = 0
    const counting = new Proxy(team, {
      get: (target, key) => {
        const value = Reflect.get(target, key) as unknown
        if (key === 'readThread') return (...args: unknown[]) => { reads++; return (value as (...a: unknown[]) => unknown).apply(target, args) }
        return typeof value === 'function' ? value.bind(target) : value
      },
    }) as Board
    expect(await questions(counting, env)).toEqual([])
    expect(reads).toBe(0)
    expect(existsSync(join(state, 'jobs'))).toBe(false)
  })

  it('a job on another board holding the same task id leaves this board\'s task alone (C2)', async () => {
    const id = await asked()
    const env = jobWith(id, { board: join(dir, 'elsewhere', 'main.db') })
    const at = Date.parse((await blockAt(id)).at)
    // As outside any job: the owner's at once, never held back for lead.
    expect((await questions(team, env, at + 1000)).map((entry) => entry.id)).toEqual([id])
    // An approval hold here is no job's, so it is not listed, though the other board's job holds its id.
    const approved = await approval()
    jobWith(approved, { board: join(dir, 'elsewhere', 'main.db'), questions: 'owner' })
    expect((await questions(team, env, Date.now() + 3_600_000)).map((entry) => entry.id)).not.toContain(approved)
  })

  it('keeps approval decisions out of shared answers', async () => {
    const id = await approval()
    const env = jobWith(id, { escalated: [id] })
    const other = await asked()
    const selected = await questions(team, env)
    expect(selected.find(q => q.id === id)?.approval).toBe(true)
    await expect(act(team, { do: 'answerSelected', selected, text: 'Yes' }, env)).rejects.toMatchObject({ reason: 'not_asking' })
    expect((await team.task(other))?.state).toBe('blocked')
    expect((await team.task(id))?.state).toBe('blocked')
  })

  it('answers an approval sent up to the owner from the page, and the task is ready (C1)', async () => {
    const id = await approval()
    const env = jobWith(id, { escalated: [id] })
    expect((await questions(team, env)).map((entry) => entry.id)).toEqual([id])
    await act(team, { do: 'answer', id, text: 'Approved: merge it.' }, env)
    const read = await team.readThread({ id })
    expect(read.task?.state).toBe('ready')
    expect(read.replies.at(-1)?.text).toBe('Approved: merge it.')
  })

  it('answers no approval hold outside a job from the page, as before (C1)', async () => {
    const id = await approval()
    // A job on another board holds the same id: this task is in no job here.
    const env = jobWith(id, { board: join(dir, 'elsewhere', 'main.db'), escalated: [id] })
    await expect(act(team, { do: 'answer', id, text: 'Approved.' }, env)).rejects.toBeInstanceOf(Refusal)
    expect((await team.readThread({ id })).task?.state).toBe('blocked')
  })

  it('an approval hold on a task in no job is not a question for the owner', async () => {
    const id = await approval()
    const env = { PARADE_STATE: join(dir, 'state') }
    expect(await questions(team, env, Date.now() + 3_600_000)).toEqual([])
    expect(await asking(team, [await read(id)], env, Date.now() + 3_600_000)).toEqual([])
    // Nor is it in one job's channel but another task's job.
    jobWith(id + 100)
    expect(await questions(team, env, Date.now() + 3_600_000)).toEqual([])
  })
})

describe('answering', () => {
  it('replies and unblocks in one write, once however often it is sent', async () => {
    const id = await asked()
    const { seq } = await blockAt(id)
    const entry: Pending = { key: sendKey(), thread: id, channel: 'docs/guides', text: 'Monthly.', body: 'Monthly.', attachments: [], answer: true, asked: seq }
    expect(sendRequest(entry)).toEqual({ do: 'answer', id, text: 'Monthly.', asked: seq, idempotencyKey: entry.key })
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

  it('is refused when a newer question replaced the one it answers, and leaves the newer one held', async () => {
    const id = await asked()
    const first = await blockAt(id)
    await act(team, { do: 'answer', id, text: 'Monthly.', asked: first.seq })
    const held = await team.as('writer').taskClaim({ id })
    await team.as('writer').taskBlock({ id, token: held.token, kind: 'needs_input', reason: 'And the paper?' })
    // A late try of an answer to the first question: refused, the second still waiting.
    await expect(act(team, { do: 'answer', id, text: 'Monthly, again.', asked: first.seq, idempotencyKey: sendKey() })).rejects.toMatchObject({ reason: 'not_asking' })
    expect((await team.readThread({ id })).task?.state).toBe('blocked')
    await act(team, { do: 'answer', id, text: 'Recycled.', asked: (await blockAt(id)).seq })
    expect((await team.readThread({ id })).task?.state).toBe('ready')
  })

  it('takes a task and words, nothing else', async () => {
    await expect(act(team, { do: 'answer', id: 'x', text: 'a' })).rejects.toMatchObject({ reason: 'invalid' })
    await expect(act(team, { do: 'answer', id: 3, text: ' ' })).rejects.toMatchObject({ reason: 'invalid' })
    await expect(act(team, { do: 'answer', id: 3, text: 'a', asked: 'first' })).rejects.toMatchObject({ reason: 'invalid' })
  })

  it('sends a refused answer as a plain reply, under a key of its own', async () => {
    const entry: Pending = { key: 'send-a', thread: 7, channel: 'docs/guides', text: 'Monthly.', body: 'Monthly.', attachments: [], answer: true, asked: 12, error: 'no', reason: 'not_asking' }
    const reply = asReply(entry, 'send-b')
    expect(reply).toEqual({ key: 'send-b', thread: 7, channel: 'docs/guides', text: 'Monthly.', body: 'Monthly.', attachments: [] })
    expect(sendRequest(reply)).toEqual({ do: 'reply', to: 7, text: 'Monthly.', attachments: [], idempotencyKey: 'send-b' })
  })

  it('knows when an answer to a thread is on its way, or refused and not let go', () => {
    const answer: Pending = { key: 'a', thread: 7, channel: 'c', text: 't', body: 't', attachments: [], answer: true }
    expect(answering([answer], 7)).toBe(true)
    expect(answering([{ ...answer, error: 'no', reason: 'not_asking' }], 7)).toBe(true)
    expect(answering([answer], 8)).toBe(false)
    expect(answering([{ ...answer, answer: undefined }], 7)).toBe(false)
  })
})

it('answers only the selected questions and refuses stale or repeated selections before writing', async () => {
  const first = await asked()
  const second = await asked('reviewer')
  const third = await asked('editor')
  const selected = (await questions(team)).filter(q => q.id !== third).map(({ id, seq }) => ({ id, seq }))
  const body = { do: 'answerSelected' as const, text: 'Weekly.', selected }
  await expect(act(team, { ...body, selected: [selected[0]!, selected[0]!] })).rejects.toMatchObject({ reason: 'invalid' })
  await expect(act(team, { ...body, selected: [selected[0]!, { id: first, seq: 1 }] })).rejects.toMatchObject({ reason: 'not_asking' })
  expect(await questions(team)).toHaveLength(3)
  await act(team, body)
  for (const id of [first, second]) {
    expect((await team.task(id))?.state).toBe('ready')
    expect((await team.readThread({ id })).replies.at(-1)?.text).toBe('Weekly.')
  }
  expect((await questions(team)).map(q => q.id)).toEqual([third])
})
