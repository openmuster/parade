// A Plan's stages (spec sections 4 and 12.4). A Plan's tasks run stage by stage: muster readies stage n+1 once every
// task of stage n has completed, which, with a task worktree, is once its branch is in the owner's repository as
// `muster/<board>/<task>`. Before stage n+1 starts, parade merges those branches into one integration branch,
// `parade/<job>/stage-<n>`, and stage n+1's tasks start from it (lib/run-args.ts `--base`).
//
// The merge happens in a scratch clone of the owner's repository under PARADE_WORKTREES, never in the owner's working
// tree, by git as the guard runs it (lib/guard-match.ts GIT and GIT_ENV: no config but the clone's own, no hooks, no
// signing). The only thing that reaches the owner's repository is the one new ref, `parade/<job>/stage-<n>`, fetched in
// from the clone with hooks off and never forced: a branch of that name already there is never changed. Nothing is
// merged into any branch the owner has.
//
// What stops a stage, so the next one doesn't start and the owner is asked: a conflict (its files), guarded files in
// the merged branch (lib/guard-match.ts: what steers later agents or the install must not reach the next stage's
// workers unreviewed), a task's branch missing, or a stage branch already in the repository that lacks one of the
// stage's branches. A stage branch already there that holds every branch of the stage is taken as it is: the owner
// may have merged it by hand after a conflict.
import { execFile } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmdirSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { GIT, GIT_ENV, isGuardedName } from './guard-match.ts'
import { stageBranch, type Job, type MergedStage } from './jobs.ts'

/** What a stage's merge came to. `held`: why it stopped, in the owner's words, for anything but a conflict or guarded files. */
export type StageMerge = MergedStage | { conflict: string[] } | { guarded: string[]; tasks: number[] } | { held: string }

/** A commit with all zeros: what update-ref takes as "this ref must not exist yet". */
const NONE = '0'.repeat(40)

/**
 * Settings for every git this runs, on top of GIT_ENV: no hooks, no signing, no maintenance, nothing run on the working
 * tree, and no transport but a local folder, so a URL rewrite in the owner repo's config can't run a program.
 */
export const SAFE = ['-c', 'protocol.allow=never', '-c', 'protocol.file.allow=always', '-c', 'protocol.ext.allow=never', '-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgSign=false', '-c', 'core.fsmonitor=false', '-c', 'gc.auto=0', '-c', 'maintenance.auto=false', '-c', 'fetch.recurseSubmodules=false']
/**
 * Only a local folder as a transport, whatever the owner repo's config allows (a `protocol.<name>.allow` there would
 * beat `protocol.allow`; this variable beats both). A URL rewrite to another transport then fails the fetch.
 */
export const LOCAL_ONLY: Record<string, string> = { GIT_ALLOW_PROTOCOL: 'file' }
/** Who parade's merge commits are by. */
const WHO = ['-c', 'user.name=parade', '-c', 'user.email=parade@localhost']

type Ran = { code: number; out: string; err: string }

const git = (cwd: string, args: string[], extra: Record<string, string> = {}): Promise<Ran> =>
  new Promise((resolve) => {
    execFile(GIT, ['-C', cwd, ...SAFE, ...WHO, ...args], { encoding: 'utf8', env: { ...GIT_ENV, ...LOCAL_ONLY, ...extra } as NodeJS.ProcessEnv, maxBuffer: 1 << 28, timeout: 120_000 }, (error, out, err) => {
      const code = error ? (typeof error.code === 'number' ? error.code : -1) : 0
      resolve({ code, out, err: err.trim() || (error ? error.message : '') })
    })
  })

/** Git that must work: its output, or an error naming what failed. */
const must = async (cwd: string, args: string[], extra?: Record<string, string>): Promise<string> => {
  const ran = await git(cwd, args, extra)
  if (ran.code !== 0) throw new Error(`git ${args[0]} failed: ${ran.err.split('\n')[0]}`)
  return ran.out.trim()
}

/** The commit a ref names, or null when there is none; throws when git can't say. */
async function commitOf(repo: string, ref: string): Promise<string | null> {
  const at = await git(repo, ['rev-parse', '--verify', '--quiet', '--end-of-options', `${ref}^{commit}`])
  if (at.code === 0) return at.out.trim()
  if (at.code === 1 && at.out.trim() === '') return null
  throw new Error(`git rev-parse failed: ${at.err.split('\n')[0]}`)
}

/** Whether `commit` is in `tip`'s history. */
async function within(repo: string, commit: string, tip: string): Promise<boolean> {
  const ran = await git(repo, ['merge-base', '--is-ancestor', commit, tip])
  if (ran.code === 0 || ran.code === 1) return ran.code === 0
  throw new Error(`git merge-base failed: ${ran.err.split('\n')[0]}`)
}

/** The guarded files `tip` changes from the job's base, by name as a disk would fold it. */
async function guardedFrom(repo: string, base: string, tip: string): Promise<string[]> {
  const names = await must(repo, ['diff', '--name-only', '--no-renames', '-z', '--end-of-options', base, tip, '--'])
  return [...new Set(names.split('\0').filter((name) => name !== '' && isGuardedName(name)))].sort()
}

/** The tasks whose own branch changes guarded files from the stage's start. */
async function guardedTasks(repo: string, start: string, tasks: { id: number }[], tips: string[]): Promise<number[]> {
  const found: number[] = []
  for (const [at, task] of tasks.entries()) if ((await guardedFrom(repo, start, tips[at]!)).length > 0) found.push(task.id)
  return found
}

/** The commit stage `stage` starts from: the job's base for stage 1, else the stage before's merged branch, as recorded. */
export function stageStart(job: Pick<Job, 'base' | 'stages'>, stage: number): string {
  if (stage <= 1) return job.base
  const before = job.stages?.[stage - 1]
  if (!before) throw new Error(`stage ${stage - 1} isn't merged, so stage ${stage} has nothing to start from`)
  return before.tip
}

/**
 * Merges the branches of stage `stage`'s tasks (`branchOf`: a task's branch, as muster names it in the owner's
 * repository) into `parade/<job>/stage-<stage>`, in a scratch clone under `root`, and brings that one branch into the
 * owner's repository at `repo`. On a conflict, guarded files, or anything held, the owner's repository is as it was.
 */
export async function mergeStage(repo: string, job: Job, stage: number, opts: { root: string; branchOf: (id: number) => string }): Promise<StageMerge> {
  const branch = stageBranch(job.id, stage)
  const start = stageStart(job, stage)
  const tasks = job.tasks.filter((task) => (task.stage ?? 1) === stage)
  if (tasks.length === 0) throw new Error(`stage ${stage} of ${job.id} has no tasks`)
  // Every task's branch, or nothing: a stage is never merged with fewer branches than it has.
  const tips: string[] = []
  const missing: string[] = []
  for (const task of tasks) {
    const tip = await commitOf(repo, `refs/heads/${opts.branchOf(task.id)}`)
    if (tip === null) missing.push(opts.branchOf(task.id))
    else tips.push(tip)
  }
  if (missing.length > 0) return { held: `stage ${stage} isn't merged: ${missing.join(', ')} ${missing.length === 1 ? "isn't" : "aren't"} in ${repo}` }
  // A stage branch already there: taken if it holds the stage's start and every branch of it, never changed.
  const there = await commitOf(repo, `refs/heads/${branch}`)
  if (there !== null) {
    for (const commit of [start, ...tips]) {
      if (!(await within(repo, commit, there))) return { held: `${branch} is in ${repo} already and doesn't hold every branch of stage ${stage}: parade doesn't change it. Merge the stage's branches into it, or delete it, then answer.` }
    }
    const guarded = await guardedFrom(repo, job.base, there)
    return guarded.length > 0 ? { guarded, tasks: await guardedTasks(repo, start, tasks, tips) } : { branch, tip: there }
  }
  /** Where the merged commit lands in the owner's repository before its branch is made: parade's own, removed after. */
  const temp = `refs/parade/merging/${job.id}/stage-${stage}`
  const dir = join(opts.root, '.parade-merges')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const scratch = mkdtempSync(join(dir, `${job.id}-stage-${stage}-`))
  try {
    // A bare clone that borrows the owner's objects: no working tree to check anything out into, and no hooks of its own.
    // From inside the scratch folder, looking for no repository around it, so no config of one reaches the clone.
    await must(scratch, ['clone', '--quiet', '--bare', '--shared', '--no-tags', '--template=', '--end-of-options', repo, '.'], { GIT_CEILING_DIRECTORIES: dirname(scratch) })
    let tip = start
    for (const [at, task] of tasks.entries()) {
      // Each task's commit, as read above: a branch moved meanwhile is the next merge's.
      const merged = await git(scratch, ['merge-tree', '--write-tree', '--name-only', '--no-messages', '-z', tip, tips[at]!])
      const [tree, ...names] = merged.out.split('\0')
      if (merged.code === 1) return { conflict: [...new Set(names.filter((name) => name !== ''))].sort() }
      if (merged.code !== 0 || !/^[0-9a-f]{40}$/.test(tree ?? '')) throw new Error(`git merge-tree failed: ${merged.err.split('\n')[0]}`)
      tip = await must(scratch, ['commit-tree', tree!, '-p', tip, '-p', tips[at]!, '-m', `parade: stage ${stage} of ${job.id}: merge ${opts.branchOf(task.id)}`])
    }
    const guarded = await guardedFrom(scratch, job.base, tip)
    if (guarded.length > 0) return { guarded, tasks: await guardedTasks(scratch, start, tasks, tips) }
    await must(scratch, ['update-ref', `refs/heads/${branch}`, tip])
    // Into the owner's repository from its side, so no hook of its runs: first to a ref of parade's own, then the
    // branch made from it only if there is none of that name (update-ref with all zeros), so none is ever moved.
    const fetched = await git(repo, ['fetch', '--quiet', '--no-tags', '--no-write-fetch-head', '--no-recurse-submodules', scratch, `+refs/heads/${branch}:${temp}`])
    if (fetched.code !== 0) throw new Error(`git fetch failed: ${fetched.err.split('\n')[0]}`)
    const made = await git(repo, ['update-ref', '-m', `parade: stage ${stage} of ${job.id}`, `refs/heads/${branch}`, tip, NONE])
    if (made.code !== 0) {
      if ((await commitOf(repo, `refs/heads/${branch}`)) !== null) return { held: `${branch} appeared in ${repo} while parade merged stage ${stage}: parade doesn't change it. Answer to look at it again.` }
      throw new Error(`git update-ref failed: ${made.err.split('\n')[0]}`)
    }
    return { branch, tip }
  } finally {
    await git(repo, ['update-ref', '-d', temp])
    rmSync(scratch, { recursive: true, force: true })
    try {
      rmdirSync(dir)
    } catch {
      // Another stage's merge is still in it.
    }
  }
}
