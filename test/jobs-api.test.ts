// The page's Start: POST /api/jobs/sheet issues the sheet and a one-time nonce bound to the card as shown, and
// POST /api/jobs/start makes the job from the card bound to that nonce. Both always ask for the key, on this machine
// too. Against a temp board (test/setup.ts's) with a served board and a host record, as `pnpm job start` finds a host.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { board, type Board } from '@openmuster/muster'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { POST as sheet } from '../app/api/jobs/sheet/route.ts'
import { POST as start } from '../app/api/jobs/start/route.ts'
import { hostRecord } from '../lib/engine.ts'
import { refused } from '../lib/guard.ts'
import { issueNonce, NONCES_MAX, readCardValue, sheetLines, startWork } from '../lib/job-start.ts'
import { boardOf, cardHash, jobsDir, loadJob } from '../lib/jobs.ts'
import { startServe, type Served } from '../lib/serve.ts'

const ROOT = join(import.meta.dirname, '..')
const MU = join(ROOT, 'node_modules', '.bin', 'mu')
const FIXTURE = join(import.meta.dirname, 'fixtures', 'cards', 'one-task.json')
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
let base: string
let team: Board
let served: Served | null = null
let here: string
let channel: string
let n = 0

beforeAll(async () => {
  // The board the routes open: setup.ts's MUSTER_DIR, read through a handle of the test's own.
  team = board({ dir: process.env.MUSTER_DIR! })
  here = await boardOf(team)
})

afterAll(() => team.close())

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'parade-jobs-api-'))
  repo = join(root, 'repo')
  mkdirSync(repo)
  const git = (...args: string[]) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trim()
  git('init', '-q', '-b', 'main')
  git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '--allow-empty', '-m', 'base')
  base = git('rev-parse', 'HEAD')
  vi.stubEnv('PARADE_KEY', KEY)
  // Each test its own channel, and no jobs or nonces left from the one before.
  channel = `work-${++n}`
  rmSync(join(process.env.PARADE_STATE!, 'jobs'), { recursive: true, force: true })
  rmSync(join(process.env.PARADE_STATE!, 'nonces'), { recursive: true, force: true })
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

const card = (change: (value: Record<string, unknown>) => void = () => undefined): Record<string, unknown> => {
  const value = JSON.parse(readFileSync(FIXTURE, 'utf8')) as Record<string, unknown>
  value.repo = repo
  value.channel = channel
  change(value)
  return value
}

const post = (path: string, body: unknown, headers: Record<string, string> = {}): Request =>
  new Request(`http://${HOST}${path}`, {
    method: 'POST',
    headers: { host: HOST, origin: `http://${HOST}`, 'content-type': 'application/json', cookie: `parade_key=${KEY}`, ...headers },
    body: JSON.stringify(body),
  })

type Sheet = { lines: string[]; full: boolean; nonce: string; hash: string }
const getSheet = async (value: Record<string, unknown>): Promise<Sheet> => {
  const response = await sheet(post('/api/jobs/sheet', { card: value }))
  const body = (await response.json()) as { ok: Sheet; error?: unknown }
  expect(body.error).toBeUndefined()
  expect(response.status).toBe(200)
  return body.ok
}

const jobFiles = (): string[] => readdirSync(jobsDir()).filter((name) => name.endsWith('.json'))
/** The work channels made under the test's channel: one per Start. */
const workChannels = async (): Promise<string[]> => (await team.channels()).channels.map((entry) => entry.path).filter((path) => path.startsWith(`${channel}/`)).sort()
/** The tasks in the test's channel and the work channels under it. */
const tasksHere = async (): Promise<number> => {
  let count = 0
  for (const path of [channel, ...(await workChannels())]) count += (await team.taskList({ channel: path })).tasks.length
  return count
}
const nothingMade = async (): Promise<void> => {
  expect(jobFiles()).toEqual([])
  expect(await tasksHere()).toBe(0)
  expect(await workChannels()).toEqual([])
}

describe('the key and the page', () => {
  it('starts nothing without PARADE_KEY, on this machine too', async () => {
    const { nonce } = await getSheet(card())
    vi.stubEnv('PARADE_KEY', undefined)
    const response = await start(post('/api/jobs/start', { nonce, card: card(), fullAccepted: false }))
    expect(response.status).toBe(401)
    expect((await sheet(post('/api/jobs/sheet', { card: card() }))).status).toBe(401)
    await nothingMade()
  })

  it('asks for the key on this machine even when the rest of the page does not', async () => {
    // With no live host and no PARADE_KEY_LOCAL a read on this machine takes no key, and a Start still does.
    const noHost = mkdtempSync(join(tmpdir(), 'parade-nohost-'))
    const local = new Request(`http://${HOST}/api/jobs/start`, { method: 'POST', headers: { host: HOST, origin: `http://${HOST}` } })
    expect(refused(local, { write: true }, { PARADE_KEY: KEY, PARADE_STATE: noHost })).toBeNull()
    expect(refused(local, { write: true, keyAlways: true }, { PARADE_KEY: KEY, PARADE_STATE: noHost })?.status).toBe(401)
    const { nonce } = await getSheet(card())
    const keyless = await start(post('/api/jobs/start', { nonce, card: card(), fullAccepted: false }, { cookie: '' }))
    expect(keyless.status).toBe(401)
    const wrong = await start(post('/api/jobs/start', { nonce, card: card(), fullAccepted: false }, { cookie: 'parade_key=nope' }))
    expect(wrong.status).toBe(401)
    await nothingMade()
  })

  it('takes a Start only from this page', async () => {
    const { nonce } = await getSheet(card())
    const response = await start(post('/api/jobs/start', { nonce, card: card(), fullAccepted: false }, { origin: 'http://evil.test' }))
    expect(response.status).toBe(403)
    expect((await sheet(post('/api/jobs/sheet', { card: card() }, { origin: 'http://evil.test' }))).status).toBe(403)
    await nothingMade()
  })
})

describe('a good start', () => {
  it('shows the CLI\'s sheet, then makes the labelled tasks and saves the job', async () => {
    const shown = await getSheet(card())
    expect(shown.full).toBe(false)
    expect(shown.lines).toEqual(sheetLines(readCardValue(card(), '/'), base))
    expect(shown.lines[0]).toBe('Start "Say hello" · Task · 1 task')

    const response = await start(post('/api/jobs/start', { nonce: shown.nonce, card: card(), fullAccepted: false }))
    const body = (await response.json()) as { ok: { id: string; tasks: number[]; channel: string } }
    expect(response.status).toBe(200)
    const { id, tasks } = body.ok
    expect(tasks).toHaveLength(1)
    // A channel of its own under the one the sheet was opened in, with muster's budget: the card's per task.
    expect(body.ok.channel).toBe(`${channel}/say-hello`)
    expect(await workChannels()).toEqual([`${channel}/say-hello`])
    expect((await team.budgets()).budgets.find((entry) => entry.channel === `${channel}/say-hello`)).toMatchObject({ usd: 2, spent: 0 })

    const saved = loadJob(id)
    expect(saved).toMatchObject({ board: here, channel: `${channel}/say-hello`, repo, base, access: 'sandboxed', hosts: [], budget: 2, timeout: '10m', questions: 'lead', closed: false })
    expect(saved!.tasks.map((task) => task.id)).toEqual(tasks)
    const { id: _id, ref, card: hash, approvedAt: _at, answers: _a, runs: _r, escalated: _e, closed: _c, ...approved } = saved!
    expect(hash).toBe(cardHash(approved))
    expect(ref).toBe('main')

    const task = await team.task(tasks[0]!)
    expect(task?.state).toBe('ready')
    const { message } = await team.readThread({ id: tasks[0]! })
    expect(message.labels['parade.job']).toBe(id)
    expect(message.text).toBe('Write hello.txt with the word hello in it.')
  }, 60_000)
})

describe('task text from outside parade (Run it here)', () => {
  const OUTSIDE = '  Task text from outside parade: it runs sandboxed, and its check is never trusted.'
  it('says so on the sheet, and the job is made with every task marked outside', async () => {
    const plain = await getSheet(card())
    expect(plain.lines).not.toContain(OUTSIDE)
    const outside = card((value) => (value.outside = true))
    const shown = await getSheet(outside)
    expect(shown.lines).toContain(OUTSIDE)
    expect(shown.lines).toEqual(sheetLines(readCardValue(outside, '/'), base))
    // The nonce is bound to the flag: the same card without it is another card.
    expect((await start(post('/api/jobs/start', { nonce: shown.nonce, card: card(), fullAccepted: false }))).status).toBe(409)
    const again = await getSheet(outside)
    const response = await start(post('/api/jobs/start', { nonce: again.nonce, card: outside, fullAccepted: false }))
    expect(response.status).toBe(200)
    const { id, tasks } = ((await response.json()) as { ok: { id: string; tasks: number[] } }).ok
    expect(loadJob(id)?.outside).toEqual(tasks)
  }, 60_000)

  it('refuses full access, before any nonce', async () => {
    const full = card((value) => {
      value.outside = true
      value.access = 'full'
    })
    const response = await sheet(post('/api/jobs/sheet', { card: full }))
    expect(response.status).toBe(400)
    expect(((await response.json()) as { error: { message: string } }).error.message).toMatch(/outside parade.*full access|full access.*outside parade/i)
    await nothingMade()
  })

  it('takes outside only as true', async () => {
    for (const outside of [false, 'true', 1, null]) {
      const response = await sheet(post('/api/jobs/sheet', { card: card((value) => (value.outside = outside)) }))
      expect(response.status).toBe(400)
    }
  })
})

describe('a Plan', () => {
  it('makes its tasks in muster\'s stages, records each task\'s stage, and lets only the first stage go', async () => {
    const value = card((value) => {
      value.title = 'Show who signed'
      value.tasks = [
        { text: 'Read the keys', worker: 'worker', check: null },
        { text: 'Show the marks\n\nOn each row.', worker: 'worker', check: null, waitsOn: [0] },
        { text: 'Write the docs', worker: 'worker', check: null, waitsOn: [0] },
      ]
    })
    const shown = await getSheet(value)
    expect(shown.lines[0]).toBe('Start "Show who signed" · Plan · 3 tasks in 2 stages')
    const response = await start(post('/api/jobs/start', { nonce: shown.nonce, card: value, fullAccepted: false }))
    expect(response.status).toBe(200)
    const { id, tasks } = ((await response.json()) as { ok: { id: string; tasks: number[] } }).ok

    const saved = loadJob(id)!
    expect(saved.tasks.map((task) => [task.id, task.stage])).toEqual([[tasks[0], 1], [tasks[1], 2], [tasks[2], 2]])
    const { id: _id, ref: _ref, card: hash, approvedAt: _at, answers: _a, runs: _r, escalated: _e, closed: _c, ...approved } = saved
    expect(hash).toBe(cardHash(approved))
    // The first stage is let go; the second waits on all of it.
    expect(await team.task(tasks[0]!)).toMatchObject({ state: 'ready', for: 'worker' })
    for (const later of [tasks[1]!, tasks[2]!]) {
      expect(await team.task(later)).toMatchObject({ state: 'waiting', needs: [tasks[0]], for: 'worker' })
    }
    // Each task's text as the sheet showed it, labelled with the job.
    const texts = await Promise.all(tasks.map(async (task) => (await team.readThread({ id: task })).message))
    expect(texts.map((message) => message.text)).toEqual(['Read the keys', 'Show the marks\n\nOn each row.', 'Write the docs'])
    expect(texts.every((message) => message.labels['parade.job'] === id)).toBe(true)
  }, 60_000)
})

describe('the work channel', () => {
  it('takes -2, -3 when the name is taken, and a budget of the card\'s budget times its tasks', async () => {
    const two = card((value) => (value.tasks = [...(value.tasks as unknown[]), { text: 'Then say goodbye.', worker: 'worker', check: null }]))
    const made: string[] = []
    for (const value of [card(), card(), two]) {
      const { nonce } = await getSheet(value)
      const response = await start(post('/api/jobs/start', { nonce, card: value, fullAccepted: false }))
      expect(response.status).toBe(200)
      made.push(((await response.json()) as { ok: { channel: string } }).ok.channel)
    }
    expect(made).toEqual([`${channel}/say-hello`, `${channel}/say-hello-2`, `${channel}/say-hello-3`])
    const budgets = (await team.budgets()).budgets
    expect(budgets.find((entry) => entry.channel === `${channel}/say-hello-3`)?.usd).toBe(4)
    expect(await tasksHere()).toBe(4)
  }, 120_000)

  it('is named from the first line of the task when the card has no title', async () => {
    const untitled = card((value) => delete value.title)
    const { nonce } = await getSheet(untitled)
    const response = await start(post('/api/jobs/start', { nonce, card: untitled, fullAccepted: false }))
    expect(((await response.json()) as { ok: { channel: string } }).ok.channel).toBe(`${channel}/write-hello-txt-with-the-word-hello-in`)
  }, 60_000)
})

describe('a Start that fails leaves no work channel behind', () => {
  it('refuses a work channel a connected agent could reach before it makes it', async () => {
    const { nonce } = await getSheet(card())
    const token = await team.backend.tokens.create({ profile: 'helper', can: { [`${channel}/say-hello`]: ['read', 'post', 'react'] }, ttl: 3600 })
    try {
      const response = await start(post('/api/jobs/start', { nonce, card: card(), fullAccepted: false }))
      expect(response.status).toBe(400)
      expect(((await response.json()) as { error: { message: string } }).error.message).toContain(`the channel ${channel}/say-hello has a connected agent`)
      await nothingMade()
    } finally {
      await team.backend.tokens.revoke({ id: token.record.id })
    }
  })

  it("refuses a check with no guard on the sheet, before any nonce or channel", async () => {
    const empty = mkdtempSync(join(tmpdir(), 'parade-no-guard-'))
    try {
      vi.stubEnv('PARADE_ROOT', empty)
      const checked = card((value) => ((value.tasks as { check: string | null }[])[0]!.check = 'test -f hello.txt'))
      const response = await sheet(post('/api/jobs/sheet', { card: checked }))
      expect(response.status).toBe(400)
      expect(((await response.json()) as { error: { message: string } }).error.message).toContain("parade's check guard isn't at")
      await nothingMade()
    } finally {
      rmSync(empty, { recursive: true, force: true })
    }
  })

  it('clears the budget of a channel made before a later step failed, and says the channel is left empty', async () => {
    const shown = readCardValue(card(), '/')
    // The board fails as the first task is made: after the channel and its budget.
    const failing = new Proxy(team, {
      get: (target, name, receiver) => (name === 'taskCreate' ? async () => { throw new Error('the board went away') } : Reflect.get(target, name, receiver)),
    })
    await expect(startWork(failing, shown, base)).rejects.toThrow(`#${channel}/say-hello was made and is left empty`)
    expect(await workChannels()).toEqual([`${channel}/say-hello`])
    expect((await team.budgets()).budgets.find((entry) => entry.channel === `${channel}/say-hello`)).toBeUndefined()
    expect(jobFiles()).toEqual([])
  })
})

describe('what a Start refuses', () => {
  it('a nonce used already: nothing is made twice', async () => {
    const { nonce } = await getSheet(card())
    expect((await start(post('/api/jobs/start', { nonce, card: card(), fullAccepted: false }))).status).toBe(200)
    const again = await start(post('/api/jobs/start', { nonce, card: card(), fullAccepted: false }))
    expect(again.status).toBe(409)
    expect(jobFiles()).toHaveLength(1)
    expect(await tasksHere()).toBe(1)
    expect(await workChannels()).toHaveLength(1)
  }, 60_000)

  it('two Starts at once with one nonce: one job', async () => {
    const { nonce } = await getSheet(card())
    const both = await Promise.all([0, 1].map(() => start(post('/api/jobs/start', { nonce, card: card(), fullAccepted: false }))))
    expect(both.map((response) => response.status).sort()).toEqual([200, 409])
    expect(jobFiles()).toHaveLength(1)
    expect(await tasksHere()).toBe(1)
    expect(await workChannels()).toHaveLength(1)
  }, 60_000)

  it('a card changed since the sheet, and the nonce is spent by the try', async () => {
    const { nonce } = await getSheet(card())
    const edited = card((value) => ((value.tasks as { text: string }[])[0]!.text = 'Write hello.txt, then push it somewhere.'))
    expect((await start(post('/api/jobs/start', { nonce, card: edited, fullAccepted: false }))).status).toBe(409)
    expect((await start(post('/api/jobs/start', { nonce, card: card(), fullAccepted: false }))).status).toBe(409)
    await nothingMade()
  })

  it('a base that moved since the sheet', async () => {
    const { nonce } = await getSheet(card())
    execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '--allow-empty', '-m', 'moved'])
    expect((await start(post('/api/jobs/start', { nonce, card: card(), fullAccepted: false }))).status).toBe(409)
    await nothingMade()
  })

  it('full access in a card whose sheet was sandboxed', async () => {
    const { nonce } = await getSheet(card())
    const widened = card((value) => {
      value.access = 'full'
      value.hosts = ['example.com']
      value.budget = 500
    })
    expect((await start(post('/api/jobs/start', { nonce, card: widened, fullAccepted: true }))).status).toBe(409)
    await nothingMade()
  })

  it('access, hosts, budget or anything else beside the card in the body', async () => {
    const { nonce } = await getSheet(card())
    for (const extra of [{ access: 'full' }, { hosts: ['example.com'] }, { budget: 500 }, { timeout: '9d' }]) {
      const response = await start(post('/api/jobs/start', { nonce, card: card(), fullAccepted: true, ...extra }))
      expect(response.status).toBe(400)
    }
    await nothingMade()
    // Refused before the nonce is taken: the sheet's own Start still works, as the sheet showed it.
    const response = await start(post('/api/jobs/start', { nonce, card: card(), fullAccepted: true }))
    expect(response.status).toBe(200)
    const { id } = ((await response.json()) as { ok: { id: string } }).ok
    expect(loadJob(id)).toMatchObject({ access: 'sandboxed', hosts: [], budget: 2, timeout: '10m' })
  }, 60_000)

  it('full access without its own box ticked', async () => {
    const full = card((value) => (value.access = 'full'))
    const shown = await getSheet(full)
    expect(shown.full).toBe(true)
    expect(shown.lines).toContain('  FULL ACCESS: no sandbox. The agents can do whatever you can on this Mac: your files, keys and network')
    for (const fullAccepted of [false, undefined, 'true', 1]) {
      const response = await start(post('/api/jobs/start', { nonce: shown.nonce, card: full, fullAccepted }))
      expect(response.status).toBe(400)
      expect(((await response.json()) as { error: { reason: string } }).error.reason).toBe('full')
    }
    await nothingMade()
    const response = await start(post('/api/jobs/start', { nonce: shown.nonce, card: full, fullAccepted: true }))
    expect(response.status).toBe(200)
    expect(loadJob(((await response.json()) as { ok: { id: string } }).ok.id)?.access).toBe('full')
  }, 60_000)

  it('retries a dropped host probe without starting work', async () => {
    const probe = vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new TypeError('connection reset'))
    try {
      await getSheet(card())
      expect(probe).toHaveBeenCalledTimes(2)
      await nothingMade()
    } finally { probe.mockRestore() }
  })

  it('points to Settings when the host is down', async () => {
    const { nonce } = await getSheet(card())
    await served?.stop()
    served = null
    const response = await start(post('/api/jobs/start', { nonce, card: card(), fullAccepted: false }))
    expect(response.status).toBe(503)
    expect(((await response.json()) as { error: { message: string } }).error.message).toContain('Open Settings')
    const shown = await sheet(post('/api/jobs/sheet', { card: card() }))
    expect(shown.status).toBe(503)
    await nothingMade()
  })

  it('a body over 1 MB, before it is read as JSON', async () => {
    const big = { card: card((value) => (value.title = 'x'.repeat(1_100_000))) }
    expect((await sheet(post('/api/jobs/sheet', big))).status).toBe(413)
    expect((await start(post('/api/jobs/start', { nonce: 'x', fullAccepted: false, ...big }))).status).toBe(413)
    // Not JSON at all, and big: refused for its size, not its shape.
    const junk = new Request(`http://${HOST}/api/jobs/sheet`, { method: 'POST', headers: { host: HOST, origin: `http://${HOST}`, 'content-type': 'application/json', cookie: `parade_key=${KEY}` }, body: '{'.repeat(1_100_000) })
    expect((await sheet(junk)).status).toBe(413)
    await nothingMade()
  })

  it('a sheet past the cap of live nonces', async () => {
    const shown = readCardValue(card(), '/')
    for (let i = 0; i < NONCES_MAX; i++) issueNonce(shown, base)
    const response = await sheet(post('/api/jobs/sheet', { card: card() }))
    expect(response.status).toBe(429)
    expect(readdirSync(join(process.env.PARADE_STATE!, 'nonces'))).toHaveLength(NONCES_MAX)
  })

  it('a card the CLI refuses, with the CLI\'s words, and no nonce', async () => {
    const response = await sheet(post('/api/jobs/sheet', { card: card((value) => (value.title = 'Say​hello')) }))
    expect(response.status).toBe(400)
    expect(((await response.json()) as { error: { message: string } }).error.message).toBe("the card's title has a control character or a line break: the Start sheet shows it as it is")
    const nonces = join(process.env.PARADE_STATE!, 'nonces')
    expect(existsSync(nonces) ? readdirSync(nonces) : []).toEqual([])
    // The page has no folder to read a relative repo from.
    const relative = await sheet(post('/api/jobs/sheet', { card: card((value) => (value.repo = 'repo')) }))
    expect(relative.status).toBe(400)
    // A relative repo with a control character in it gets the CLI's refusal, and is never echoed as it is.
    const hidden = await sheet(post('/api/jobs/sheet', { card: card((value) => (value.repo = 're\u202epo')) }))
    expect(((await hidden.json()) as { error: { message: string } }).error.message).toBe("the card's repo has a control character or a line break: the Start sheet shows it as it is")
  })
})
