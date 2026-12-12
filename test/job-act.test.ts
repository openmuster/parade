// The work view's actions, through POST /api/act: Stop, Retry, Accept anyway and Take over. Each changes work, so
// each is the owner's act and asks for the key always, on this machine too, and each is refused while no host runs
// work. Against setup.ts's temporary board; a run is a process of this test's own, in a group of its own as the
// supervisor starts `mu run`, whose command line names its task.
import { spawn, type ChildProcess } from 'node:child_process'
import { rmSync, writeFileSync } from 'node:fs'
import { board, type Board } from '@openmuster/muster'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { POST } from '../app/api/act/route.ts'
import { hostRecord } from '../lib/host-record.ts'
import { boardOf, cardHash, jobsDir, loadJob, saveJob, type Job } from '../lib/jobs.ts'

const KEY = 'test-key-0123456789abcdef'
const HOST = '127.0.0.1:4310'
const VERIFIER = 'abcdefghijklmnopqrstuvwxyz0123456789ABCD'

let team: Board
let worker: Board
let here: string
let channel: string
let n = 0
const runs: ChildProcess[] = []

beforeAll(async () => {
  team = board({ dir: process.env.MUSTER_DIR! })
  worker = team.as('worker')
  here = await boardOf(team)
})
afterAll(() => team.close())

beforeEach(() => {
  vi.stubEnv('PARADE_KEY', KEY)
  channel = `act-${++n}`
  rmSync(jobsDir(), { recursive: true, force: true })
  hostUp(true)
})
afterEach(() => {
  for (const run of runs.splice(0)) run.kill('SIGKILL')
  rmSync(hostRecord(), { force: true })
  vi.unstubAllEnvs()
})

const hostUp = (on: boolean) => {
  if (on) writeFileSync(hostRecord(), JSON.stringify({ pid: process.pid, url: 'http://127.0.0.1:4313', board: here }), { mode: 0o600 })
  else rmSync(hostRecord(), { force: true })
}

const post = (body: unknown, keyed = true): Request =>
  new Request(`http://${HOST}/api/act`, { method: 'POST', headers: { host: HOST, origin: `http://${HOST}`, 'content-type': 'application/json', ...(keyed ? { cookie: `parade_key=${KEY}` } : {}) }, body: JSON.stringify(body) })

async function act(body: unknown, keyed = true): Promise<{ status: number; ok?: unknown; error?: { reason: string; message: string } }> {
  const response = await POST(post(body, keyed))
  return { status: response.status, ...((await response.json()) as object) }
}

function job(ids: number[], over: Partial<Job> = {}): Job {
  const approved = { board: here, channel, repo: '/src/app', base: 'a'.repeat(40), access: 'sandboxed' as const, hosts: [], budget: 5, timeout: '45m', questions: 'lead' as const, tasks: ids.map((id) => ({ id, worker: 'worker', check: null })) }
  const saved: Job = { id: `job-${(2000 + n).toString(36)}${ids[0]}-abcd`, ...approved, card: cardHash(approved), approvedAt: new Date().toISOString(), answers: {}, runs: {}, escalated: [], closed: false, ...over }
  saveJob(saved)
  return saved
}

const task = async (extra: Record<string, unknown> = {}): Promise<number> => (await team.taskCreate({ channel, text: 'Fix the pager', for: 'worker', ...extra } as Parameters<Board['taskCreate']>[0])).task.id
const claim = async (id: number, verifier = false): Promise<string> => (await worker.taskClaim({ id, ...(verifier ? { verifier: VERIFIER } : {}) } as Parameters<Board['taskClaim']>[0]) as { token: string }).token
const asked = async (id: number): Promise<void> => {
  await worker.taskBlock({ id, token: await claim(id), kind: 'needs_input', reason: 'Which cap?' })
}

describe('the work actions ask for the key always, and a working host', () => {
  it('refuses each without the key on this machine, where a post needs none', async () => {
    hostUp(false)
    const id = await task()
    const saved = job([id])
    for (const body of [{ do: 'jobStop', job: saved.id }, { do: 'jobRetry', job: saved.id, task: id }, { do: 'checkAccept', job: saved.id, task: id }, { do: 'takeOver', job: saved.id, task: id }]) {
      const got = await act(body, false)
      expect(got.status, body.do).toBe(401)
      expect(got.error?.reason).toBe('key')
    }
    expect((await act({ do: 'post', channel, text: 'hello' }, false)).status).toBe(200)
    expect(loadJob(saved.id)!.closed).toBe(false)
  })

  it('refuses each while no host runs work, saying so, and changes nothing', async () => {
    const id = await task()
    await asked(id)
    const saved = job([id])
    hostUp(false)
    for (const body of [{ do: 'jobStop', job: saved.id }, { do: 'jobRetry', job: saved.id, task: id }, { do: 'checkAccept', job: saved.id, task: id }, { do: 'takeOver', job: saved.id, task: id }]) {
      const got = await act(body)
      expect(got.error?.reason, body.do).toBe('down')
      expect(got.error?.message).toMatch(/host isn't running work/)
    }
    expect(loadJob(saved.id)).toMatchObject({ closed: false, escalated: [] })
  })

  it('refuses a job of another board, a task not in the job, and a job that isn\'t there', async () => {
    const id = await task()
    const other = await task()
    const elsewhere = job([id], { board: '/boards/elsewhere.db' })
    expect((await act({ do: 'takeOver', job: elsewhere.id, task: id })).error?.reason).toBe('not_found')
    const saved = job([id])
    expect((await act({ do: 'takeOver', job: saved.id, task: other })).error?.reason).toBe('not_found')
    expect((await act({ do: 'jobStop', job: 'job-nothere-abcd' })).error?.reason).toBe('not_found')
    expect((await act({ do: 'jobStop', job: '../../etc' })).error?.reason).toBe('not_found')
  })
})

describe('Take over', () => {
  it('sends lead\'s question to the owner now', async () => {
    const id = await task()
    await asked(id)
    const saved = job([id])
    expect((await act({ do: 'takeOver', job: saved.id, task: id })).status).toBe(200)
    expect(loadJob(saved.id)!.escalated).toEqual([id])
  })

  it('refuses a task asking nothing, or already the owner\'s', async () => {
    const id = await task()
    const saved = job([id])
    expect((await act({ do: 'takeOver', job: saved.id, task: id })).error?.reason).toBe('not_asking')
    await asked(id)
    job([id], { id: saved.id, escalated: [id] })
    expect((await act({ do: 'takeOver', job: saved.id, task: id })).error?.reason).toBe('not_asking')
  })
})

describe('Stop', () => {
  it('closes the work and ends its live runs, as `pnpm job stop` does', async () => {
    const id = await task()
    await claim(id)
    const run = spawn(process.execPath, ['-e', 'process.on("SIGTERM", () => process.exit(0)); setTimeout(() => {}, 60_000)', 'run', String(id)], { stdio: 'ignore', detached: true })
    runs.push(run)
    const ended = new Promise<void>((done) => run.once('exit', () => done()))
    // Its command line must say `run <id>` before the stop looks at it.
    await new Promise((done) => setTimeout(done, 300))
    const saved = job([id], { runs: { [id]: { pid: run.pid!, run: 1, state: 'running' } } })
    const got = await act({ do: 'jobStop', job: saved.id })
    expect(got.status).toBe(200)
    expect(got.ok).toMatchObject({ id: saved.id, stopped: [id], unstopped: [] })
    expect(loadJob(saved.id)!.closed).toBe(true)
    await ended
  })
})

describe('Retry', () => {
  it('clears a stall', async () => {
    const id = await task()
    const saved = job([id], { runs: { [id]: { pid: null, run: 3, state: 'exited', exit: 0, stalled: true } } })
    expect((await act({ do: 'jobRetry', job: saved.id, task: id })).status).toBe(200)
    expect(loadJob(saved.id)!.runs[id]!.stalled).toBeUndefined()
  })

  it('reopens a failed task, its check\'s attempts with it, for the host to run again', async () => {
    const id = await task({ check: { command: 'pnpm test', attempts: 1 } })
    const token = await claim(id, true)
    await worker.taskComplete({ id, token, result: 'done' })
    await worker.taskVerdict({ id, token, pass: false, reason: 'exit 1', verifier: VERIFIER } as Parameters<Board['taskVerdict']>[0])
    expect((await team.task(id))!.failKind).toBe('verify_failed')
    const saved = job([id])
    expect((await act({ do: 'jobRetry', job: saved.id, task: id })).status).toBe(200)
    expect(await team.task(id)).toMatchObject({ state: 'ready', check: { failed: 0 } })
  })

  it('refuses a task that is neither stalled nor failed, and work that was stopped', async () => {
    const id = await task()
    const saved = job([id])
    expect((await act({ do: 'jobRetry', job: saved.id, task: id })).error?.reason).toBe('not_stuck')
    job([id], { id: saved.id, closed: true, runs: { [id]: { pid: null, run: 1, state: 'exited', stalled: true } } })
    expect((await act({ do: 'jobRetry', job: saved.id, task: id })).error?.reason).toBe('closed')
  })
})

describe('Accept anyway', () => {
  it('refuses a check that failed for good: muster failed the task, and there is no hold to release', async () => {
    const id = await task({ check: { command: 'pnpm test', attempts: 1 } })
    const token = await claim(id, true)
    await worker.taskComplete({ id, token, result: 'done' })
    await worker.taskVerdict({ id, token, pass: false, reason: 'exit 1', verifier: VERIFIER } as Parameters<Board['taskVerdict']>[0])
    const saved = job([id])
    const got = await act({ do: 'checkAccept', job: saved.id, task: id })
    expect(got.error?.reason).toBe('not_held')
    expect((await team.task(id))!.state).toBe('failed')
  })

  it('releases a verify_failed hold as the owner', async () => {
    const id = await task()
    await worker.taskBlock({ id, token: await claim(id), kind: 'verify_failed', reason: 'the check failed' })
    const saved = job([id])
    expect((await act({ do: 'checkAccept', job: saved.id, task: id })).status).toBe(200)
    expect((await team.task(id))!.state).not.toBe('blocked')
  })

  it('refuses work that was stopped, and leaves the hold', async () => {
    const id = await task()
    await worker.taskBlock({ id, token: await claim(id), kind: 'verify_failed', reason: 'the check failed' })
    const saved = job([id], { closed: true })
    expect((await act({ do: 'checkAccept', job: saved.id, task: id })).error?.reason).toBe('closed')
    expect((await team.task(id))!.state).toBe('blocked')
  })
})

it('adds one sandboxed task with the shared brief and rejects a duplicate submission', async () => {
  const saved = job([await task()], { brief: 'Keep existing URLs.' })
  const body = { do: 'jobAdd', job: saved.id, count: 1, text: 'Check the footer' }
  expect((await act(body, false)).status).toBe(401)
  const got = await act(body)
  expect(got.error).toBeUndefined()
  const fresh = loadJob(saved.id)!
  expect(fresh.tasks).toHaveLength(2)
  const id = fresh.tasks[1]!.id
  expect((await team.readThread({ id })).message.text).toBe('Check the footer\n\nShared brief\nKeep existing URLs.')
  expect((await team.task(id))?.state).toBe('ready')
  expect((await act(body)).error?.reason).toBe('changed')
})

it('rejects additions to full access, fixed roster, staged or closed work', async () => {
  const id = await task()
  for (const over of [{ access: 'full' as const }, { provider: 'codex' as const }, { tasks: [{ id, stage: 1, worker: 'worker', check: null }] }, { closed: true }]) {
    const saved = job([id], over)
    expect((await act({ do: 'jobAdd', job: saved.id, count: 1, text: 'Extra' })).error).toBeDefined()
    expect(loadJob(saved.id)!.tasks).toHaveLength(1)
  }
})

it('takes back only the selected run of a claimed task', async () => {
  const id = await task()
  await claim(id)
  const saved = job([id], { runs: { [id]: { run: 2, state: 'running', pid: 12345 } } })
  const body = { do: 'jobRestart', job: saved.id, task: id, run: 2 }
  expect((await act(body, false)).status).toBe(401)
  expect((await act({ ...body, run: 1 })).error?.reason).toBe('changed')
  expect(loadJob(saved.id)!.runs[id]?.restart).toBeUndefined()
  expect((await act(body)).status).toBe(200)
  expect(loadJob(saved.id)!.runs[id]?.restart).toBe(true)
})

it('pauses only keyed, open work on this board and resumes without closing it', async () => {
  const j = job([await task()])
  const pause = { do: 'jobPause', job: j.id }
  expect((await act(pause, false)).status).toBe(401)
  expect((await act(pause)).ok).toEqual({ paused: true })
  expect(loadJob(j.id)).toMatchObject({ paused: true, closed: false })
  expect((await act({ ...pause, do: 'jobResume' })).ok).toEqual({ paused: false })
  saveJob({ ...j, closed: true })
  expect((await act(pause)).error?.reason).toBe('closed')
})
