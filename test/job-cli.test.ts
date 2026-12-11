import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { board, type Board } from '@openmuster/muster'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { config } from '../parade.config.ts'
import { boardOf, cardHash, jobsDir, loadJob, openJobs as openJobsOn, saveJob, type Job } from '../lib/jobs.ts'
import { startServe, type Served } from '../lib/serve.ts'
import { hostRecord } from '../lib/engine.ts'

const ROOT = join(import.meta.dirname, '..')
const MU = join(ROOT, 'node_modules', '.bin', 'mu')
const JOB = join(ROOT, 'scripts', 'job.ts')
const GUARD = join(ROOT, 'lib', 'check-guard.ts')
const CARD = join(import.meta.dirname, 'fixtures', 'cards', 'one-task.json')

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as { port: number }
      server.close(() => resolve(port))
    })
  })
}

let root: string
let env: Record<string, string>
let repo: string
let base: string
let served: Served | null
let team: Board
let card: string
let others: number[]
/** The test's board, as jobs name it: what the CLI, run on MUSTER_DIR, finds too. */
let here: string
/** The open jobs on the test's board. */
const openJobs = (from: Record<string, string>) => openJobsOn(here, from)

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'parade-job-cli-'))
  repo = join(root, 'repo')
  for (const dir of ['config', 'board', 'state', 'repo']) mkdirSync(join(root, dir))
  vi.stubEnv('MUSTER_CONFIG', join(root, 'config'))
  vi.stubEnv('MUSTER_DIR', undefined)
  vi.stubEnv('MUSTER_URL', undefined)
  vi.stubEnv('MUSTER_TOKEN', undefined)
  // Everything the CLI touches is in the temp folder: the board, muster's config and parade's state.
  // A mu outside the folders a worker may write, as Start asks (lib/start-refusals.ts): CI installs none globally.
  const bin = join(root, 'bin')
  mkdirSync(bin)
  writeFileSync(join(bin, 'mu'), `#!/bin/sh\nexec '${process.execPath}' '${join(ROOT, 'node_modules', '@openmuster', 'muster', 'dist', 'cli.js')}' "$@"\n`, { mode: 0o755 })
  env = { PATH: `${bin}:${process.env.PATH ?? ''}`, HOME: process.env.HOME ?? '', MUSTER_CONFIG: join(root, 'config'), MUSTER_DIR: join(root, 'board'), PARADE_STATE: join(root, 'state') }
  const git = (...args: string[]) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trim()
  git('init', '-q', '-b', 'main')
  git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '--allow-empty', '-m', 'base')
  base = git('rev-parse', 'HEAD')
  // The fixture card names its repo `repo`, beside the card.
  card = join(root, 'one-task.json')
  copyFileSync(CARD, card)
  team = board({ dir: join(root, 'board') })
  here = await boardOf(team)
  served = null
  others = []
})

afterEach(async () => {
  for (const pid of others) {
    try {
      process.kill(-pid, 'SIGKILL')
    } catch {}
  }
  await served?.stop()
  team.close()
  vi.unstubAllEnvs()
  rmSync(root, { recursive: true, force: true })
})

/** The host as `job start` looks for it: its record in the state folder, naming a live pid and a served board that answers. */
async function hostUp(board: string = here): Promise<void> {
  served = await startServe({ dir: join(root, 'board'), port: await freePort(), mu: MU })
  writeFileSync(hostRecord(env), JSON.stringify({ pid: process.pid, url: served.url, board }), { mode: 0o600 })
}

/** Runs `pnpm job` as `node scripts/job.ts`, stdin not a terminal. */
function job(args: string[], over: Record<string, string> = {}): { code: number; out: string; err: string } {
  const run = spawnSync(process.execPath, [JOB, ...args], { cwd: ROOT, env: { ...env, ...over } as NodeJS.ProcessEnv, encoding: 'utf8', input: '', timeout: 60_000 })
  return { code: run.status ?? -1, out: run.stdout, err: run.stderr }
}

const editCard = (change: (card: Record<string, unknown>) => void): void => {
  const value = JSON.parse(readFileSync(card, 'utf8')) as Record<string, unknown>
  change(value)
  writeFileSync(card, JSON.stringify(value))
}

describe('pnpm job start', () => {
  it('start creates labelled tasks with the guarded verify and saves the job', async () => {
    await hostUp()
    editCard((value) => ((value.tasks as { check: string | null }[])[0]!.check = 'test -f hello.txt'))
    const run = job(['start', card, '--yes'], { PARADE_JOB_TEST: '1' })
    expect(run.err).toBe('')
    expect(run.code).toBe(0)

    // The Start sheet, as spec section 3 has it, with the check's own line from section 12.2.
    expect(run.out).toContain('Start "Say hello" · Goal · 1 task')
    expect(run.out).toContain(`Runs as you on this Mac, each task in its own clone of repo at main (${base})`)
    expect(run.out).toContain('Sandboxed: no home folder, no ~/.ssh, no gh; network: board + registry.npmjs.org')
    expect(run.out).toContain("The sandbox doesn't stop: text leaving through the board; the repo's own .env")
    expect(run.out).toContain('Questions: lead first, then you · Budget $2 · Stops after 10m')
    // Not claimed: the CLI can't know where a card's words came from.
    expect(run.out).not.toContain('Task text from outside parade')
    expect(run.out).toContain("The check runs your repo's code, as the agent changed it, on this Mac outside the sandbox.")

    const [saved] = openJobs(env)
    expect(saved).toBeDefined()
    expect(run.out.trim().split('\n').at(-1)).toContain(saved!.id)
    // The base is the commit the ref named when the owner approved, never the ref.
    expect(saved).toMatchObject({ board: here, channel: 'work', repo, base, access: 'sandboxed', hosts: [], budget: 2, timeout: '10m', questions: 'lead', closed: false, answers: {}, runs: {}, escalated: [] })
    expect(saved!.tasks).toHaveLength(1)
    const [entry] = saved!.tasks
    expect(entry).toMatchObject({ worker: 'worker', check: 'test -f hello.txt' })
    // The ref is kept beside it for the next work's defaults, and is no part of what was approved.
    const { id, ref, card: hash, approvedAt, answers, runs, escalated, closed, ...approved } = saved!
    expect(ref).toBe('main')
    expect(hash).toBe(cardHash(approved))
    expect(Date.parse(approvedAt)).toBeGreaterThan(Date.now() - 60_000)
    void [id, answers, runs, escalated, closed]

    const task = await team.task(entry!.id)
    // Made held while the job was saved, then let go: it is ready, for the host to pick up at once.
    expect(task?.state).toBe('ready')
    expect(task?.owner.profile).toBeNull()
    expect(task?.check).toMatchObject({ attempts: 3 })
    const command = (task?.check as { command: string }).command
    // The guard first, by its absolute path, against the owner's repo at the base SHA; then an install with an absolute pnpm; then the check.
    expect(command.startsWith(`'${process.execPath}' '${GUARD}' '${repo}' '${base}' && '/`)).toBe(true)
    expect(command.endsWith(" install --frozen-lockfile && '/bin/sh' -c 'test -f hello.txt'")).toBe(true)
    // The job keeps that exact command: a run trusts the board's check only while it is still this (I3).
    expect(entry!.verify).toBe(command)
    const { message } = await team.readThread({ id: entry!.id })
    expect(message.labels['parade.job']).toBe(saved!.id)
    expect(message.text).toBe('Write hello.txt with the word hello in it.')
  }, 60_000)

  it('start refuses without a TTY', async () => {
    await hostUp()
    const run = job(['start', card])
    expect(run.code).not.toBe(0)
    expect(run.err).toContain('a terminal')
    expect(openJobs(env)).toEqual([])
    // --yes is for tests only.
    const yes = job(['start', card, '--yes'])
    expect(yes.code).not.toBe(0)
    expect(yes.err).toContain('PARADE_JOB_TEST=1')
    expect(openJobs(env)).toEqual([])
    expect((await team.taskList({ channel: 'work' })).tasks).toEqual([])
  }, 60_000)

  it('start refuses when serve is down', async () => {
    const run = job(['start', card, '--yes'], { PARADE_JOB_TEST: '1' })
    expect(run.code).not.toBe(0)
    expect(run.err).toContain("Starting agents needs parade's host running (pnpm dev)")
    // A record left by a host that is gone counts as down too.
    writeFileSync(hostRecord(env), JSON.stringify({ pid: spawnSync('true').pid, url: 'http://127.0.0.1:9/api/board' }))
    expect(job(['start', card, '--yes'], { PARADE_JOB_TEST: '1' }).err).toContain("Starting agents needs parade's host running (pnpm dev)")
    expect(openJobs(env)).toEqual([])
  }, 60_000)

  it('start refuses a card whose worker parade does not run as, or that is malformed', async () => {
    await hostUp()
    editCard((value) => ((value.tasks as { worker: string }[])[0]!.worker = 'claude'))
    const claude = job(['start', card, '--yes'], { PARADE_JOB_TEST: '1' })
    expect(claude.code).not.toBe(0)
    expect(claude.err).toContain('claude')
    editCard((value) => {
      ;(value.tasks as { worker: string }[])[0]!.worker = 'worker'
      value.access = 'root'
    })
    expect(job(['start', card, '--yes'], { PARADE_JOB_TEST: '1' }).err).toContain('access')
    editCard((value) => {
      value.access = 'sandboxed'
      value.base = 'no-such-branch'
    })
    expect(job(['start', card, '--yes'], { PARADE_JOB_TEST: '1' }).err).toContain('no-such-branch')
    expect(openJobs(env)).toEqual([])
    expect((await team.taskList({ channel: 'work' })).tasks).toEqual([])
  }, 60_000)

  it('refuses a card that names a work thread: a proposal starts from the page, once, with its budget', async () => {
    await hostUp()
    editCard((value) => {
      value.thread = 7
    })
    const run = job(['start', card, '--yes'], { PARADE_JOB_TEST: '1' })
    expect(run.code).not.toBe(0)
    expect(run.err).toContain('start a proposal from the page')
    expect(openJobs(env)).toEqual([])
    expect((await team.taskList({ channel: 'work' })).tasks).toEqual([])
  }, 60_000)
})

describe('what Start refuses, and fills in', () => {
  const nothingMade = async () => {
    expect(openJobs(env)).toEqual([])
    expect((await team.taskList({ channel: 'work' })).tasks).toEqual([])
  }

  it('takes parade\'s budget and timeout for a card that gives none (I7)', async () => {
    await hostUp()
    editCard((value) => {
      delete value.budget
      delete value.timeout
    })
    const run = job(['start', card, '--yes'], { PARADE_JOB_TEST: '1' })
    expect(run.err).toBe('')
    expect(run.out).toContain(`Budget $${config.work.budget} · Stops after ${config.work.timeout}`)
    expect(openJobs(env)[0]).toMatchObject({ budget: config.work.budget, timeout: config.work.timeout })
  }, 60_000)

  it('refuses a job when the host runs work on another board (C2)', async () => {
    await hostUp(join(root, 'elsewhere', 'main.db'))
    const run = job(['start', card, '--yes'], { PARADE_JOB_TEST: '1' })
    expect(run.code).toBe(1)
    expect(run.err).toContain('another board')
    expect(run.out).toBe('')
    await nothingMade()
  }, 60_000)

  it('refuses a repo with secrets in its tree at the base, and takes an .env.example (I8)', async () => {
    await hostUp()
    const git = (...args: string[]) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trim()
    const commit = (name: string, text: string) => {
      mkdirSync(join(repo, name, '..'), { recursive: true })
      writeFileSync(join(repo, name), text)
      git('add', '-f', '--', name)
      git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', name)
    }
    commit('.env.example', 'TOKEN=\n')
    commit('.npmrc', 'save-exact=true\n')
    const fine = job(['start', card, '--yes'], { PARADE_JOB_TEST: '1' })
    expect(fine.err).toBe('')
    expect(fine.code).toBe(0)
    for (const [name, text] of [['config/.npmrc', '//registry.npmjs.org/:_authToken=abc\n'], ['deploy/.ENV.production', 'X=1\n']] as const) {
      commit(name, text)
      const run = job(['start', card, '--yes'], { PARADE_JOB_TEST: '1' })
      expect(run.code).toBe(1)
      expect(run.err).toContain(JSON.stringify(name))
      expect(run.err).toContain('Secrets in the repository')
      expect(run.out).toBe('')
      // Back to the clean base for the next one.
      git('reset', '-q', '--hard', 'HEAD~1')
    }
    // Only the first, clean start made a job.
    expect(openJobs(env)).toHaveLength(1)
  }, 60_000)

  it('refuses a channel that is synced, or that a connected agent can reach (I8)', async () => {
    await hostUp()
    const synced = job(['start', card, '--yes'], { PARADE_JOB_TEST: '1', PARADE_LINEAR_TEAMS: 'ENG=work' })
    expect(synced.code).toBe(1)
    expect(synced.err).toContain('synced')
    await nothingMade()
    // An agent connected to the channel: a live token held to its profile and scoped to the channel, as `mu connect`
    // makes one. The token itself is never printed here.
    await team.backend.tokens.create({ profile: 'helper', can: { work: ['read', 'post', 'react'] }, ttl: 3600 })
    const connected = job(['start', card, '--yes'], { PARADE_JOB_TEST: '1' })
    expect(connected.code).toBe(1)
    expect(connected.err).toContain('connected agent')
    expect(connected.err).toContain('helper')
    expect(connected.err).not.toMatch(/mu1\./)
    await nothingMade()
  }, 60_000)
})

describe('the Start sheet shows the card as it is (fix round 2)', () => {
  const hide = '\x1b[1A\x1b[2K'
  it.each([
    ['title', (value: Record<string, unknown>) => (value.title = `Say hello${hide}`)],
    ['title', (value: Record<string, unknown>) => (value.title = 'Say hello\r  Sandboxed: nothing to see')],
    ['title', (value: Record<string, unknown>) => (value.title = 'Say hello\n  Questions: you')],
    ['channel', (value: Record<string, unknown>) => (value.channel = `work${hide}`)],
    ['channel', (value: Record<string, unknown>) => (value.channel = 'work\nx')],
    ['repo', (value: Record<string, unknown>) => (value.repo = `repo\r${hide}`)],
    ['base', (value: Record<string, unknown>) => (value.base = 'main\u2028x')],
    ['task 1', (value: Record<string, unknown>) => ((value.tasks as { text: string }[])[0]!.text = `Write hello.txt${hide}${hide}`)],
    ['task 1', (value: Record<string, unknown>) => ((value.tasks as { text: string }[])[0]!.text = 'Write hello.txt\r  FULL ACCESS: none')],
    ['task 1', (value: Record<string, unknown>) => ((value.tasks as { text: string }[])[0]!.text = 'Write hello.txt\u009b2K')],
    ['task 1', (value: Record<string, unknown>) => ((value.tasks as { check: string }[])[0]!.check = 'true\n  Sandboxed')],
    // Bidi and format characters (fix round 3): what runs isn't what a bidi terminal shows.
    ['task 1', (value: Record<string, unknown>) => ((value.tasks as { check: string }[])[0]!.check = 'true \u202e# ksat eht')],
    ['title', (value: Record<string, unknown>) => (value.title = 'Say\u200bhello')],
    ['task 1', (value: Record<string, unknown>) => ((value.tasks as { text: string }[])[0]!.text = 'Write \u2066hello.txt\u2069')],
    ['repo', (value: Record<string, unknown>) => (value.repo = '\ufeffrepo')],
  ])('refuses control characters in the %s', async (field, change) => {
    await hostUp()
    editCard(change)
    const run = job(['start', card, '--yes'], { PARADE_JOB_TEST: '1' })
    expect(run.code).not.toBe(0)
    expect(run.err).toContain(field)
    expect(run.err).toContain('control character')
    expect(run.out).toBe('')
    expect(openJobs(env)).toEqual([])
    expect((await team.taskList({ channel: 'work' })).tasks).toEqual([])
  }, 60_000)

  it('prints a task\'s lines indented under its number, so none passes for a line of the sheet', async () => {
    await hostUp()
    editCard((value) => ((value.tasks as { text: string }[])[0]!.text = 'Write hello.txt\nFULL ACCESS: no sandbox.'))
    const run = job(['start', card, '--yes'], { PARADE_JOB_TEST: '1' })
    expect(run.code).toBe(0)
    expect(run.out).toContain('  1. Write hello.txt\n     FULL ACCESS: no sandbox.\n     · as worker · check: none')
  }, 60_000)
})

const stored = (over: Partial<Job> = {}): Job => {
  const made: Job = {
    id: 'job-t1-abcd', board: here, channel: 'work', repo, base, access: 'sandboxed', hosts: [], budget: 2, timeout: '10m', questions: 'lead',
    tasks: [], card: 'x', approvedAt: '2026-12-11T10:00:00.000Z', answers: {}, runs: {}, escalated: [], closed: false, ...over,
  }
  saveJob(made, env)
  return made
}

describe('pnpm job status, stop and retry', () => {
  it('status lists runs', async () => {
    const one = (await team.taskCreate({ channel: 'work', text: 'one' })).task.id
    const two = (await team.taskCreate({ channel: 'work', text: 'two' })).task.id
    await team.taskComplete({ id: one, result: 'done' }).catch(() => undefined)
    stored({
      tasks: [{ id: one, worker: 'worker', check: null }, { id: two, worker: 'worker', check: null }],
      answers: { [one]: 1 },
      runs: { [one]: { pid: 4242, run: 2, state: 'exited', exit: 0 }, [two]: { pid: null, run: 3, state: 'exited', exit: 1, stalled: true } },
    })
    const all = job(['status'])
    expect(all.code).toBe(0)
    expect(all.out).toContain('job-t1-abcd')
    const run = job(['status', 'job-t1-abcd'])
    expect(run.code).toBe(0)
    const lines = run.out.split('\n')
    const first = lines.find((line) => line.includes(`#${one}`))!
    expect(first).toMatch(/run 2/)
    expect(first).toMatch(/pid 4242/)
    expect(first).toMatch(/lead answers 1\/3/)
    const second = lines.find((line) => line.includes(`#${two}`))!
    expect(second).toMatch(/run 3/)
    expect(second).toMatch(/stalled/)
    expect(run.out).toContain('lead answers 1/20')
  }, 60_000)

  it('retry clears a stalled run, and nothing else', async () => {
    stored({ tasks: [{ id: 5, worker: 'worker', check: null }], runs: { 5: { pid: null, run: 3, state: 'exited', exit: 1, stalled: true } } })
    const run = job(['retry', 'job-t1-abcd', '5'])
    expect(run.code).toBe(0)
    expect(loadJob('job-t1-abcd', env)?.runs[5]).toEqual({ pid: null, run: 3, state: 'exited', exit: 1 })
    expect(job(['retry', 'job-t1-abcd', '6']).code).not.toBe(0)
  }, 60_000)

  it('stop closes the job, ends its live runs, and deletes no logs', async () => {
    // A stand-in for a live `mu run 5`: what the supervisor checks a pid against is its command line.
    const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', 'run', '5'], { detached: true, stdio: 'ignore' })
    others.push(child.pid!)
    const ended = new Promise<string | null>((resolve) => child.once('exit', (_code, signal) => resolve(signal)))
    stored({ tasks: [{ id: 5, worker: 'worker', check: null }], runs: { 5: { pid: child.pid!, run: 1, state: 'running' } } })
    const logs = join(jobsDir(env), 'logs')
    mkdirSync(logs, { recursive: true })
    const old = join(logs, 'job-t1-abcd-5-1.log')
    writeFileSync(old, 'old\n')
    const longAgo = new Date(Date.now() - 30 * 86_400_000)
    utimesSync(old, longAgo, longAgo)

    const run = job(['stop', 'job-t1-abcd'])
    expect(run.code).toBe(0)
    expect(loadJob('job-t1-abcd', env)?.closed).toBe(true)
    expect(await ended).toBe('SIGTERM')
    expect(existsSync(old)).toBe(true)
  }, 60_000)
})
