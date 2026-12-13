// GET /api/jobs: this board's work and each task's state, as the work view shows it (spec section 7). Each state
// is read from the job's record of its runs plus the task on the board, never from presence. Against setup.ts's
// temporary board; a run is a process of this test's own whose command line names the task, as `mu run <id>` would.
import { spawn, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import { rmSync, writeFileSync } from 'node:fs'
import { board, type Board } from '@openmuster/muster'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { GET } from '../app/api/jobs/route.ts'
import { hostRecord } from '../lib/host-record.ts'
import { boardOf, cardHash, jobsDir, saveJob, type Job } from '../lib/jobs.ts'
import { formatted } from '../lib/lead.ts'
import { ESCALATE_AFTER } from '../lib/routing.ts'
import { readThreads, workList, type WorkDetail, type WorkList } from '../lib/work-state.ts'

const KEY = 'test-key-0123456789abcdef'
const HOST = '127.0.0.1:4310'
const SERVED = 'http://127.0.0.1:4313'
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
  channel = `list-${++n}`
  rmSync(jobsDir(), { recursive: true, force: true })
  hostUp(true)
})

afterEach(() => {
  for (const run of runs.splice(0)) run.kill('SIGKILL')
  rmSync(hostRecord(), { force: true })
  vi.unstubAllEnvs()
})

/** The record a running host writes; this process stands in for it. */
const hostUp = (on: boolean) => {
  if (on) writeFileSync(hostRecord(), JSON.stringify({ pid: process.pid, url: SERVED, board: here }), { mode: 0o600 })
  else rmSync(hostRecord(), { force: true })
}

/** A process whose command line says `run <id>`, as the supervisor's `alive` looks for. */
const liveRun = (id: number): number => {
  const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60_000)', 'run', String(id)], { stdio: 'ignore' })
  runs.push(child)
  return child.pid!
}

const get = (cookie: string | null = `parade_key=${KEY}`, query = ''): Request => new Request(`http://${HOST}/api/jobs${query}`, { headers: { host: HOST, ...(cookie ? { cookie } : {}) } })

/** The rail's list: each work's id, title and state, and nothing more. */
async function list(): Promise<WorkList> {
  const response = await GET(get())
  const body = (await response.json()) as { ok: WorkList; error?: unknown }
  expect(body.error).toBeUndefined()
  return body.ok
}

/** One work in full, as its view reads it. */
async function detail(id: string): Promise<WorkDetail> {
  const response = await GET(get(`parade_key=${KEY}`, `?id=${encodeURIComponent(id)}`))
  const body = (await response.json()) as { ok: WorkDetail; error?: unknown }
  expect(body.error).toBeUndefined()
  return body.ok
}

/** A job over the given tasks, in the test's channel. */
function job(ids: number[], over: Partial<Job> = {}): Job {
  const approved = { board: here, channel, repo: '/src/app', base: 'a'.repeat(40), access: 'sandboxed' as const, hosts: [], budget: 5, timeout: '45m', questions: 'lead' as const, tasks: ids.map((id) => ({ id, worker: 'worker', check: 'pnpm test' })) }
  const saved: Job = { id: `job-${(1000 + n).toString(36)}${ids[0]}-abcd`, ...approved, card: cardHash(approved), approvedAt: new Date().toISOString(), answers: {}, runs: {}, escalated: [], closed: false, ...over }
  saveJob(saved)
  return saved
}

const task = async (text = 'Fix the pager', extra: Record<string, unknown> = {}): Promise<number> => (await team.taskCreate({ channel, text, for: 'worker', ...extra } as Parameters<Board['taskCreate']>[0])).task.id

/** Claimed by the worker, as a run claims it. */
const claim = async (id: number, verifier = false): Promise<string> => (await worker.taskClaim({ id, ...(verifier ? { verifier: VERIFIER } : {}) } as Parameters<Board['taskClaim']>[0]) as { token: string }).token

const one = async (id: number) => {
  const works = await Promise.all((await list()).jobs.map(async (entry) => (await detail(entry.id)).job))
  const found = works.flatMap((entry) => entry?.tasks ?? []).find((entry) => entry.id === id)
  expect(found).toBeDefined()
  return found!
}

describe('GET /api/jobs', () => {
  it('asks for the key always, on this machine too', async () => {
    expect((await GET(get(null))).status).toBe(401)
    expect((await GET(get('parade_key=wrong'))).status).toBe(401)
  })

  it('says when the host is down, and still reads the work from the job files and the board', async () => {
    const id = await task()
    const saved = job([id])
    hostUp(false)
    const read = await list()
    expect(read.hostDown).toBe(true)
    expect(read.jobs.map((entry) => entry.id)).toEqual([saved.id])
    expect((await detail(saved.id)).job!.tasks.map((entry) => entry.id)).toEqual([id])
    hostUp(true)
    expect((await list()).hostDown).toBe(false)
  })

  it('reads nothing of another board\'s jobs, and makes no jobs folder to read', async () => {
    const id = await task()
    job([id], { board: '/boards/elsewhere.db' })
    expect((await list()).jobs).toEqual([])
    rmSync(jobsDir(), { recursive: true, force: true })
    expect((await list()).jobs).toEqual([])
  })

  it('Working: a live run of a claimed task, with its last line, redacted', async () => {
    const id = await task()
    await claim(id)
    await worker.reply({ to: id, text: 'Reading the pager with API_KEY=abc123 set\nsecond line' })
    job([id], { runs: { [id]: { pid: liveRun(id), run: 1, state: 'running' } } })
    const got = await one(id)
    expect(got.state).toBe('working')
    expect(got.line).toBe('Reading the pager with API_KEY=[REDACTED] set')
  })

  it('tracks owner approval across requeue and excludes runner instructions from live activity', async () => {
    const id = await task()
    const token = await claim(id)
    await worker.taskBlock({ id, token, kind: 'awaiting_approval', reason: 'Ready' })
    await team.taskAnswer({ ids: [id], kind: 'awaiting_approval', text: 'Approved.\n\nGood' })
    job([id])
    expect(await one(id)).toMatchObject({ state: 'waiting', approved: true })
    await claim(id)
    await worker.reply({ to: id, text: 'Preparing the report' })
    await worker.reply({ to: id, text: "The worktree of branch is kept on the runner's machine for a look: mu worktrees lists it" })
    expect(await one(id)).toMatchObject({ state: 'working', approved: true, claimedAt: expect.any(String), line: 'Preparing the report' })
  })

  it('Lead deciding: a worker\'s question in lead-first work, lead not yet past its time', async () => {
    const id = await task()
    const token = await claim(id)
    await worker.taskBlock({ id, token, kind: 'needs_input', reason: 'Raise the cap, or ship without marks?' })
    // A run that ends in a block exits 1: that is no crash.
    job([id], { runs: { [id]: { pid: null, run: 1, state: 'exited', exit: 1 } } })
    const got = await one(id)
    expect(got.state).toBe('lead')
    expect(got.since).toEqual(expect.any(String))
    expect(got.exit).toBeUndefined()
  })

  it('Needs you: the question escalated to the owner, with lead\'s options and pick, and the block to answer', async () => {
    const id = await task()
    const token = await claim(id)
    await worker.taskBlock({ id, token, kind: 'needs_input', reason: 'Raise the cap, or ship without marks?' })
    await team.reply({ to: id, text: formatted({ do: 'escalate', question: 'Raise the core cap by 3 KB?', options: [{ label: 'Raise the cap', leadsTo: 'marks on web, merge today' }, { label: 'Marks off on web', leadsTo: 'no cap change' }], pick: 1, blocks: [] }, id) })
    job([id], { escalated: [id] })
    const got = await one(id)
    expect(got.state).toBe('needs')
    expect(got.line).toBe('Raise the cap, or ship without marks?')
    expect(got.asked).toEqual(expect.any(Number))
    expect(got.escalation).toEqual({ question: 'Raise the core cap by 3 KB?', reason: null, options: [{ label: 'Raise the cap', leadsTo: 'marks on web, merge today' }, { label: 'Marks off on web', leadsTo: 'no cap change' }], pick: 1 })
  })

  it('Needs you, too, once lead has had its 10 minutes', async () => {
    const id = await task()
    const token = await claim(id)
    await worker.taskBlock({ id, token, kind: 'needs_input', reason: 'Which cap?' })
    job([id])
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + ESCALATE_AFTER + 1000)
    try {
      expect((await one(id)).state).toBe('needs')
    } finally {
      vi.useRealTimers()
    }
  })

  it('Needs you: a hold that asks nothing, with its kind and reason, never read as working', async () => {
    const id = await task()
    const token = await claim(id)
    await worker.taskBlock({ id, token, kind: 'refs_changed', reason: 'This task\'s run changed refs' })
    job([id], { runs: { [id]: { pid: null, run: 1, state: 'exited', exit: 1 } } })
    const got = await one(id)
    expect(got.state).toBe('needs')
    expect(got.hold).toBe('refs_changed')
    expect(got.line).toBe('This task\'s run changed refs')
    expect(got.asked).toBeUndefined()
  })

  it('redacts a hold\'s kind, in its line and as its hold', async () => {
    const id = await task()
    const token = await claim(id)
    await worker.taskBlock({ id, token, kind: 'sk-ant-api03-abcdef_0123456789-xyzxyz' } as Parameters<Board['taskBlock']>[0])
    job([id], { runs: { [id]: { pid: null, run: 1, state: 'exited', exit: 1 } } })
    const got = await one(id)
    expect(got.state).toBe('needs')
    expect(got.hold).toBe('[REDACTED]')
    expect(got.line).toBe('Held: [REDACTED]')
  })

  it('Check failed: the check used its attempts, with the attempt, the check and an excerpt', async () => {
    const id = await task('Fix the pager', { check: { command: 'pnpm test', attempts: 2 } })
    const token = await claim(id, true)
    for (const attempt of [1, 2]) {
      await worker.taskComplete({ id, token, result: 'done' })
      await worker.taskVerdict({ id, token, pass: false, reason: 'exit 1', verifier: VERIFIER } as Parameters<Board['taskVerdict']>[0])
      await worker.reply({ to: id, text: `check failed (attempt ${attempt} of 2): exited 1\n\n\`\`\`\n> vitest run\nFAIL src/pager.test.ts token=s3cret\n\`\`\`` })
    }
    job([id], { runs: { [id]: { pid: null, run: 1, state: 'exited', exit: 1 } } })
    const got = await one(id)
    expect(got.state).toBe('checkFailed')
    expect(got.attempt).toBe(2)
    expect(got.attempts).toBe(2)
    expect(got.check).toBe('pnpm test')
    expect(got.line).toBe('FAIL src/pager.test.ts token=[REDACTED]')
  })

  it('Stopped: a run that crashed, with the reason and its exit code', async () => {
    const id = await task()
    const token = await claim(id)
    await worker.taskFail({ id, token, reason: 'the agent exited 137' })
    job([id], { runs: { [id]: { pid: null, run: 2, state: 'exited', exit: 137 } } })
    const got = await one(id)
    expect(got.state).toBe('stopped')
    expect(got.exit).toBe(137)
    expect(got.line).toBe('the agent exited 137')
  })

  it('keeps sandbox failures readable without showing terminal instructions', async () => {
    const id = await task()
    await claim(id)
    await worker.reply({ to: id, text: 'mu run refused to start on this task (sandbox_unavailable): Run the same mu run by hand' })
    job([id], { runs: { [id]: { pid: null, run: 1, state: 'exited', exit: 1 } } })
    const got = await one(id)
    expect(got.line).toContain('sandbox')
    expect(got.line).not.toContain('mu run')
    expect(got.claimUntil).toEqual(expect.any(String))
  })

  it('retains the last labeled sandbox failure posted before a claim', async () => {
    const id = await task()
    await worker.reply({ to: id, text: 'mu run refused to start on this task (sandbox_unavailable): try again', labels: { refused: 'sandbox_unavailable' } })
    await claim(id)
    job([id], { runs: { [id]: { pid: null, run: 1, state: 'exited', exit: 1 } } })
    expect((await one(id)).line).toContain('sandbox')
  })

  it('Stopped: a claimed task whose recorded run is gone', async () => {
    const id = await task()
    await claim(id)
    job([id], { runs: { [id]: { pid: 999_999, run: 1, state: 'running' } } })
    const got = await one(id)
    expect(got.state).toBe('stopped')
  })

  it('Stopped: a stalled task, and the unsettled tasks of work that was stopped', async () => {
    const a = await task()
    const b = await task()
    job([a], { runs: { [a]: { pid: null, run: 3, state: 'exited', exit: 0, stalled: true } } })
    const stalled = await one(a)
    expect(stalled.state).toBe('stopped')
    expect(stalled.stalled).toBe(true)
    job([b], { closed: true })
    expect((await one(b)).state).toBe('stopped')
  })

  it('Waiting on #n: a task that needs another, muted', async () => {
    const first = await task()
    const next = await task('Then the docs', { needs: [first] })
    job([first, next])
    const got = await one(next)
    expect(got.state).toBe('waiting')
    expect(got.line).toBe(`Waiting on #${first}`)
  })

  it('Waiting, too: ready, before the host starts it', async () => {
    const id = await task()
    job([id])
    expect((await one(id)).state).toBe('waiting')
  })

  it('Done: the result line and the branch it was brought in on', async () => {
    const id = await task()
    const token = await claim(id)
    await worker.taskComplete({ id, token, result: 'Pager fixed\nmore words' })
    job([id], { runs: { [id]: { pid: null, run: 1, state: 'exited', exit: 0 } } })
    const got = await one(id)
    expect(got.state).toBe('done')
    expect(got.line).toBe('Pager fixed')
    expect(got.report).toBe('Pager fixed\nmore words')
    expect(got.branch).toBe(`muster/${createHash('sha256').update(SERVED).digest('hex').slice(0, 8)}/${id}`)
  })

  it('a work\'s state is its most urgent task\'s, and its title its thread\'s or first task\'s', async () => {
    const done = await task('Write the notes')
    await worker.taskComplete({ id: done, token: await claim(done), result: 'ok' })
    const asking = await task('Fix the pager')
    await worker.taskBlock({ id: asking, token: await claim(asking), kind: 'needs_input', reason: 'Which?' })
    const saved = job([done, asking], { escalated: [asking] })
    // The thread identifies an already-started proposal even outside the work view.
    expect((await list()).jobs).toEqual([{ id: saved.id, thread: done, title: 'Write the notes', state: 'needs',channel:saved.channel,attention:1,active:false }])
    const work = (await detail(saved.id)).job
    expect(work!.state).toBe('needs')
    expect(work!.title).toBe('Write the notes')
    expect(work!.channel).toBe(channel)
    expect(work!.access).toBe(saved.access)
    // Paths stay off the list: the page needs none of them here.
    expect(JSON.stringify(work)).not.toContain('/src/app')
  })
})

describe('GET /api/jobs, more', () => {
  it('a work id that is not this board\'s, or not one, reads as no work', async () => {
    expect((await detail('job-nothere-abcd')).job).toBeNull()
    expect((await detail('../etc')).job).toBeNull()
  })

  it('redacts what the host sent up: the question, the reason, and each option', async () => {
    const id = await task()
    const token = await claim(id)
    await worker.taskBlock({ id, token, kind: 'needs_input', reason: 'Which key?' })
    await team.reply({ to: id, text: formatted({ do: 'escalate', question: 'Use API_KEY=abc123 here?', options: [{ label: 'Use ghp_0123456789abcdefABCDEF0123456789abcd', leadsTo: 'set TOKEN=xyz' }, { label: 'No', leadsTo: 'ask again' }], pick: null, blocks: [] }, id) })
    job([id], { escalated: [id] })
    const got = await one(id)
    expect(got.escalation).toEqual({ question: 'Use API_KEY=[REDACTED] here?', reason: null, options: [{ label: 'Use [REDACTED]', leadsTo: 'set TOKEN=[REDACTED]' }, { label: 'No', leadsTo: 'ask again' }], pick: null })
  })

  it('shows no escalation older than the question asked now', async () => {
    const id = await task()
    let token = await claim(id)
    await worker.taskBlock({ id, token, kind: 'needs_input', reason: 'Q1?' })
    await team.reply({ to: id, text: "Needs your answer on #" + id + ": lead didn't answer within 10 minutes. The question is above in this thread." })
    await team.taskAnswer({ ids: [id], text: 'A1' })
    await new Promise((done) => setTimeout(done, 20))
    token = await claim(id)
    await worker.taskBlock({ id, token, kind: 'needs_input', reason: 'Q2?' })
    job([id])
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + ESCALATE_AFTER + 1000)
    try {
      const got = await one(id)
      expect(got.state).toBe('needs')
      expect(got.line).toBe('Q2?')
      expect(got.escalation).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('says what Restart would do: clear a stall, reopen a failure, or nothing', async () => {
    const stalled = await task()
    const failed = await task()
    await worker.taskFail({ id: failed, token: await claim(failed), reason: 'crashed' })
    const canceled = await task()
    await team.taskCancel({ id: canceled })
    const gone = await task()
    await claim(gone)
    job([stalled, failed, canceled, gone], { runs: { [stalled]: { pid: null, run: 3, state: 'exited', exit: 0, stalled: true }, [gone]: { pid: 999_999, run: 1, state: 'running' } } })
    expect((await one(stalled)).retry).toBe('stall')
    expect((await one(failed)).retry).toBe('reopen')
    expect((await one(canceled)).retry).toBeNull()
    expect((await one(gone)).retry).toBeNull()
    const closed = await task()
    await worker.taskFail({ id: closed, token: await claim(closed), reason: 'crashed' })
    job([closed], { closed: true })
    expect((await one(closed)).retry).toBeNull()
  })

  it('says stall for a failed task whose runs stalled, as Retry clears the stall first', async () => {
    const id = await task()
    await worker.taskFail({ id, token: await claim(id), reason: 'crashed' })
    job([id], { runs: { [id]: { pid: null, run: 3, state: 'exited', exit: 0, stalled: true } } })
    expect((await one(id)).retry).toBe('stall')
  })

  it('names no branch when neither the host recorded one nor a host can work it out, whatever the thread says', async () => {
    const id = await task()
    const token = await claim(id)
    await worker.reply({ to: id, text: `Brought in as muster/0badc0de/${id}` })
    await worker.taskComplete({ id, token, result: 'ok' })
    job([id])
    hostUp(false)
    const got = await one(id)
    expect(got.state).toBe('done')
    expect(got.branch).toBeUndefined()
  })

  it('names the branch the host recorded, else the one it works out, never one the thread names', async () => {
    const id = await task()
    const token = await claim(id)
    await worker.reply({ to: id, text: `Brought in as muster/0badc0de/${id}` })
    await worker.taskComplete({ id, token, result: 'ok' })
    const saved = job([id])
    expect((await one(id)).branch).toBe(`muster/${createHash('sha256').update(SERVED).digest('hex').slice(0, 8)}/${id}`)
    saveJob({ ...saved, branches: { [id]: { branch: `muster/feedface/${id}`, tip: 'c'.repeat(40) } } })
    expect((await one(id)).branch).toBe(`muster/feedface/${id}`)
  })
})

describe('workList: what one read costs', () => {
  it('reads a board once in two seconds while nothing moves, and once for asks made together', async () => {
    const id = await task()
    job([id])
    const spy = vi.spyOn(team, 'readThread')
    try {
      await Promise.all([workList(team), workList(team)])
      const first = spy.mock.calls.length
      expect(first).toBeGreaterThan(0)
      await workList(team)
      expect(spy.mock.calls.length).toBe(first)
      // The board moved: read again.
      await team.post({ channel, text: 'news' })
      await workList(team)
      expect(spy.mock.calls.length).toBeGreaterThan(first)
    } finally {
      spy.mockRestore()
    }
  })

  it('reads at most six threads at once', async () => {
    let now = 0
    let most = 0
    const slow = async (n: number) => {
      most = Math.max(most, ++now)
      await new Promise((done) => setTimeout(done, 5))
      now--
      return n
    }
    expect(await readThreads(Array.from({ length: 20 }, (_, n) => n), slow)).toEqual(Array.from({ length: 20 }, (_, n) => n))
    expect(most).toBe(6)
  })
})
