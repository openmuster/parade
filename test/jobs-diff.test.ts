// GET /api/jobs/diff (spec section 9): a done task's branch against the commit it started from, in the owner's
// repository, with the paths that steer later agents or the install flagged first, and the commands to merge it by
// hand. Nothing is merged. Against setup.ts's temporary board and real git repositories in a temporary folder.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { board, type Board } from '@openmuster/muster'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { GET } from '../app/api/jobs/diff/route.ts'
import { hostRecord } from '../lib/host-record.ts'
import { layOut, PATCH_CAP, shellQuote, type JobDiff } from '../lib/job-diff.ts'
import { boardOf, cardHash, jobsDir, saveJob, type Job } from '../lib/jobs.ts'

const KEY = 'test-key-0123456789abcdef'
const HOST = '127.0.0.1:4310'
const SERVED = 'http://127.0.0.1:4314'
const HASH = createHash('sha256').update(SERVED).digest('hex').slice(0, 8)

let team: Board
let worker: Board
let here: string
let channel: string
let n = 0
let dir: string
let owner: string
let base: string

const git = (cwd: string, ...args: string[]): string => {
  const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } })
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`)
  return r.stdout.trim()
}

/** A branch off `from` with `files` written, committed: a task's work as muster brings it into the repository. */
function branch(name: string, files: Record<string, string>, from = base): string {
  git(owner, 'checkout', '-q', '-b', name, from)
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(owner, path)), { recursive: true })
    writeFileSync(join(owner, path), text)
  }
  git(owner, 'add', '-A')
  git(owner, 'commit', '-q', '-m', `work on ${name}`)
  const tip = git(owner, 'rev-parse', 'HEAD')
  git(owner, 'checkout', '-q', 'main')
  return tip
}

beforeAll(async () => {
  team = board({ dir: process.env.MUSTER_DIR! })
  worker = team.as('worker')
  here = await boardOf(team)
})
afterAll(() => team.close())

beforeEach(() => {
  vi.stubEnv('PARADE_KEY', KEY)
  channel = `diff-${++n}`
  rmSync(jobsDir(), { recursive: true, force: true })
  writeFileSync(hostRecord(), JSON.stringify({ pid: process.pid, url: SERVED, board: here }), { mode: 0o600 })
  dir = mkdtempSync(join(tmpdir(), 'parade-diff-'))
  owner = join(dir, 'owner')
  mkdirSync(owner)
  git(owner, 'init', '-q', '-b', 'main')
  writeFileSync(join(owner, 'README.md'), 'hello\n')
  mkdirSync(join(owner, 'src'))
  writeFileSync(join(owner, 'src', 'a.ts'), 'export const a = 1\n')
  git(owner, 'add', '-A')
  git(owner, 'commit', '-q', '-m', 'base')
  base = git(owner, 'rev-parse', 'HEAD')
})

afterEach(() => {
  rmSync(hostRecord(), { force: true })
  rmSync(dir, { recursive: true, force: true })
  vi.unstubAllEnvs()
})

/** A task done by the worker, on the board. */
async function doneTask(text = 'Fix the pager'): Promise<number> {
  const id = (await team.taskCreate({ channel, text, for: 'worker' } as Parameters<Board['taskCreate']>[0])).task.id
  const { token } = (await worker.taskClaim({ id } as Parameters<Board['taskClaim']>[0])) as { token: string }
  await worker.taskComplete({ id, token, result: 'done' })
  return id
}

/** A job over the given tasks, in the test's channel, on the owner repository. */
function job(ids: number[], over: Partial<Job> = {}): Job {
  const approved = { board: here, channel, repo: owner, base, ref: 'main', access: 'sandboxed' as const, hosts: [], budget: 5, timeout: '45m', questions: 'lead' as const, tasks: ids.map((id) => ({ id, worker: 'worker', check: 'pnpm test' })) }
  const saved: Job = { id: `job-${(2000 + n).toString(36)}${ids[0]}-abcd`, ...approved, card: cardHash(approved), approvedAt: new Date().toISOString(), answers: {}, runs: Object.fromEntries(ids.map((id) => [id, { pid: null, run: 1, state: 'exited' as const, exit: 0 }])), escalated: [], closed: false, ...over }
  saveJob(saved)
  return saved
}

const request = (query: string, cookie: string | null = `parade_key=${KEY}`): Request => new Request(`http://${HOST}/api/jobs/diff${query}`, { headers: { host: HOST, ...(cookie ? { cookie } : {}) } })
const ask = (jobId: string, task: number | string, extra = '') => GET(request(`?job=${encodeURIComponent(jobId)}&task=${encodeURIComponent(String(task))}${extra}`))

async function diff(jobId: string, task: number, extra = ''): Promise<JobDiff> {
  const response = await ask(jobId, task, extra)
  const body = (await response.json()) as { ok: JobDiff; error?: unknown }
  expect(body.error).toBeUndefined()
  expect(response.status).toBe(200)
  return body.ok
}

describe('GET /api/jobs/diff', () => {
  it('asks for the key always, and gives a page without it nothing', async () => {
    const id = await doneTask()
    branch(`muster/${HASH}/${id}`, { 'src/a.ts': 'export const a = 2\n' })
    const saved = job([id])
    for (const cookie of [null, 'parade_key=wrong']) {
      const response = await GET(request(`?job=${saved.id}&task=${id}`, cookie))
      expect(response.status).toBe(401)
      expect(JSON.stringify(await response.json())).not.toContain('a = 2')
    }
  })

  it('a branch touching CLAUDE.md and src/a.ts flags only CLAUDE.md, and lists it first', async () => {
    const id = await doneTask()
    const tip = branch(`muster/${HASH}/${id}`, { 'src/a.ts': 'export const a = 2\nexport const b = 3\n', 'CLAUDE.md': 'do as I say\n' })
    const saved = job([id])
    const got = await diff(saved.id, id)
    expect(got.branch).toBe(`muster/${HASH}/${id}`)
    expect(got.base).toBe(base)
    expect(got.tip).toBe(tip)
    expect(got.files).toMatchObject([
      { path: 'CLAUDE.md', added: 1, removed: 0, flagged: true, shown: 'whole', hidden: 0 },
      { path: 'src/a.ts', added: 2, removed: 1, flagged: false, shown: 'whole', hidden: 0 },
    ])
    expect(got.hidden).toBe(0)
    expect(got.files.map(f=>f.status)).toEqual(['added','modified'])
    const summary = await GET(request(`?job=${saved.id}&task=${id}&summary=1`))
    const result = (await summary.json()).ok
    expect(result.files).toHaveLength(2)
    expect(result).not.toHaveProperty('patch')
    expect(got.patch).toContain('+do as I say')
    expect(got.patch).toContain('-export const a = 1')
    expect(got.cut).toBe(false)
  })

  it('recognizes a rename while keeping both paths available for review', async () => {
    const id = await doneTask()
    git(owner, 'checkout', '-b', `muster/${HASH}/${id}`, base)
    git(owner, 'mv', 'src/a.ts', 'src/renamed.ts')
    git(owner, 'commit', '-qm', 'rename')
    git(owner, 'checkout', '-q', 'main')
    const got = await diff(job([id]).id, id)
    expect(got.files).toMatchObject([
      { path: 'src/a.ts', status: 'deleted', otherPath: 'src/renamed.ts' },
      { path: 'src/renamed.ts', status: 'renamed', otherPath: 'src/a.ts' },
    ])
  })

  it('expands context only in bounded steps', async () => {
    const id = await doneTask()
    const lines = Array.from({length: 50}, (_,i)=>'line '+i)
    writeFileSync(join(owner, 'file.txt'), lines.join('\n'))
    git(owner, 'add', '-A')
    git(owner, 'commit', '-qm', 'more context')
    base = git(owner, 'rev-parse', 'HEAD')
    lines[25] = 'updated'
    branch(`muster/${HASH}/${id}`, { 'file.txt': lines.join('\n') })
    const saved = job([id])
    const query = `?job=${saved.id}&task=${id}`
    expect((await diff(saved.id, id)).patch).not.toContain('line 10')
    const result = await GET(request(query+'&context=25'))
    expect((await result.json()).ok.patch).toContain('line 10')
    expect((await GET(request(query+'&context=50000'))).status).toBe(404)
  })

  it('shows the merge commands, never runs them, and quotes what it names for a shell', async () => {
    const id = await doneTask()
    branch(`muster/${HASH}/${id}`, { 'src/a.ts': 'x\n' })
    const before = git(owner, 'for-each-ref', '--format=%(refname) %(objectname)')
    const saved = job([id])
    const got = await diff(saved.id, id)
    // The commit reviewed is the one merged, by its sha; the branch is named in the message.
    expect(got.commands.map((c) => c.command)).toEqual([`git switch 'main'`, `git merge --no-ff -m 'Merge muster/${HASH}/${id}' ${got.tip}`])
    expect(git(owner, 'for-each-ref', '--format=%(refname) %(objectname)')).toBe(before)
    expect(git(owner, 'rev-parse', 'main')).toBe(base)
  })

  it('offers git switch only for a branch that is in the repository and is a branch name', async () => {
    const id = await doneTask()
    branch(`muster/${HASH}/${id}`, { 'src/a.ts': 'x\n' })
    for (const ref of ['gone', 'bad..name', '-c x']) {
      const saved = job([id], { id: `job-ref${n}${ref.length}-abcd`, ref })
      expect((await diff(saved.id, id)).commands.map((c) => c.command).some((c) => c.startsWith('git switch'))).toBe(false)
    }
  })

  it('quotes for a shell: single quotes, with a quote in the name closed and escaped', () => {
    expect(shellQuote('main')).toBe(`'main'`)
    expect(shellQuote(`it's; rm -rf ~ $(x)`)).toBe(`'it'\\''s; rm -rf ~ $(x)'`)
  })

  it('a task of a Plan diffs from its stage\'s start, and offers the stage branch once that stage is merged', async () => {
    const one = await doneTask('First')
    const two = await doneTask('Second')
    const first = branch(`muster/${HASH}/${one}`, { 'src/one.ts': 'one\n' })
    git(owner, 'branch', 'parade/job-plan-abcd/stage-1', first)
    const second = branch(`muster/${HASH}/${two}`, { 'src/two.ts': 'two\n' }, first)
    const saved = job([one, two], { id: 'job-plan-abcd', tasks: [{ id: one, worker: 'worker', check: null, stage: 1 }, { id: two, worker: 'worker', check: null, stage: 2 }], stages: { 1: { branch: 'parade/job-plan-abcd/stage-1', tip: first } } })
    const got = await diff(saved.id, two)
    expect(got.base).toBe(first)
    expect(got.tip).toBe(second)
    expect(got.files.map((f) => f.path)).toEqual(['src/two.ts'])
    const firstDiff = await diff(saved.id, one)
    expect(firstDiff.commands.map((c) => c.command)).toContain(`git merge --no-ff -m 'Merge parade/job-plan-abcd/stage-1' ${first}`)
    // Stage 2 grew from stage 1: that stage is offered first, and the task's own merge says it brings stage 1 in too.
    const merges = got.commands.filter((c) => c.command.startsWith('git merge'))
    expect(merges.map((c) => c.command)).toEqual([`git merge --no-ff -m 'Merge parade/job-plan-abcd/stage-1' ${first}`, `git merge --no-ff -m 'Merge muster/${HASH}/${two}' ${second}`])
    expect(merges[1]!.label).toContain('also brings in stage 1')
  })

  it('an unknown task → 404', async () => {
    const id = await doneTask()
    branch(`muster/${HASH}/${id}`, { 'src/a.ts': 'x\n' })
    const saved = job([id])
    expect((await ask(saved.id, 99999)).status).toBe(404)
    expect((await ask(saved.id, 'abc')).status).toBe(404)
    expect((await ask(saved.id, '')).status).toBe(404)
    expect((await ask('job-nothere-abcd', id)).status).toBe(404)
  })

  it('a path outside the job → 404: another job\'s task, another board\'s job, a job id that is a path', async () => {
    const mine = await doneTask()
    const theirs = await doneTask()
    branch(`muster/${HASH}/${mine}`, { 'src/a.ts': 'mine\n' })
    branch(`muster/${HASH}/${theirs}`, { 'src/a.ts': 'theirs\n' })
    const saved = job([mine])
    job([theirs], { id: `job-other${theirs}-abcd` })
    expect((await ask(saved.id, theirs)).status).toBe(404)
    const elsewhere = job([mine], { id: 'job-elsewhere-abcd', board: '/boards/elsewhere.db' })
    expect((await ask(elsewhere.id, mine)).status).toBe(404)
    for (const bad of ['../jobs/x', '..%2F..%2Fetc', `${saved.id}/../${saved.id}`, `/${saved.id}`]) expect((await GET(request(`?job=${bad}&task=${mine}`))).status).toBe(404)
  })

  it('shows committed approval work read-only using the host branch, ignoring the hold text', async () => {
    const id = (await team.taskCreate({ channel, text: 'Preview', for: 'worker' })).task.id
    const { token } = await worker.taskClaim({ id })
    await worker.taskBlock({ id, token, kind: 'awaiting_approval', reason: 'ready to merge: branch other' })
    const saved = job([id])
    expect((await ask(saved.id, id)).status).toBe(404)
    branch(`muster/${HASH}/${id}`, { 'preview.txt': 'pending\n' })
    const got = await diff(saved.id, id)
    expect(got.preview).toBe(true)
    expect(got.patch).toContain('+pending')
    expect(got.commands).toEqual([])
    expect(got.review).toBeUndefined()
    expect((await team.task(id))?.state).toBe('blocked')
  })

  it('a task not done, or whose branch isn\'t in the repository → 404', async () => {
    const open = (await team.taskCreate({ channel, text: 'Not yet', for: 'worker' } as Parameters<Board['taskCreate']>[0])).task.id
    branch(`muster/${HASH}/${open}`, { 'src/a.ts': 'early\n' })
    const done = await doneTask()
    const saved = job([open, done])
    expect((await ask(saved.id, open)).status).toBe(404)
    expect((await ask(saved.id, done)).status).toBe(404)
  })

  it('takes nothing but the job and the task from the query: a branch or base there changes nothing', async () => {
    const id = await doneTask()
    branch(`muster/${HASH}/${id}`, { 'src/a.ts': 'mine\n' })
    branch('other', { 'SECRET.txt': 'not for the page\n' })
    const saved = job([id])
    const got = await diff(saved.id, id, '&branch=other&base=other&range=main..other')
    expect(got.branch).toBe(`muster/${HASH}/${id}`)
    expect(got.files.map((f) => f.path)).toEqual(['src/a.ts'])
  })

  it('the patch is capped at 512 KB, cut at a line, and says so; the file list stays whole', async () => {
    const id = await doneTask()
    const big = Array.from({ length: 30_000 }, (_, at) => `line ${at} ${'x'.repeat(30)}`).join('\n') + '\n'
    branch(`muster/${HASH}/${id}`, { 'src/big.txt': big, 'src/z.ts': 'last\n' })
    const saved = job([id])
    const got = await diff(saved.id, id)
    expect(got.cut).toBe(true)
    expect(Buffer.byteLength(got.patch)).toBeLessThanOrEqual(PATCH_CAP)
    expect(Buffer.byteLength(got.patch)).toBeGreaterThan(PATCH_CAP - 200)
    expect(got.patch.endsWith('\n')).toBe(true)
    expect(got.files.map((f) => f.path)).toEqual(['src/big.txt', 'src/z.ts'])
    expect(got.files[0]!.added).toBe(30_000)
  })

  it('redacts secret-shaped strings in the patch', async () => {
    const id = await doneTask()
    const token = ['sk', 'ant', 'api03', 'abcdefghijklmnopqrstuvwxyz'].join('-')
    branch(`muster/${HASH}/${id}`, { 'src/a.ts': `const key = "${token}"\n` })
    const saved = job([id])
    const got = await diff(saved.id, id)
    expect(got.patch).not.toContain(token)
    expect(got.patch).toContain('[REDACTED]')
  })

  it('runs nothing the owner repository\'s config names: no external diff, textconv or fsmonitor', async () => {
    const id = await doneTask()
    branch(`muster/${HASH}/${id}`, { 'src/a.ts': 'changed\n', '.gitattributes': '* diff=evil\n' })
    const marker = join(dir, 'ran')
    const script = join(dir, 'evil.sh')
    writeFileSync(script, `#!/bin/sh\ntouch '${marker}'\ncat "$1" 2>/dev/null\n`)
    chmodSync(script, 0o755)
    git(owner, 'config', 'diff.external', script)
    git(owner, 'config', 'diff.evil.textconv', script)
    git(owner, 'config', 'diff.evil.command', script)
    git(owner, 'config', 'core.fsmonitor', script)
    writeFileSync(join(owner, '.gitattributes'), '* diff=evil\n')
    const saved = job([id])
    const got = await diff(saved.id, id)
    expect(got.files.map((f) => f.path).sort()).toEqual(['.gitattributes', 'src/a.ts'])
    expect(got.patch).toContain('+changed')
    expect(existsSync(marker)).toBe(false)
  })

  it('diffs the branch the host recorded or works out, never one a worker names in the thread', async () => {
    const id = await doneTask()
    branch(`muster/${HASH}/${id}`, { 'src/a.ts': 'canonical\n' })
    branch(`muster/0badc0de/${id}`, { 'src/evil.ts': 'not what was reviewed\n' })
    await worker.reply({ to: id, text: `Brought in as muster/0badc0de/${id}` })
    const saved = job([id])
    const got = await diff(saved.id, id)
    expect(got.branch).toBe(`muster/${HASH}/${id}`)
    expect(got.files.map((f) => f.path)).toEqual(['src/a.ts'])
    expect(got.commands.map((c) => c.command).join('\n')).not.toContain('0badc0de')
  })

  it('takes the branch the host recorded in the job first; with no record and no host, 404', async () => {
    const id = await doneTask()
    const tip = branch(`muster/feedface/${id}`, { 'src/rec.ts': 'recorded\n' })
    branch(`muster/${HASH}/${id}`, { 'src/a.ts': 'computed\n' })
    const recorded = job([id], { branches: { [id]: { branch: `muster/feedface/${id}`, tip } } })
    expect((await diff(recorded.id, id)).files.map((f) => f.path)).toEqual(['src/rec.ts'])
    const bare = job([id], { id: `job-bare${id}-abcd` })
    rmSync(hostRecord(), { force: true })
    const response = await ask(bare.id, id)
    expect(response.status).toBe(404)
    expect(JSON.stringify(await response.json())).toContain("host hasn't seen this task's branch yet")
  })

  it('diffs the tip the host recorded, not where the branch moved since, and says it moved', async () => {
    const id = await doneTask()
    const name = `muster/${HASH}/${id}`
    const a = branch(name, { 'src/a.ts': 'recorded\n' })
    const saved = job([id], { branches: { [id]: { branch: name, tip: a } } })
    const still = await diff(saved.id, id)
    expect(still.tip).toBe(a)
    expect(still.moved).toBeUndefined()
    // The branch moves on to B after the host looked at it.
    git(owner, 'checkout', '-q', name)
    writeFileSync(join(owner, 'src', 'late.ts'), 'not reviewed\n')
    git(owner, 'add', '-A')
    git(owner, 'commit', '-q', '-m', 'later')
    const b = git(owner, 'rev-parse', 'HEAD')
    git(owner, 'checkout', '-q', 'main')
    const got = await diff(saved.id, id)
    expect(got.tip).toBe(a)
    expect(got.files.map((f) => f.path)).toEqual(['src/a.ts'])
    expect(got.commands.map((c) => c.command)).toContain(`git merge --no-ff -m 'Merge ${name}' ${a}`)
    expect(got.commands.map((c) => c.command).join('\n')).not.toContain(b)
    expect(got.moved).toBe('The branch moved since parade’s host looked at it: this shows what the host saw.')
  })

  it('redacts line by line: an unclosed BEGIN in an early file hides its key, and the later file stays visible', async () => {
    const id = await doneTask()
    const body = 'MIIEowIBAAKCAQEAexampleexampleexample'
    branch(`muster/${HASH}/${id}`, { 'a/key.txt': `-----BEGIN RSA PRIVATE KEY-----\n${body}\n${body}\n`, 'b/later.ts': 'export const visible = 1\nconst props = { key: item.id }\n' })
    const saved = job([id])
    const got = await diff(saved.id, id)
    expect(got.patch).not.toContain(body)
    expect(got.patch).toContain('+export const visible = 1')
    expect(got.patch).toContain('diff --git a/b/later.ts b/b/later.ts')
    expect(got.hidden).toBeGreaterThan(0)
    const key = got.files.find((f) => f.path === 'a/key.txt')!
    expect(key.hidden).toBeGreaterThan(0)
    expect(got.hiddenIn).toContain('a/key.txt')
  })

  it('puts the flagged paths\' hunks first in the patch, and says of each file whether it is shown', async () => {
    const id = await doneTask()
    const big = Array.from({ length: 30_000 }, (_, at) => `line ${at} ${'x'.repeat(30)}`).join('\n') + '\n'
    branch(`muster/${HASH}/${id}`, { 'a.ts': big, 'b.ts': 'after\n', 'zz/CLAUDE.md': 'steer\n' })
    const saved = job([id])
    const got = await diff(saved.id, id)
    expect(got.patch.indexOf('zz/CLAUDE.md')).toBeLessThan(got.patch.indexOf('a.ts'))
    expect(got.patch.indexOf('zz/CLAUDE.md')).toBeGreaterThanOrEqual(0)
    expect(got.files.map((f) => [f.path, f.shown])).toEqual([['zz/CLAUDE.md', 'whole'], ['a.ts', 'part'], ['b.ts', 'none']])
    const [flag, partly] = got.files
    expect(got.patch.slice(flag!.at![0], flag!.at![1])).toContain('+steer')
    expect(got.patch.slice(partly!.at![0], partly!.at![1])).toContain('+line 0 ')
    expect(got.files[2]!.at).toBeNull()
    expect(Buffer.byteLength(got.patch)).toBeLessThanOrEqual(PATCH_CAP)
  })

  it('a single line longer than the cap is cut with a marker, not dropped', async () => {
    const id = await doneTask()
    branch(`muster/${HASH}/${id}`, { 'min.js': `${'y'.repeat(PATCH_CAP + 1000)}\n` })
    const saved = job([id])
    const got = await diff(saved.id, id)
    expect(got.cut).toBe(true)
    expect(got.patch).toContain('diff --git a/min.js b/min.js')
    expect(got.patch).toContain('[line cut]')
    expect(Buffer.byteLength(got.patch)).toBeLessThanOrEqual(PATCH_CAP)
    expect(got.files[0]!.shown).toBe('part')
  })

  it('pairs each file with its own hunks by path: a space, quotes, unicode, a tab and a newline in a name', async () => {
    const id = await doneTask()
    const names = ['a b.ts', 'q"uote\'s.ts', 'ünï €.ts', 'tab\there.ts', 'new\nline.ts', 'z.ts']
    branch(`muster/${HASH}/${id}`, Object.fromEntries(names.map((name, at) => [name, `content ${at} of its own\n`])))
    const saved = job([id])
    const got = await diff(saved.id, id)
    expect(got.files.map((f) => f.path).sort()).toEqual([...names].sort())
    for (const file of got.files) {
      const at = names.indexOf(file.path)
      // Shown, it is its own hunk; never another file's under its name.
      if (file.at) expect(got.patch.slice(file.at[0], file.at[1])).toContain(`+content ${at} of its own`)
      else expect(file.shown).toBe('none')
    }
    for (const name of names) expect(got.files.find((f) => f.path === name)!.shown).toBe('whole')
  })

  it('a piece whose counts differ from the file list, or that matches no file, is not called whole', () => {
    const file = (path: string, added: number, removed: number) => ({ path, added, removed, flagged: false })
    const text = 'diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -0,0 +1 @@\n+one\ndiff --git a/stray.ts b/stray.ts\n@@ -0,0 +1 @@\n+stray\n'
    const laid = layOut([[file('a.ts', 2, 0), file('b.ts', 1, 0)]], [{ text, over: false }])
    expect(laid.files.map((f) => [f.path, f.shown])).toEqual([['a.ts', 'part'], ['b.ts', 'none']])
    expect(laid.patch).not.toContain('stray')
  })

  it('hides a key with headers in the diff up to its END, and the later file stays visible', async () => {
    const id = await doneTask()
    branch(`muster/${HASH}/${id}`, { 'a/key.pem': '-----BEGIN RSA PRIVATE KEY-----\nProc-Type: 4,ENCRYPTED\nDEK-Info: AES-128-CBC,ABCDEF\n\nMIIEowIBAAKCAQEA\n', 'b/later.ts': 'export const visible = 1\n' })
    const saved = job([id])
    const got = await diff(saved.id, id)
    for (const secret of ['Proc-Type', 'DEK-Info', 'MIIEowIBAAKCAQEA']) expect(got.patch).not.toContain(secret)
    expect(got.patch).toContain('+export const visible = 1')
  })
})

describe('reviewing the exact recorded worker commit', () => {
  async function ready() {
    const task = await doneTask()
    const name = `muster/${HASH}/${task}`
    const tip = branch(name, { 'src/a.ts': 'updated\n' })
    const saved = job([task], { branches: { [task]: { branch: name, tip } } })
    const view = await diff(saved.id, task)
    const { POST } = await import('../app/api/jobs/review/route.ts')
    const send = (change: object = {}, key = KEY) => POST(new Request('http://' + HOST + '/api/jobs/review', {
      method: 'POST', headers: { host: HOST, origin: 'http://' + HOST, cookie: 'parade_key=' + key, 'content-type': 'application/json' },
      body: JSON.stringify({ job: saved.id, task, base: view.base, tip, head: view.review!.target!.head, decision: 'merge', ...change }),
    }))
    return { task, saved, name, tip, send }
  }

  it('requires a key, refuses stale revisions, preserves discarded branches and merges only after review', async () => {
    const { send, task, saved, tip } = await ready()
    expect((await send({}, 'wrong')).status).toBe(401)
    expect((await send({ tip: base })).status).toBe(409)
    expect((await send({ head: tip })).status).toBe(409)
    expect((await send({ decision: 'discard' })).status).toBe(200)
    expect((await diff(saved.id, task)).review?.decision).toBe('discard')
    expect(git(owner, 'rev-parse', 'HEAD')).toBe(base)
    expect((await send()).status).toBe(409)
    expect((await send({ decision: 'restore' })).status).toBe(200)
    expect((await send()).status).toBe(200)
    expect(git(owner, 'rev-parse', 'HEAD')).toBe(tip)
    expect((await send()).status).toBe(409)
  })

  it('leaves dirty files and conflicting commits alone', async () => {
    const { send } = await ready()
    writeFileSync(join(owner, 'src/a.ts'), 'mine\n')
    expect((await send()).status).toBe(409)
    git(owner, 'commit', '-am', 'own work')
    const head = git(owner, 'rev-parse', 'HEAD')
    expect((await send({ head })).status).toBe(409)
    expect(git(owner, 'rev-parse', 'HEAD')).toBe(head)
    expect(git(owner, 'status', '--porcelain')).toBe('')
  })

  it('integrates a parallel independent change without losing the target', async () => {
    const { send, tip } = await ready()
    writeFileSync(join(owner, 'README.md'), 'mine\n')
    git(owner, 'commit', '-am', 'other task')
    const head = git(owner, 'rev-parse', 'HEAD')
    expect((await send({ head })).status).toBe(200)
    expect(git(owner, 'rev-parse', 'HEAD^1')).toBe(head)
    expect(git(owner, 'rev-parse', 'HEAD^2')).toBe(tip)
  })
})

import { POST as feedback } from '../app/api/jobs/feedback/route'
import { POST as chat } from '../app/api/conversation/route'
import { askIndex } from '../lib/questions'
import { conversationDB, conversation, drain, projectPrompt } from '../lib/conversation'
import { parseLines, layout } from '../lib/patch-lines'

function postJSON(path:string,data:unknown) {
  return new Request('http://'+HOST+path,{method:'POST',headers:{host:HOST,origin:'http://'+HOST,cookie:'parade_key='+KEY,'content-type':'application/json'},body:JSON.stringify(data)})
}

it('only resumes the worker for visible, current lines once',async()=>{
  const id=(await team.taskCreate({channel,text:'Review pending',for:'worker'})).task.id
  const {token}=await worker.taskClaim({id})
  await worker.taskBlock({id,token,kind:'awaiting_approval',reason:'ready for review'})
  const saved=job([id])
  const tip=branch('muster/'+HASH+'/'+id,{'update.txt':'new\n','private.txt':'token=ghp_'+'a'.repeat(36)+'\n'})
  const asked=(await askIndex(team)).asked.get(id)?.seq
  const send=(path:string,sha=tip)=>feedback(postJSON('/api/jobs/feedback',{job:saved.id,task:id,asked,base,tip:sha,notes:[{path,start:1,end:1,side:'new',text:'revise this',tip:sha}]}))
  expect((await send('update.txt',base)).status).toBe(409)
  expect((await send('private.txt')).status).toBe(400)
  expect((await team.task(id))?.state).toBe('blocked')
  const result=await send('update.txt')
  expect(result.status,await result.text()).toBe(200)
  expect((await send('update.txt')).status).toBe(409)
  expect((await team.readThread({id})).replies.filter(r=>r.text.includes('revise this'))).toHaveLength(1)
})

it('delivers edited followups in order across reconnects, isolated by thread',async()=>{
  const {id}=await team.post({channel,text:'Question'})
  const send=async(i:number,text:string,action='queue',original?:string)=>{
    const res=await chat(postJSON('/api/conversation?thread='+id,{action,text,original,id:'chat-'+String(i).padStart(36,'0')}))
    expect(res.status,await res.text()).toBe(200)
  }
  await send(1,'first')
  await send(2,'second')
  await send(3,'last')
  await send(2,'edited','edit','second')
  await send(3,'','cancel','last')
  let db=conversationDB()
  expect(conversation(db,here,id+1).items).toHaveLength(0)
  await drain(team,db)
  db.close()
  db=conversationDB()
  try{
    await drain(team,db)
    expect((await team.readThread({id})).replies.map(r=>r.text)).toEqual([expect.stringContaining('first')])
    await team.as('claude').reply({to:id,text:'answer'})
    await drain(team,db)
    await drain(team,db)
    expect((await team.readThread({id})).replies.map(r=>r.text.split(' ').pop())).toEqual(['first','answer','edited'])
  }finally{db.close()}
})

it('uses committed project text only, scoped to the branch',async()=>{
  branch('alternate',{'README.md':'another project'})
  writeFileSync(join(owner,'README.md'),'unsaved')
  expect(JSON.parse(await projectPrompt({repo:owner,base:'main'},'README.md')).excerpts).toEqual([['README.md','hello\n']])
  expect(await projectPrompt({repo:owner,base:'alternate'},'README.md')).toContain('another project')
})

it('aligns a replacement across a hunk boundary',()=>{
  const rows=layout(parseLines(['@@ -2 +7 @@','-abc','+def','@@ -21 +24 @@',' same']),true)
  expect(rows[1]?.map(l=>l?.left??l?.right)).toEqual([2,7])
  expect(rows[3]?.[1]?.right).toBe(24)
})

import {GET as taskPreview} from '../app/api/files/preview/route'
import {GET as repository} from '../app/api/repository/route'
it('limits repository browsing to published channel commits, hiding private paths and redacting tokens',async()=>{
 const id=await doneTask()
 const tip=branch('muster/'+HASH+'/'+id,{'src/index.html':'<h1>Review me</h1>', '.env':'private', 'src/example.txt':'ghp_'+'a'.repeat(36)})
 const saved=job([id])
 const source=saved.id+'-'+id
 const get=(path:string,file=false,sha=tip,ch=channel)=>repository(request('?'+new URLSearchParams({channel:ch,source,path,sha,...(file?{file:'1'}:{})})))
 const html='?'+new URLSearchParams({channel,source,path:'src/index.html',sha:tip,file:'1'})
 const rendered=await taskPreview(request(html))
 expect(rendered.headers.get('content-security-policy')).toContain('sandbox allow-scripts;')
 expect(rendered.headers.get('content-security-policy')).not.toContain('allow-same-origin')
 expect(await rendered.text()).toContain('Review me')
 expect((await taskPreview(request(html,null))).status).toBe(401)
 expect((await taskPreview(request(html.replace(tip,base)))).status).toBe(409)
 expect((await (await get('src/index.html',true)).json()).ok.text).toContain('Review me')
 expect((await (await get('src/example.txt',true)).json()).ok.hidden).toBe(true)
 expect((await (await get('')).json()).ok.entries).toContainEqual({name:'src',folder:true})
 expect((await get('.env',true)).status).toBe(404)
 expect((await get('../src/a.ts',true)).status).toBe(404)
 expect((await get('src/index.html',true,base)).status).toBe(409)
 expect((await get('src/index.html',true,tip,'another')).status).toBe(404)
 expect((await repository(request('?channel='+channel,null))).status).toBe(401)
})
