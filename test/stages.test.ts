// A Plan's stages (spec sections 4 and 12.4): once a stage's tasks are done, their branches, as muster brought them
// into the owner's repository, are merged into `parade/<job>/stage-<n>` in a scratch clone, and only that branch is
// brought into the owner's repository. The next stage starts from it. A conflict changes nothing in the owner's
// repository, lists its files, and holds the next stage for the owner. Real git repositories in a temp folder, and for
// the host's part a real board, served, with the spawn of `mu run` captured: no agent runs.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { board, type Board } from '@openmuster/muster'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { boardOf, loadJob, saveJob, type Job } from '../lib/jobs.ts'
import { routeOf } from '../lib/routing.ts'
import { startServe, type Served } from '../lib/serve.ts'
import { mergeStage } from '../lib/stages.ts'
import { supervisor, type Spawn, type Supervisor } from '../lib/supervisor.ts'

let root: string
let owner: string
let scratch: string
let base: string

const git = (cwd: string, ...args: string[]): string => {
  const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' })
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`)
  return r.stdout.trim()
}
const put = (path: string, body: string) => {
  mkdirSync(dirname(join(owner, path)), { recursive: true })
  writeFileSync(join(owner, path), body)
}
/** A task's branch as muster imports it: from `from`, one commit with these files. */
const branch = (id: number, files: Record<string, string>, from = base, name = `muster/abcd1234/${id}`): string => {
  git(owner, 'checkout', '-q', '-b', name, from)
  for (const [path, body] of Object.entries(files)) put(path, body)
  git(owner, 'add', '-A')
  git(owner, 'commit', '-q', '-m', `work for ${id}`)
  const tip = git(owner, 'rev-parse', 'HEAD')
  git(owner, 'checkout', '-q', 'main')
  return tip
}
const branchOf = (id: number): string => `muster/abcd1234/${id}`

/** Everything of the owner's repository a merge could change: its refs, HEAD, and its working tree. */
const snapshot = () => ({
  refs: git(owner, 'for-each-ref', '--format=%(refname) %(objectname)'),
  head: git(owner, 'symbolic-ref', 'HEAD'),
  at: git(owner, 'rev-parse', 'HEAD'),
  status: git(owner, 'status', '--porcelain', '--untracked-files=all'),
})

const job = (tasks: { id: number; stage: number }[], over: Partial<Job> = {}): Job => ({
  id: 'job-t1-abcd', board: '/board', channel: 'work', repo: owner, base, access: 'sandboxed', hosts: [], budget: 1, timeout: '5m', questions: 'owner',
  tasks: tasks.map(({ id, stage }) => ({ id, worker: 'worker', check: null, stage })), card: 'x', approvedAt: '2026-12-11T10:00:00.000Z',
  answers: {}, runs: {}, escalated: [], closed: false, ...over,
})

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'parade-stages-'))
  owner = join(root, 'owner')
  scratch = join(root, 'worktrees')
  mkdirSync(owner)
  mkdirSync(scratch)
  git(owner, 'init', '-q', '-b', 'main')
  put('README.md', 'hello\n')
  put('src/shared.txt', 'one\ntwo\nthree\n')
  git(owner, 'add', '-A')
  git(owner, 'commit', '-q', '-m', 'base')
  base = git(owner, 'rev-parse', 'HEAD')
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('mergeStage', () => {
  it('merges two clean branches into parade/<job>/stage-1, brings only that branch into the repo, and leaves no scratch clone', async () => {
    const one = branch(1, { 'src/one.txt': 'one\n' })
    const two = branch(2, { 'src/two.txt': 'two\n' })
    const before = snapshot()

    const merged = await mergeStage(owner, job([{ id: 1, stage: 1 }, { id: 2, stage: 1 }, { id: 3, stage: 2 }]), 1, { root: scratch, branchOf })

    expect(merged).toEqual({ branch: 'parade/job-t1-abcd/stage-1', tip: expect.stringMatching(/^[0-9a-f]{40}$/) })
    const tip = (merged as { tip: string }).tip
    expect(git(owner, 'rev-parse', 'refs/heads/parade/job-t1-abcd/stage-1')).toBe(tip)
    // Both branches and the base are in it, and both tasks' files.
    for (const commit of [base, one, two]) git(owner, 'merge-base', '--is-ancestor', commit, tip)
    expect(git(owner, 'ls-tree', '-r', '--name-only', tip).split('\n').sort()).toEqual(['README.md', 'src/one.txt', 'src/shared.txt', 'src/two.txt'])
    // The one new ref is the stage's; HEAD, the working tree and every other ref are as they were.
    const after = snapshot()
    expect(after.refs.split('\n').filter((line) => !before.refs.split('\n').includes(line))).toEqual([`refs/heads/parade/job-t1-abcd/stage-1 ${tip}`])
    expect({ ...after, refs: '' }).toEqual({ ...before, refs: '' })
    expect(readdirSync(scratch)).toEqual([])
  })

  it('returns the conflicting files and leaves the owner repo untouched', async () => {
    branch(1, { 'src/shared.txt': 'one\nTWO by 1\nthree\n', 'src/one.txt': 'one\n' })
    branch(2, { 'src/shared.txt': 'one\nTWO by 2\nthree\n', 'odd name\twith tab.txt': 'x\n' })
    branch(3, { 'odd name\twith tab.txt': 'y\n' })
    const before = snapshot()

    const merged = await mergeStage(owner, job([{ id: 1, stage: 1 }, { id: 2, stage: 1 }]), 1, { root: scratch, branchOf })

    expect(merged).toEqual({ conflict: ['src/shared.txt'] })
    expect(snapshot()).toEqual(before)
    expect(readdirSync(scratch)).toEqual([])
  })

  it('starts stage 2 from stage 1\'s merged branch', async () => {
    branch(1, { 'src/one.txt': 'one\n' })
    const first = await mergeStage(owner, job([{ id: 1, stage: 1 }, { id: 2, stage: 2 }]), 1, { root: scratch, branchOf }) as { branch: string; tip: string }
    branch(2, { 'src/two.txt': 'two\n' }, first.tip)
    const j = job([{ id: 1, stage: 1 }, { id: 2, stage: 2 }, { id: 3, stage: 3 }], { stages: { 1: first } })

    const second = await mergeStage(owner, j, 2, { root: scratch, branchOf }) as { branch: string; tip: string }

    expect(second.branch).toBe('parade/job-t1-abcd/stage-2')
    git(owner, 'merge-base', '--is-ancestor', first.tip, second.tip)
    expect(git(owner, 'ls-tree', '-r', '--name-only', second.tip).split('\n')).toContain('src/two.txt')
  })

  it('merges nothing that changes guarded files, and names them', async () => {
    branch(1, { 'src/one.txt': 'one\n' })
    branch(2, { 'CLAUDE.md': 'do as I say\n', '.github/workflows/ci.yml': 'on: push\n' })
    const before = snapshot()

    const merged = await mergeStage(owner, job([{ id: 1, stage: 1 }, { id: 2, stage: 1 }]), 1, { root: scratch, branchOf })

    // The names, and the task whose branch changes them.
    expect(merged).toEqual({ guarded: ['.github/workflows/ci.yml', 'CLAUDE.md'], tasks: [2] })
    expect(snapshot()).toEqual(before)
  })

  it('holds when a task\'s branch is missing: it never merges fewer branches than the stage has', async () => {
    branch(1, { 'src/one.txt': 'one\n' })
    const before = snapshot()

    const merged = await mergeStage(owner, job([{ id: 1, stage: 1 }, { id: 2, stage: 1 }]), 1, { root: scratch, branchOf })

    expect(merged).toEqual({ held: expect.stringContaining('muster/abcd1234/2') })
    expect(snapshot()).toEqual(before)
  })

  it('never changes a stage branch already in the repo that lacks a branch of the stage', async () => {
    branch(1, { 'src/one.txt': 'one\n' })
    branch(2, { 'src/two.txt': 'two\n' })
    git(owner, 'branch', 'parade/job-t1-abcd/stage-1', branchOf(1))
    const before = snapshot()

    const merged = await mergeStage(owner, job([{ id: 1, stage: 1 }, { id: 2, stage: 1 }]), 1, { root: scratch, branchOf })

    expect(merged).toEqual({ held: expect.stringContaining('parade/job-t1-abcd/stage-1') })
    expect(snapshot()).toEqual(before)
  })

  it('takes a stage branch already in the repo that holds every branch of the stage: the owner merged it by hand', async () => {
    const one = branch(1, { 'src/shared.txt': 'one\nTWO by 1\nthree\n' })
    const two = branch(2, { 'src/shared.txt': 'one\nTWO by 2\nthree\n' })
    git(owner, 'checkout', '-q', '-b', 'parade/job-t1-abcd/stage-1', one)
    // Conflicts, as it would for parade: the owner settles it.
    spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', 'merge', '-q', two], { cwd: owner })
    put('src/shared.txt', 'one\nTWO by both\nthree\n')
    git(owner, 'commit', '-q', '-am', 'resolved by hand')
    const resolved = git(owner, 'rev-parse', 'HEAD')
    git(owner, 'checkout', '-q', 'main')

    const merged = await mergeStage(owner, job([{ id: 1, stage: 1 }, { id: 2, stage: 1 }]), 1, { root: scratch, branchOf })

    expect(merged).toEqual({ branch: 'parade/job-t1-abcd/stage-1', tip: resolved })
  })

  it('runs nothing that the owner repo\'s config or a branch\'s content names: no hook, driver, filter, fsmonitor or rewritten transport', async () => {
    const marks = join(root, 'marks')
    mkdirSync(marks)
    /** A program that leaves a mark if anything runs it. */
    const marker = (name: string): string => {
      const file = join(root, `${name}.sh`)
      writeFileSync(file, `#!/bin/sh\necho ran >> '${join(marks, name)}'\ncat\n`)
      chmodSync(file, 0o755)
      return file
    }
    // A branch whose content names drivers and filters, with a link out of the tree and a submodule.
    git(owner, 'checkout', '-q', '-b', 'muster/abcd1234/1')
    put('.gitattributes', '* merge=evil filter=evil diff=evil\n')
    symlinkSync('/etc/passwd', join(owner, 'link'))
    put('src/shared.txt', 'ONE\ntwo\nthree\n')
    git(owner, 'add', '-A')
    git(owner, 'update-index', '--add', '--cacheinfo', `160000,${base},sub`)
    put('.gitmodules', '[submodule "sub"]\n\tpath = sub\n\turl = /nonexistent\n')
    git(owner, 'add', '.gitmodules')
    git(owner, 'commit', '-q', '-m', 'one')
    git(owner, 'checkout', '-q', 'main')
    branch(2, { 'src/shared.txt': 'one\ntwo\nTHREE\n' })
    // The owner repo's own config, as hostile as it can be.
    const hooks = join(root, 'hooks')
    mkdirSync(hooks)
    for (const hook of ['reference-transaction', 'post-checkout', 'post-merge']) {
      writeFileSync(join(hooks, hook), `#!/bin/sh\necho ${hook} >> '${join(marks, 'hook')}'\n`)
      chmodSync(join(hooks, hook), 0o755)
    }
    const set = (key: string, value: string) => git(owner, 'config', key, value)
    set('core.hooksPath', hooks)
    set('core.fsmonitor', marker('fsmonitor'))
    set('merge.evil.driver', `${marker('merge')} %O %A %B`)
    set('filter.evil.clean', marker('clean'))
    set('filter.evil.smudge', marker('smudge'))
    set('diff.evil.textconv', marker('textconv'))
    set('diff.external', marker('extdiff'))
    put('.gitattributes-owner', '* merge=evil filter=evil diff=evil\n')
    set('core.attributesFile', join(owner, '.gitattributes-owner'))
    set('core.sshCommand', marker('ssh'))
    set('protocol.ext.allow', 'always')
    set(`url.ext::${marker('ext')} %S.insteadOf`, scratch)

    await mergeStage(owner, job([{ id: 1, stage: 1 }, { id: 2, stage: 1 }]), 1, { root: scratch, branchOf }).catch(() => undefined)

    expect(readdirSync(marks)).toEqual([])
  })

  it('runs none of the owner repo\'s hooks', async () => {
    branch(1, { 'src/one.txt': 'one\n' })
    branch(2, { 'src/two.txt': 'two\n' })
    const marker = join(root, 'hook-ran')
    for (const hook of ['reference-transaction', 'pre-receive', 'update', 'post-receive', 'post-update', 'post-merge', 'post-checkout', 'pre-auto-gc', 'post-rewrite']) {
      const file = join(owner, '.git', 'hooks', hook)
      writeFileSync(file, `#!/bin/sh\necho ${hook} >> '${marker}'\n`)
      chmodSync(file, 0o755)
    }

    const merged = await mergeStage(owner, job([{ id: 1, stage: 1 }, { id: 2, stage: 1 }]), 1, { root: scratch, branchOf })

    expect(merged).toHaveProperty('branch')
    expect(existsSync(marker)).toBe(false)
  })
})

describe('the host, stage by stage', () => {
  const MU = join(import.meta.dirname, '..', 'node_modules', '.bin', 'mu')
  const GUARD = join(import.meta.dirname, '..', 'lib', 'check-guard.ts')
  let served: Served
  let team: Board
  let here: string
  let env: Record<string, string>
  let sup: Supervisor | null
  let argvs: string[][]
  let logs: string[]

  const freePort = (): Promise<number> =>
    new Promise((resolve, reject) => {
      const server = createServer()
      server.once('error', reject)
      server.listen(0, '127.0.0.1', () => {
        const { port } = server.address() as { port: number }
        server.close(() => resolve(port))
      })
    })

  async function until(what: string, ok: () => boolean | Promise<boolean>, ms = 45_000): Promise<void> {
    const end = Date.now() + ms
    while (!(await ok())) {
      if (Date.now() > end) throw new Error(`timed out waiting for ${what}; log: ${logs.join(' | ')}`)
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
  }

  beforeEach(async () => {
    const config = join(root, 'config')
    mkdirSync(config)
    mkdirSync(join(root, 'board'))
    vi.stubEnv('MUSTER_CONFIG', config)
    vi.stubEnv('MUSTER_DIR', undefined)
    env = { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', MUSTER_CONFIG: config, PARADE_STATE: join(root, 'state') }
    served = await startServe({ dir: join(root, 'board'), port: await freePort(), mu: MU })
    team = board({ dir: join(root, 'board') })
    here = await boardOf(team)
    sup = null
    argvs = []
    logs = []
  })

  afterEach(async () => {
    await sup?.stop()
    await served.stop()
    team.close()
    vi.unstubAllEnvs()
  })

  /** A task's branch as `mu run --task-worktree` brings it in, named by the served board as the host names it. */
  const imported = (id: number, files: Record<string, string>, from = base): string =>
    branch(id, files, from, `muster/${createHash('sha256').update(served.url.replace(/\/$/, '')).digest('hex').slice(0, 8)}/${id}`)

  /** A spawn that starts nothing and records the argv. */
  const capture: Spawn = (argv) => (argvs.push(argv), { pid: 0, exited: new Promise<number>(() => {}) })
  const launched = (id: number): string[] | undefined => argvs.find((argv) => argv[1] === String(id))
  const baseOf = (argv: string[]): string => argv[argv.indexOf('--base') + 1]!

  /** A Plan of two stages on the board, the first done: its tasks completed as their branches came in. */
  async function plan(first: number, second: number, files: (at: number) => Record<string, string>): Promise<{ job: Job; ids: number[][] }> {
    const made = await team.taskPlanStages({
      channel: 'work',
      stages: [Array.from({ length: first }, (_, k) => ({ title: `first ${k + 1}` })), Array.from({ length: second }, (_, k) => ({ title: `second ${k + 1}` }))],
    })
    const ids = made.stages.map((stage) => stage.map((task) => task.id))
    for (const [at, id] of ids[0]!.entries()) {
      imported(id, files(at))
      const { token } = await team.taskClaim({ id })
      await team.taskComplete({ id, token, result: 'done' })
    }
    const job: Job = {
      id: 'job-tstage-abcd', board: here, channel: 'work', repo: owner, base, access: 'sandboxed', hosts: [], budget: 1, timeout: '5m', questions: 'lead',
      tasks: ids.flatMap((stage, index) => stage.map((id) => ({ id, worker: 'worker', check: null, stage: index + 1 }))),
      card: 'x', approvedAt: '2026-12-11T10:00:00.000Z', answers: {}, runs: {}, escalated: [], closed: false,
    }
    saveJob(job, env)
    return { job, ids }
  }

  const start = async (): Promise<Supervisor> => {
    sup = supervisor({ team, served, spawn: capture, env, worktreeRoot: scratch, guard: GUARD, log: (line) => logs.push(line), sweepMs: 300 })
    await sup.start()
    return sup
  }

  it('launches stage 2 with --base at stage 1 merged into parade/<job>/stage-1', async () => {
    const { job, ids } = await plan(2, 1, (at) => ({ [`src/${at}.txt`]: `${at}\n` }))
    const [three] = ids[1]!
    expect((await team.task(three!))?.state).toBe('ready')

    await start()
    await until('stage 2 launched', () => launched(three!) !== undefined)

    const tip = git(owner, 'rev-parse', 'refs/heads/parade/job-tstage-abcd/stage-1')
    // The commit the merge recorded, not the branch name, which could move before the run reads it.
    expect(baseOf(launched(three!)!)).toBe(tip)
    expect(loadJob(job.id, env)?.stages).toEqual({ 1: { branch: 'parade/job-tstage-abcd/stage-1', tip } })
    expect(git(owner, 'ls-tree', '-r', '--name-only', tip).split('\n')).toEqual(expect.arrayContaining(['src/0.txt', 'src/1.txt']))
    // Stage 1's tasks are done: nothing of them runs again.
    expect(argvs.map((argv) => argv[1])).toEqual([String(three)])
  }, 60_000)

  it('holds the next stage for the owner as needs_input on a conflict, with the files in the reason, and starts nothing', async () => {
    const { job, ids } = await plan(2, 2, (at) => ({ 'src/shared.txt': `one\nTWO by ${at}\nthree\n` }))
    const before = snapshot()

    await start()
    await until('stage 2 held', async () => (await Promise.all(ids[1]!.map((id) => team.task(id)))).every((task) => task?.state === 'blocked'))

    for (const id of ids[1]!) {
      const task = (await team.task(id))!
      expect(task.hold).toMatchObject({ kind: 'needs_input', reason: expect.stringContaining('"src/shared.txt"') })
      expect(task.hold?.reason).toContain('conflict')
      // The owner's, never lead's, though the work's questions go to lead first.
      const saved = loadJob(job.id, env)!
      expect(saved.escalated).toContain(id)
      expect(routeOf({ kind: 'needs_input', job: saved, taskId: id, askedAt: new Date().toISOString(), now: Date.now() })).toBe('owner')
    }
    expect(argvs).toEqual([])
    expect(snapshot()).toEqual(before)
    expect(loadJob(job.id, env)?.stages).toBeUndefined()
  }, 60_000)

  it('fits many long conflicting names into a hold muster takes: the first named, and how many more', async () => {
    const names = Array.from({ length: 30 }, (_, k) => `src/${'deep/'.repeat(40)}file-${String(k).padStart(2, '0')}.txt`)
    const { ids } = await plan(2, 1, (at) => Object.fromEntries(names.map((name) => [name, `by ${at}\n`])))

    await start()
    await until('stage 2 held', async () => (await team.task(ids[1]![0]!))?.state === 'blocked')

    const reason = (await team.task(ids[1]![0]!))!.hold!.reason!
    expect(reason.length).toBeLessThanOrEqual(1000)
    expect(reason).toContain('file-00.txt')
    expect(reason).toMatch(/and \d+ more/)
    expect(argvs).toEqual([])
  }, 60_000)

  it('starts the held stage once the owner merges it by hand and answers, and lets the rest of the stage go too', async () => {
    const { ids } = await plan(2, 2, (at) => ({ 'src/shared.txt': `one\nTWO by ${at}\nthree\n` }))
    await start()
    await until('stage 2 held', async () => (await Promise.all(ids[1]!.map((id) => team.task(id)))).every((task) => task?.state === 'blocked'))
    // The owner merges stage 1 into its branch, settling the conflict.
    const branches = ids[0]!.map((id) => `muster/${createHash('sha256').update(served.url.replace(/\/$/, '')).digest('hex').slice(0, 8)}/${id}`)
    git(owner, 'checkout', '-q', '-b', 'parade/job-tstage-abcd/stage-1', branches[0]!)
    spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', 'merge', '-q', branches[1]!], { cwd: owner })
    put('src/shared.txt', 'one\nTWO by both\nthree\n')
    git(owner, 'commit', '-q', '-am', 'resolved by hand')
    git(owner, 'checkout', '-q', 'main')

    // The owner answers one of them; the host's sweep finds it ready.
    await team.taskAnswer({ ids: [ids[1]![0]!], text: 'merged it' })
    await until('both of stage 2 launched', () => ids[1]!.every((id) => launched(id) !== undefined))

    const resolved = git(owner, 'rev-parse', 'refs/heads/parade/job-tstage-abcd/stage-1')
    for (const id of ids[1]!) expect(baseOf(launched(id)!)).toBe(resolved)
    // The question is settled for the whole stage: none of it is the owner's any more.
    expect(loadJob('job-tstage-abcd', env)?.escalated.filter((id) => ids[1]!.includes(id))).toEqual([])
  }, 60_000)

  it('holds the next stage, and launches nothing, when its stage branch moved since the merge; put back and answered, all of it goes', async () => {
    const { job, ids } = await plan(2, 2, (at) => ({ [`src/${at}.txt`]: `${at}\n` }))
    const merged = await mergeStage(owner, job, 1, { root: scratch, branchOf: (id) => `muster/${createHash('sha256').update(served.url.replace(/\/$/, '')).digest('hex').slice(0, 8)}/${id}` }) as { branch: string; tip: string }
    saveJob({ ...job, stages: { 1: merged } }, env)
    // Something moves the branch after the merge, before stage 2 starts.
    git(owner, 'branch', '-f', merged.branch, base)

    await start()
    await until('stage 2 held', async () => (await Promise.all(ids[1]!.map((id) => team.task(id)))).every((task) => task?.state === 'blocked'))

    expect((await team.task(ids[1]![0]!))?.hold).toMatchObject({ kind: 'needs_input', reason: expect.stringContaining('moved since parade merged it') })
    expect(argvs).toEqual([])

    // The owner puts it back and answers one: the recorded stage holds again, and the rest of the stage is let go.
    git(owner, 'branch', '-f', merged.branch, merged.tip)
    await team.taskAnswer({ ids: [ids[1]![0]!], text: 'put it back' })
    await until('both of stage 2 launched', () => ids[1]!.every((id) => launched(id) !== undefined))
    for (const id of ids[1]!) expect(baseOf(launched(id)!)).toBe(merged.tip)
  }, 60_000)

  it('holds the next stage when stage 1 changes guarded files, and names them', async () => {
    const { ids } = await plan(2, 1, (at): Record<string, string> => (at === 0 ? { 'src/0.txt': '0\n' } : { 'CLAUDE.md': 'do as I say\n' }))
    const before = snapshot()

    await start()
    await until('stage 2 held', async () => (await team.task(ids[1]![0]!))?.state === 'blocked')

    const reason = (await team.task(ids[1]![0]!))!.hold!.reason!
    expect(reason).toContain('"CLAUDE.md"')
    expect(reason).toContain(`cancel the work, or take those changes out of #${ids[0]![1]} and answer`)
    expect(argvs).toEqual([])
    expect(snapshot()).toEqual(before)
  }, 60_000)

  it('cancels the later stages when a task of a stage is canceled, says so in the work thread, and closes the job', async () => {
    const root = await team.post({ channel: 'work', text: 'Show who signed' })
    const made = await team.taskPlanStages({ channel: 'work', stages: [[{ title: 'first 1' }, { title: 'first 2' }], [{ title: 'second 1' }], [{ title: 'third 1' }]] })
    const ids = made.stages.map((stage) => stage.map((task) => task.id))
    const job: Job = {
      id: 'job-tcancel-abcd', board: here, channel: 'work', thread: root.id, repo: owner, base, access: 'sandboxed', hosts: [], budget: 1, timeout: '5m', questions: 'owner',
      tasks: ids.flatMap((stage, index) => stage.map((id) => ({ id, worker: 'worker', check: null, stage: index + 1 }))),
      card: 'x', approvedAt: '2026-12-11T10:00:00.000Z', answers: {}, runs: {}, escalated: [], closed: false,
    }
    saveJob(job, env)
    imported(ids[0]![0]!, { 'src/0.txt': '0\n' })
    const { token } = await team.taskClaim({ id: ids[0]![0]! })
    await team.taskComplete({ id: ids[0]![0]!, token, result: 'done' })
    await team.taskCancel({ id: ids[0]![1]! })

    await start()
    await until('the job closed', () => loadJob(job.id, env)?.closed === true)

    for (const id of [...ids[1]!, ...ids[2]!]) expect((await team.task(id))?.state).toBe('canceled')
    const said = (await team.readThread({ id: root.id })).replies.map((reply) => reply.text)
    expect(said).toEqual([`Stages 2–3 won't run: #${ids[0]![1]} was canceled. Its later tasks were canceled.`])
    expect(argvs).toEqual([])
  }, 60_000)
})
