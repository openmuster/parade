// The start path as a library (lib/job-start.ts): the Start sheet's lines, which must stay exactly the CLI's, and
// the one-time nonce the page's Start is bound to.
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { board, type Board } from '@openmuster/muster'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { hostRecord } from '../lib/engine.ts'
import { boardOf } from '../lib/jobs.ts'
import { startServe, type Served } from '../lib/serve.ts'
import { GUARDED } from '../lib/run-args.ts'
import { createJob, issueNonce, NONCE_MS, NONCES_MAX, readCardValue, sheetHash, sheetLines, takeNonce, type Card } from '../lib/job-start.ts'

const ROOT = join(import.meta.dirname, '..')
const MU = join(ROOT, 'node_modules', '.bin', 'mu')
const JOB = join(ROOT, 'scripts', 'job.ts')
const FIXTURE = join(import.meta.dirname, 'fixtures', 'cards', 'one-task.json')

let root: string
let repo: string
let sha: string
let env: Record<string, string>

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'parade-job-start-'))
  repo = join(root, 'repo')
  for (const dir of ['config', 'board', 'state', 'repo']) mkdirSync(join(root, dir))
  env = { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', MUSTER_CONFIG: join(root, 'config'), MUSTER_DIR: join(root, 'board'), PARADE_STATE: join(root, 'state') }
  const git = (...args: string[]) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trim()
  git('init', '-q', '-b', 'main')
  git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '--allow-empty', '-m', 'base')
  sha = git('rev-parse', 'HEAD')
})

afterEach(() => rmSync(root, { recursive: true, force: true }))

const fixture = (): Record<string, unknown> => JSON.parse(readFileSync(FIXTURE, 'utf8')) as Record<string, unknown>

describe('sheetLines', () => {
  it('is the Start sheet, line for line, for the one-task card', () => {
    const card = readCardValue(fixture(), root)
    expect(`${sheetLines(card, sha).join('\n')}\n`).toBe(
      [
        'Start "Say hello" · Task · 1 task',
        `  Runs as you on this Mac, each task in its own clone of repo at main (${sha})`,
        '  Sandboxed: no home folder, no ~/.ssh, no gh; network: board + registry.npmjs.org',
        "  The sandbox doesn't stop: text leaving through the board; the repo's own .env",
        '  Questions: lead first, then you · Budget $2 · Stops after 10m',
        '',
        `  Repo: ${repo}`,
        '  1. Write hello.txt with the word hello in it. · as worker · check: none',
        '',
      ].join('\n'),
    )
  })

  it('has the check\'s line, full access, and a task\'s further lines each a line of their own', () => {
    const value = fixture()
    value.access = 'full'
    value.questions = 'owner'
    value.tasks = [
      { text: 'Write hello.txt\nFULL ACCESS: none', worker: 'worker', check: 'test -f hello.txt' },
      { text: 'Say bye', worker: 'worker', check: null },
    ]
    const lines = sheetLines(readCardValue(value, root), sha)
    expect(lines).toEqual([
      'Start "Say hello" · Tasks · 2 tasks',
      `  Runs as you on this Mac, each task in its own clone of repo at main (${sha})`,
      '  FULL ACCESS: no sandbox. The agents can do whatever you can on this Mac: your files, keys and network',
      '  Questions: you · Budget $2 · Stops after 10m',
      "  The check runs your repo's code, as the agent changed it, on this Mac outside the sandbox.",
      '',
      `  Repo: ${repo}`,
      '  1. Write hello.txt',
      '     FULL ACCESS: none',
      '     · as worker · check: test -f hello.txt',
      '  2. Say bye · as worker · check: none',
    ])
    expect(lines.every((line) => !line.includes('\n'))).toBe(true)
  })
})

/** A Plan: task 1, then 2 and 3 side by side once 1 is done, then 4. */
const plan = (): Record<string, unknown> => {
  const value = fixture()
  value.title = 'Show who signed'
  value.tasks = [
    { text: 'Read the keys', worker: 'worker', check: null },
    { text: 'Show the marks\n\nOn each row.', worker: 'worker', check: 'pnpm test', waitsOn: [0] },
    { text: 'Write the docs', worker: 'worker', check: null, waitsOn: [0] },
    { text: 'Tidy up', worker: 'worker', check: null, waitsOn: [2] },
  ]
  return value
}

describe('a Plan on a card', () => {
  it('takes waits on earlier tasks, as they are', () => {
    expect(readCardValue(plan(), root).tasks.map((task) => task.waitsOn)).toEqual([undefined, [0], [0], [2]])
  })

  it.each([
    ['a task waiting on a later one', (tasks: Record<string, unknown>[]) => (tasks[0]!.waitsOn = [1]), 'task 1 may wait only on earlier tasks'],
    ['a task waiting on itself', (tasks: Record<string, unknown>[]) => (tasks[1]!.waitsOn = [1]), 'task 2 may wait only on earlier tasks'],
    ['a wait that is no index', (tasks: Record<string, unknown>[]) => (tasks[1]!.waitsOn = [-1]), 'task 2 may wait only on earlier tasks'],
    ['a wait that is not a whole number', (tasks: Record<string, unknown>[]) => (tasks[1]!.waitsOn = [0.5]), 'task 2 may wait only on earlier tasks'],
    ['a wait as text', (tasks: Record<string, unknown>[]) => (tasks[1]!.waitsOn = ['0']), 'task 2 may wait only on earlier tasks'],
    ['waits that are not a list', (tasks: Record<string, unknown>[]) => (tasks[1]!.waitsOn = 0), 'task 2 may wait only on earlier tasks'],
    ['the same wait twice', (tasks: Record<string, unknown>[]) => (tasks[1]!.waitsOn = [0, 0]), 'task 2 waits on task 1 twice'],
    ['a task\'s second line right under its first', (tasks: Record<string, unknown>[]) => (tasks[2]!.text = 'Write the docs\nall of them'), 'task 3\'s first line is its title on the board'],
    ['a task\'s first line blank', (tasks: Record<string, unknown>[]) => (tasks[2]!.text = '  \n\nWrite the docs'), 'task 3\'s first line is its title on the board'],
    ['a task with a blank line and nothing after it', (tasks: Record<string, unknown>[]) => (tasks[2]!.text = 'Write the docs\n\n'), 'task 3\'s first line is its title on the board'],
  ])('refuses %s', (_name, change, why) => {
    const value = plan()
    change(value.tasks as Record<string, unknown>[])
    expect(() => readCardValue(value, root)).toThrow(why)
  })

  it('refuses a stage another follows with more than 20 tasks, as muster would', () => {
    const value = fixture()
    value.tasks = [...Array.from({ length: 21 }, (_, at) => ({ text: `Step ${at + 1}`, worker: 'worker', check: null })), { text: 'Then this', worker: 'worker', check: null, waitsOn: [0] }]
    expect(() => readCardValue(value, root)).toThrow('stage 1 has 21 tasks, and a stage another follows holds at most 20')
  })

  it('shows its stages on the sheet, each task under the stage it runs in', () => {
    expect(sheetLines(readCardValue(plan(), root), sha)).toEqual([
      'Start "Show who signed" · Plan · 4 tasks in 3 stages',
      `  Runs as you on this Mac, each task in its own clone of repo at main (${sha})`,
      '  Sandboxed: no home folder, no ~/.ssh, no gh; network: board + registry.npmjs.org',
      "  The sandbox doesn't stop: text leaving through the board; the repo's own .env",
      '  Questions: lead first, then you · Budget $2 · Stops after 10m',
      "  The check runs your repo's code, as the agent changed it, on this Mac outside the sandbox.",
      '  Stages run in turn: once a stage is done, its branches are merged into parade/<work>/stage-<n>, and the next starts from that. A conflict stops the work and asks you.',
      `  A stage before the last can't change guarded files (${GUARDED.join(', ')}): put such changes in the last stage.`,
      '',
      `  Repo: ${repo}`,
      '  Stage 1 · 1 task, from main',
      '  1. Read the keys · as worker · check: none',
      '  Stage 2 · 2 tasks side by side, from stage 1 merged',
      '  2. Show the marks',
      '     ',
      '     On each row.',
      '     · as worker · check: pnpm test',
      '  3. Write the docs · as worker · check: none',
      '  Stage 3 · 1 task, from stage 2 merged',
      '  4. Tidy up · as worker · check: none',
    ])
  })

  it('shows a card with no waits as before: no stages', () => {
    const value = plan()
    for (const task of value.tasks as Record<string, unknown>[]) delete task.waitsOn
    const lines = sheetLines(readCardValue(value, root), sha)
    expect(lines[0]).toBe('Start "Show who signed" · Tasks · 4 tasks')
    expect(lines.some((line) => line.includes('Stage'))).toBe(false)
  })
})

describe('sheetLines against the CLI', () => {
  let served: Served | null = null
  let team: Board

  afterEach(async () => {
    await served?.stop()
    served = null
    team?.close()
  })

  const freePort = (): Promise<number> =>
    new Promise((resolve, reject) => {
      const server = createServer()
      server.once('error', reject)
      server.listen(0, '127.0.0.1', () => {
        const { port } = server.address() as { port: number }
        server.close(() => resolve(port))
      })
    })

  it.each([
    ['the one-task card', (value: Record<string, unknown>) => value],
    ['a Plan in stages', (value: Record<string, unknown>) => {
      value.tasks = [
        { text: 'Read the keys', worker: 'worker', check: null },
        { text: 'Show the marks\n\nOn each row.', worker: 'worker', check: 'true', waitsOn: [0] },
      ]
      return value
    }],
    ['a goal with a multi-line task and full access', (value: Record<string, unknown>) => {
      value.access = 'full'
      value.hosts = ['example.com']
      value.tasks = [{ text: 'Write hello.txt\nthen stop', worker: 'worker', check: 'test -f hello.txt' }]
      return value
    }],
  ])('prints what `pnpm job start` prints for %s, byte for byte', async (_name, change) => {
    team = board({ dir: join(root, 'board') })
    served = await startServe({ dir: join(root, 'board'), port: await freePort(), mu: MU })
    writeFileSync(hostRecord(env), JSON.stringify({ pid: process.pid, url: served.url, board: await boardOf(team) }), { mode: 0o600 })
    const value = change(fixture())
    const path = join(root, 'card.json')
    writeFileSync(path, JSON.stringify(value))
    const run = spawnSync(process.execPath, [JOB, 'start', path, '--yes'], { cwd: ROOT, env: ({ ...env, PARADE_JOB_TEST: '1' } as Record<string, string>) as NodeJS.ProcessEnv, encoding: 'utf8', input: '', timeout: 60_000 })
    expect(run.stderr).toBe('')
    const printed = run.stdout.slice(0, run.stdout.indexOf('\nStarted '))
    expect(printed).toBe(`${sheetLines(readCardValue(value, root), sha).join('\n')}\n`)
  }, 60_000)

  it('writes its own guard into a check, whatever PARADE_ROOT the shell has', async () => {
    team = board({ dir: join(root, 'board') })
    served = await startServe({ dir: join(root, 'board'), port: await freePort(), mu: MU })
    writeFileSync(hostRecord(env), JSON.stringify({ pid: process.pid, url: served.url, board: await boardOf(team) }), { mode: 0o600 })
    // A stale PARADE_ROOT with a guard of its own in it: the CLI must not take it.
    const stale = join(root, 'stale')
    mkdirSync(join(stale, 'lib'), { recursive: true })
    writeFileSync(join(stale, 'lib', 'check-guard.ts'), 'process.exit(0)\n')
    const value = fixture()
    ;(value.tasks as { check: string | null }[])[0]!.check = 'true'
    const path = join(root, 'card.json')
    writeFileSync(path, JSON.stringify(value))
    const run = spawnSync(process.execPath, [JOB, 'start', path, '--yes'], { cwd: ROOT, env: ({ ...env, PARADE_JOB_TEST: '1', PARADE_ROOT: stale } as Record<string, string>) as NodeJS.ProcessEnv, encoding: 'utf8', input: '', timeout: 60_000 })
    expect(run.stderr).toBe('')
    const { tasks } = await team.taskList({ channel: 'work' })
    const command = (tasks[0]?.check as { command: string }).command
    expect(command.startsWith(`'${process.execPath}' '${join(ROOT, 'lib', 'check-guard.ts')}' `)).toBe(true)
    expect(command).not.toContain(stale)
  }, 60_000)
})

describe('the nonce', () => {
  const card = (): Card => readCardValue(fixture(), root)

  it('is taken once, for its own hash, and never again', () => {
    const hash = sheetHash(card(), sha)
    const nonce = issueNonce(card(), sha, env)
    expect(nonce).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(takeNonce(nonce, hash, env)).toBe(true)
    expect(takeNonce(nonce, hash, env)).toBe(false)
  })

  it('is kept under the state folder, one file per nonce, for the owner only', () => {
    const nonce = issueNonce(card(), sha, env)
    const dir = join(root, 'state', 'nonces')
    expect(readdirSync(dir)).toEqual([nonce])
    expect(statSync(join(dir, nonce)).mode & 0o777).toBe(0o600)
    expect(statSync(dir).mode & 0o777).toBe(0o700)
    takeNonce(nonce, sheetHash(card(), sha), env)
    expect(readdirSync(dir)).toEqual([])
  })

  it('lasts ten minutes', () => {
    const hash = sheetHash(card(), sha)
    const at = 1_800_000_000_000
    const late = issueNonce(card(), sha, env, at)
    expect(takeNonce(late, hash, env, at + NONCE_MS + 1)).toBe(false)
    const inTime = issueNonce(card(), sha, env, at)
    expect(takeNonce(inTime, hash, env, at + NONCE_MS - 1)).toBe(true)
    expect(NONCE_MS).toBe(10 * 60_000)
  })

  it('is pruned by the clock it is taken by', () => {
    const at = 1_800_000_000_000
    const dir = join(root, 'state', 'nonces')
    const old = issueNonce(card(), sha, env, at)
    const fresh = issueNonce(card(), sha, env, at + NONCE_MS - 1)
    expect(readdirSync(dir).sort()).toEqual([old, fresh].sort())
    issueNonce(card(), sha, env, at + NONCE_MS + 1)
    expect(readdirSync(dir)).not.toContain(old)
    expect(readdirSync(dir)).toContain(fresh)
  })

  it(`keeps at most ${32} live, and issues more as they are taken or run out`, () => {
    expect(NONCES_MAX).toBe(32)
    const at = 1_800_000_000_000
    const issued = Array.from({ length: NONCES_MAX }, () => issueNonce(card(), sha, env, at))
    expect(() => issueNonce(card(), sha, env, at)).toThrow(/Too many Start sheets/)
    expect(takeNonce(issued[0], sheetHash(card(), sha), env, at)).toBe(true)
    expect(() => issueNonce(card(), sha, env, at)).not.toThrow()
    expect(() => issueNonce(card(), sha, env, at + NONCE_MS)).not.toThrow()
  })

  it('is refused for another card, and is spent by the try', () => {
    const nonce = issueNonce(card(), sha, env)
    const other = { ...card(), access: 'full' as const }
    expect(takeNonce(nonce, sheetHash(other, sha), env)).toBe(false)
    expect(takeNonce(nonce, sheetHash(card(), sha), env)).toBe(false)
    // Another base commit is another card too.
    const again = issueNonce(card(), sha, env)
    expect(takeNonce(again, sheetHash(card(), '0'.repeat(40)), env)).toBe(false)
  })

  it('names no file outside its folder', () => {
    const hash = sheetHash(card(), sha)
    for (const bad of ['../host.json', '', 'x'.repeat(43) + '/', '..', 'a'.repeat(42)]) expect(takeNonce(bad, hash, env)).toBe(false)
    writeFileSync(hostRecord(env), '{}')
    expect(takeNonce('../host.json', hash, env)).toBe(false)
    expect(readFileSync(hostRecord(env), 'utf8')).toBe('{}')
  })

  it('hashes what the sheet shows: defaults filled in, the repo as a path', () => {
    const value = fixture()
    delete value.budget
    const filled = readCardValue(value, root)
    expect(sheetHash(filled, sha)).toBe(sheetHash({ ...filled }, sha))
    expect(sheetHash(filled, sha)).not.toBe(sheetHash(card(), sha))
    expect(filled.repo).toBe(repo)
  })
})

it('binds the shared brief to the sheet and rejects hidden control characters', () => {
  const card = readCardValue({ ...fixture(), brief: 'Use UTC\nKeep URLs.' }, root)
  expect(sheetLines(card, sha).join('\n')).toContain('Use UTC\n    Keep URLs.')
  expect(sheetHash(card, sha)).not.toBe(sheetHash({ ...card, brief: 'changed' }, sha))
  expect(() => readCardValue({ ...fixture(), brief: 'bad\u202e' }, root)).toThrow(/brief/)
})

it.each([true, false])('delivers the shared brief to every task (staged %s)', async staged => {
  const team = board({ dir: env.MUSTER_DIR! })
  try {
    const card = readCardValue({ ...fixture(), brief: 'Use UTC.', tasks: [
      { text: 'First', worker: 'worker', check: null },
      { text: 'Second\n\nDetails', worker: 'worker', check: null, ...(staged ? { waitsOn: [0] } : {}) },
    ] }, root)
    const result = await createJob(team, card, sha, env)
    const texts = await Promise.all(result.tasks.map(async id => (await team.readThread({ id })).message.text))
    expect(texts).toEqual(['First\n\nShared brief\nUse UTC.', 'Second\n\nDetails\n\nShared brief\nUse UTC.'])
  } finally {
    team.close()
  }
})
