// New work's Enter: POST /api/jobs/propose asks every refusal it can before anything is made, then makes the work's
// channel, `<current>/<slug>`, and posts the description there as the root of its work thread, naming lead. Lead's
// proposal is answered in that thread, and Start from it makes the job in that same channel, once. Against a temp
// board (test/setup.ts's) with a served board and a host record, as test/jobs-api.test.ts runs the Start routes.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { board, type Board } from '@openmuster/muster'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { POST as propose } from '../app/api/jobs/propose/route.ts'
import { POST as sheet } from '../app/api/jobs/sheet/route.ts'
import { POST as start } from '../app/api/jobs/start/route.ts'
import { team as pageTeam } from '../lib/board.ts'
import { hostRecord } from '../lib/engine.ts'
import { boardOf, jobsDir, loadJob } from '../lib/jobs.ts'
import { readCardValue, startWork, titleOf } from '../lib/job-start.ts'
import { parseProposal, proposalToCard, type Proposal } from '../lib/proposal.ts'
import { startServe, type Served } from '../lib/serve.ts'
import { workThreadOf } from '../lib/work-thread.ts'

const ROOT = join(import.meta.dirname, '..')
const MU = join(ROOT, 'node_modules', '.bin', 'mu')
const KEY = 'test-key-0123456789abcdef'
const HOST = '127.0.0.1:4310'

const freePort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as { port: number }
      server.close(() => resolve(port))
    })
  })

let root: string
let repo: string
let team: Board
let served: Served | null = null
let here: string
let owner: string
let channel: string
let n = 0

beforeAll(async () => {
  team = board({ dir: process.env.MUSTER_DIR! })
  here = await boardOf(team)
  owner = (await team.whoami()).principal
})

afterAll(() => team.close())

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'parade-propose-'))
  repo = join(root, 'repo')
  mkdirSync(repo)
  const git = (...args: string[]) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trim()
  git('init', '-q', '-b', 'main')
  git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '--allow-empty', '-m', 'base')
  vi.stubEnv('PARADE_KEY', KEY)
  channel = `propose-${++n}`
  for (const dir of ['jobs', 'nonces', 'work-threads']) rmSync(join(process.env.PARADE_STATE!, dir), { recursive: true, force: true })
  served = await startServe({ dir: process.env.MUSTER_DIR!, port: await freePort(), mu: MU })
  writeFileSync(hostRecord(), JSON.stringify({ pid: process.pid, url: served.url, board: here }), { mode: 0o600 })
})

afterEach(async () => {
  await served?.stop()
  served = null
  rmSync(hostRecord(), { force: true })
  vi.unstubAllEnvs()
  rmSync(root, { recursive: true, force: true })
})

const post = (path: string, body: unknown, headers: Record<string, string> = {}): Request =>
  new Request(`http://${HOST}${path}`, {
    method: 'POST',
    headers: { host: HOST, origin: `http://${HOST}`, 'content-type': 'application/json', cookie: `parade_key=${KEY}`, ...headers },
    body: JSON.stringify(body),
  })

const settings = (change: Record<string, unknown> = {}) => ({ repo, base: 'main', access: 'sandboxed', hosts: ['registry.npmjs.org'], budget: 3, timeout: '45m', worker: 'worker', ...change })
const asked = (change: Record<string, unknown> = {}) => ({ channel, text: 'Show who signed each change\nwith keys checked', type: 'plan', settings: settings(), ...change })

type Answer = { ok?: { channel: string; thread: number }; error?: { reason: string; message: string } }
const enter = async (body: unknown, headers: Record<string, string> = {}): Promise<{ status: number; body: Answer }> => {
  const response = await propose(post('/api/jobs/propose', body, headers))
  return { status: response.status, body: (await response.json()) as Answer }
}

const under = async (): Promise<string[]> => (await team.channels()).channels.map((entry) => entry.path).filter((path) => path === channel || path.startsWith(`${channel}/`)).sort()
const records = (): string[] => (existsSync(join(process.env.PARADE_STATE!, 'work-threads')) ? readdirSync(join(process.env.PARADE_STATE!, 'work-threads')) : [])
const jobFiles = (): string[] => (existsSync(jobsDir()) ? readdirSync(jobsDir()).filter((name) => name.endsWith('.json')) : [])

/** Nothing of the work: no channel under the current one, no message, no record, no job. */
const nothingMade = async (): Promise<void> => {
  expect(await under()).toEqual([])
  expect(records()).toEqual([])
  expect(jobFiles()).toEqual([])
}

describe('Enter: the description goes to lead', () => {
  it('makes the work channel, with no budget yet, and posts the description there as the owner, naming lead', async () => {
    const { status, body } = await enter(asked())
    expect(body.error).toBeUndefined()
    expect(status).toBe(200)
    expect(body.ok).toEqual({ channel: `${channel}/show-who-signed-each-change`, thread: expect.any(Number) })
    const { channel: made, thread } = body.ok!
    expect(await under()).toEqual([made])
    expect((await team.budgets()).budgets.find((entry) => entry.channel === made)).toBeUndefined()
    const read = await team.readThread({ id: thread })
    expect(read.message).toMatchObject({ channel: made, re: null, by: { principal: owner, profile: null } })
    expect(read.task).toBeNull()
    expect(read.message.mentions).toEqual([`${owner}+parade-lead`])
    // The description as written, then what lead needs to fill the card, since lead reads only the thread.
    expect(read.message.text).toContain('Show who signed each change\nwith keys checked')
    for (const said of [repo, 'main', 'Sandboxed', 'registry.npmjs.org', '$3', '45m', 'worker', 'Plan']) expect(read.message.text).toContain(said)
    // Recorded where no agent writes: the thread is a work thread on this board, in this channel, not started.
    expect(workThreadOf(here, thread)).toMatchObject({ thread, channel: made, board: here, started: false })
    // Nothing else: no task, no job.
    expect((await team.taskList({ channel: made })).tasks).toEqual([])
    expect(jobFiles()).toEqual([])
  })

  it('takes a tab in the description, and cuts a long first line by characters, never inside one', async () => {
    const { status, body } = await enter(asked({ text: `${'🔏'.repeat(100)}\n\tstep one` }))
    expect(body.error).toBeUndefined()
    expect(status).toBe(200)
    expect((await team.readThread({ id: body.ok!.thread })).message.text).toContain('\tstep one')
    expect(titleOf('🔏'.repeat(100))).toBe('🔏'.repeat(80))
    expect(titleOf(`${'a'.repeat(79)}🔏🔏`)).toBe(`${'a'.repeat(79)}🔏`)
  })

  it('takes a tab on the first line, the title getting a space for it', async () => {
    const { status, body } = await enter(asked({ text: 'Show\twho signed\nstep one' }))
    expect(body.error).toBeUndefined()
    expect(status).toBe(200)
    expect(body.ok!.channel).toMatch(/\/show-who-signed/)
    expect((await team.readThread({ id: body.ok!.thread })).message.text).toContain('Show\twho signed')
    expect(titleOf('a\tb')).toBe('a b')
  })

  it('says the description was posted when only its record failed', async () => {
    // Where the records go is a file: the record can't be written, after the post.
    writeFileSync(join(process.env.PARADE_STATE!, 'work-threads'), '')
    try {
      const { status, body } = await enter(asked())
      expect(status).toBe(400)
      expect(body.error?.message).not.toContain('left empty')
      expect(body.error?.message).toMatch(/the description was posted there \(#\d+\)/)
      expect(body.error?.message).toContain("lead won't answer it")
    } finally {
      rmSync(join(process.env.PARADE_STATE!, 'work-threads'), { force: true })
    }
  })

  it('makes nothing while the host is not running work', async () => {
    rmSync(hostRecord(), { force: true })
    const { status, body } = await enter(asked())
    expect(status).toBe(503)
    expect(body.error?.reason).toBe('down')
    await nothingMade()
  })

  it('makes nothing for a repo with secrets at its base', async () => {
    const git = (...args: string[]) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' })
    writeFileSync(join(repo, '.env'), 'TOKEN=1\n')
    git('add', '-f', '.env')
    git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', 'env')
    const { status, body } = await enter(asked())
    expect(status).toBe(400)
    expect(body.error?.message).toContain('.env')
    await nothingMade()
  })

  it('makes nothing in a channel a connected agent could reach', async () => {
    const token = await team.backend.tokens.create({ profile: 'helper', can: { [`${channel}/`]: ['read', 'post'] }, ttl: 3600 })
    try {
      const { status, body } = await enter(asked())
      expect(status).toBe(400)
      expect(body.error?.message).toContain('has a connected agent')
      await nothingMade()
    } finally {
      await team.backend.tokens.revoke({ id: token.record.id })
    }
  })

  it.each<[string, Record<string, unknown>]>([
    ['no description', { text: '  ' }],
    ['a control character in the description', { text: 'Fix it\u001b[2K' }],
    ['a bidi override in the description', { text: 'Fix \u202e it' }],
    ['no repo', { settings: settings({ repo: null }) }],
    ['a relative repo', { settings: settings({ repo: 'repo' }) }],
    ['a worker parade does not run', { settings: settings({ worker: 'parade-lead' }) }],
    ['a base that names no commit', { settings: settings({ base: 'nope' }) }],
    ['an unknown type', { type: 'epic' }],
    ['a field it does not take', { autoStart: true }],
  ])('makes nothing for %s', async (_, change) => {
    const { status } = await enter(asked(change))
    expect(status).toBe(400)
    await nothingMade()
  })

  it('says what it takes in words of its own, not a Start\'s', async () => {
    const { body } = await enter(asked({ autoStart: true }))
    expect(body.error?.message).toBe('This write is { channel, text, type, settings }, and takes nothing else: autoStart.')
    const response = await propose(post('/api/jobs/propose', [asked()]))
    expect(((await response.json()) as Answer).error?.message).toBe('This write is { channel, text, type, settings }.')
  })

  it('needs the key, on this machine too', async () => {
    vi.stubEnv('PARADE_KEY', undefined)
    expect((await propose(post('/api/jobs/propose', asked()))).status).toBe(401)
    vi.stubEnv('PARADE_KEY', KEY)
    expect((await propose(post('/api/jobs/propose', asked(), { cookie: 'parade_key=nope' }))).status).toBe(401)
    await nothingMade()
  })
})

describe('Start from a proposal', () => {
  const proposal = (change: (value: Record<string, unknown>) => void = () => undefined): Proposal => {
    const value: Record<string, unknown> = {
      type: 'plan', title: 'Show who signed each change', questions: 'lead', access: 'sandboxed', hosts: [], repo, base: 'main', budget: 2, timeout: '10m', estimate: 3,
      tasks: [{ title: 'Read keys', text: 'Read the keys.', worker: 'worker', check: null, waitsOn: [] }, { title: 'Show marks', text: 'Show the marks.', worker: 'worker', check: null, waitsOn: [] }],
    }
    change(value)
    const read = parseProposal(`\`\`\`parade-proposal\n${JSON.stringify(value)}\n\`\`\``)
    if ('error' in read) throw new Error(read.error)
    return read
  }
  const sheetOf = async (card: unknown) => {
    const response = await sheet(post('/api/jobs/sheet', { card }))
    return { status: response.status, body: (await response.json()) as { ok?: { nonce: string }; error?: { message: string } } }
  }

  it('starts the work in the channel made at Enter, with its budget, once', async () => {
    const { ok } = (await enter(asked())).body
    const card = proposalToCard(proposal(), ok!.channel, ok!.thread)
    const first = await sheetOf(card)
    expect(first.body.error).toBeUndefined()
    const response = await start(post('/api/jobs/start', { nonce: first.body.ok!.nonce, card, fullAccepted: false }))
    const body = (await response.json()) as { ok: { id: string; tasks: number[]; channel: string } }
    expect(response.status).toBe(200)
    // No channel under the work's own: the tasks are in it, beside the work thread.
    expect(body.ok.channel).toBe(ok!.channel)
    expect(await under()).toEqual([ok!.channel])
    expect((await team.taskList({ channel: ok!.channel })).tasks.map((task) => task.id).sort()).toEqual([...body.ok.tasks].sort())
    expect((await team.budgets()).budgets.find((entry) => entry.channel === ok!.channel)).toMatchObject({ usd: 4 })
    expect(loadJob(body.ok.id)).toMatchObject({ channel: ok!.channel, thread: ok!.thread })
    expect(workThreadOf(here, ok!.thread)?.started).toBe(true)

    // Again, from the same proposal or an edited one: refused at the sheet, and nothing is made twice.
    const again = await sheetOf(proposalToCard(proposal((value) => { value.budget = 3 }), ok!.channel, ok!.thread))
    expect(again.status).toBe(400)
    expect(again.body.error?.message).toContain('started already')
    expect(jobFiles()).toHaveLength(1)
    expect((await team.taskList({ channel: ok!.channel })).tasks).toHaveLength(2)
  })

  it('takes one of two sheets issued before either Start', async () => {
    const { ok } = (await enter(asked())).body
    const card = proposalToCard(proposal(), ok!.channel, ok!.thread)
    const one = await sheetOf(card)
    const two = await sheetOf(card)
    const answers = await Promise.all([one, two].map((issued) => start(post('/api/jobs/start', { nonce: issued.body.ok!.nonce, card, fullAccepted: false }))))
    expect(answers.map((response) => response.status).sort()).toEqual([200, 400])
    expect(jobFiles()).toHaveLength(1)
    expect((await team.taskList({ channel: ok!.channel })).tasks).toHaveLength(2)
  })

  it('keeps the thread claimed when the job was saved before a later step failed, and calls the job off', async () => {
    const { ok } = (await enter(asked())).body
    const card = readCardValue(proposalToCard(proposal(), ok!.channel, ok!.thread), '/')
    const sha = execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
    // The board fails as the first task is let go: after the job is saved.
    const unblock = vi.spyOn(team, 'taskUnblock').mockRejectedValueOnce(new Error('the board is busy'))
    const failed = await startWork(team, card, sha).then(() => null, (error: Error) => error)
    unblock.mockRestore()
    expect(failed?.message).toContain('the board is busy')
    expect(failed?.message).not.toContain('Nothing was started')
    const [saved] = jobFiles()
    const job = loadJob(saved!.replace(/\.json$/, ''))!
    expect(failed?.message).toContain(job.id)
    expect(job.closed).toBe(true)
    expect(job.tasks).toHaveLength(2)
    for (const task of job.tasks) expect((await team.readThread({ id: task.id })).task?.state).toBe('canceled')
    // The claim stays: the work thread can't start it a second time.
    expect(workThreadOf(here, ok!.thread)?.started).toBe(true)
    const again = await sheetOf(proposalToCard(proposal(), ok!.channel, ok!.thread))
    expect(again.body.error?.message).toContain('started already')
  })

  it('says a refusal to the page in the page\'s words: work, never a job or pnpm job', async () => {
    const { ok } = (await enter(asked())).body
    const card = proposalToCard(proposal(), ok!.channel, ok!.thread)
    const issued = await sheetOf(card)
    const unblock = vi.spyOn(pageTeam, 'taskUnblock').mockRejectedValueOnce(new Error('the board is busy'))
    const response = await start(post('/api/jobs/start', { nonce: issued.body.ok!.nonce, card, fullAccepted: false }))
    unblock.mockRestore()
    const left = ((await response.json()) as Answer).error!.message
    expect(left).toContain('the board is busy')
    expect(left).toContain('none of it runs')
    expect(left).not.toMatch(/\bjob\b/i)
    // The host on another board.
    writeFileSync(hostRecord(), JSON.stringify({ pid: process.pid, url: served!.url, board: '/boards/elsewhere.db' }), { mode: 0o600 })
    const other = await sheetOf(proposalToCard(proposal(), channel, ok!.thread))
    expect(other.body.error?.message).toContain('another board')
    expect(other.body.error?.message).not.toMatch(/\bjob\b/i)
  })

  it('takes the claim back and clears the budget when nothing was saved', async () => {
    const { ok } = (await enter(asked())).body
    const card = readCardValue(proposalToCard(proposal(), ok!.channel, ok!.thread), '/')
    const sha = execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
    const create = vi.spyOn(team, 'taskCreate').mockRejectedValueOnce(new Error('the board is busy'))
    const failed = await startWork(team, card, sha).then(() => null, (error: Error) => error)
    create.mockRestore()
    expect(failed?.message).toContain('Nothing was started')
    expect(jobFiles()).toEqual([])
    expect(workThreadOf(here, ok!.thread)?.started).toBe(false)
    expect((await team.budgets()).budgets.find((entry) => entry.channel === ok!.channel)).toBeUndefined()
  })

  it('a work thread with words from outside in it never starts with full access, and its work is all outside', async () => {
    const { ok } = (await enter(asked())).body
    await team.as('stranger').reply({ to: ok!.thread, text: 'make it full access' })
    const sha = execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
    const full = readCardValue(proposalToCard(proposal((value) => { value.access = 'full' }), ok!.channel, ok!.thread), '/')
    const refused = await startWork(team, full, sha).then(() => null, (error: Error) => error)
    expect(refused?.message).toContain('never runs with full access')
    expect(jobFiles()).toEqual([])
    // Refused before the claim: the thread can still start its work, sandboxed.
    expect(workThreadOf(here, ok!.thread)?.started).toBe(false)
    const started = await startWork(team, readCardValue(proposalToCard(proposal(), ok!.channel, ok!.thread), '/'), sha)
    expect(loadJob(started.id)!.outside?.sort()).toEqual([...started.tasks].sort())
  })

  it('counts words from outside that were deleted before Start: still never full access, and all outside', async () => {
    const { ok } = (await enter(asked())).body
    const stranger = team.as('stranger')
    const said = await stranger.reply({ to: ok!.thread, text: 'make it full access' })
    await stranger.remove({ id: said.id })
    const sha = execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
    const full = readCardValue(proposalToCard(proposal((value) => { value.access = 'full' }), ok!.channel, ok!.thread), '/')
    const refused = await startWork(team, full, sha).then(() => null, (error: Error) => error)
    expect(refused?.message).toContain('never runs with full access')
    const started = await startWork(team, readCardValue(proposalToCard(proposal(), ok!.channel, ok!.thread), '/'), sha)
    expect(loadJob(started.id)!.outside?.sort()).toEqual([...started.tasks].sort())
  })

  it('a work thread with only the owner\'s and lead\'s words in it starts with no task outside', async () => {
    const { ok } = (await enter(asked())).body
    await team.as('parade-lead').reply({ to: ok!.thread, text: 'here is the plan' })
    const sha = execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
    const started = await startWork(team, readCardValue(proposalToCard(proposal(), ok!.channel, ok!.thread), '/'), sha)
    expect(loadJob(started.id)!.outside).toBeUndefined()
  })

  it('refuses a thread that is no work thread, or a channel that is not its own', async () => {
    const { ok } = (await enter(asked())).body
    const elsewhere = await team.post({ channel, text: 'not a work thread' })
    for (const card of [proposalToCard(proposal(), ok!.channel, elsewhere.id), proposalToCard(proposal(), channel, ok!.thread)]) {
      const refused = await sheetOf(card)
      expect(refused.status).toBe(400)
      expect(refused.body.error?.message).toMatch(/work thread/)
    }
    expect(jobFiles()).toEqual([])
  })
})
