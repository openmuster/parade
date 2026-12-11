// What a done task changed, for the owner to review before merging it by hand (spec section 9): its branch against
// the commit it started from, in the owner's repository, with the paths that steer later agents or the install
// (lib/guard-match.ts isGuardedName) flagged and listed first, and the commands to merge it. Nothing here merges,
// writes a ref or touches a working tree: git only reads, as the stage merge runs it (lib/stages.ts SAFE and
// LOCAL_ONLY on top of GIT_ENV), and never with a diff driver, textconv or pager the repository's config names.
//
// The patch is a worker's words: it goes through redact() before the page gets it, and is cut at a line past
// PATCH_CAP. The file list is read apart from the patch, so it stays whole when the patch is cut.
import { spawn } from 'node:child_process'
import { GIT, GIT_ENV, isGuardedName } from './guard-match.ts'
import { stageBranch, type Job } from './jobs.ts'
import { redact } from './redact.ts'
import { LOCAL_ONLY, SAFE, stageStart } from './stages.ts'

/** The most of a patch the page gets, in bytes. */
export const PATCH_CAP = 512 * 1024
/** The most a file list may take, in bytes, before git is stopped: far past any list a page can show. */
const LIST_CAP = 16 * 1024 * 1024

export type DiffFile = { path: string; added: number | null; removed: number | null; flagged: boolean }
/** A command to copy, and what it does. */
export type MergeCommand = { label: string; command: string }
/**
 * GET /api/jobs/diff. `base` and `tip`: the commits diffed, `base..tip`. `added` and `removed` are null for a binary
 * file. `cut`: the patch was longer than PATCH_CAP and ends at the last whole line that fits.
 */
export type JobDiff = { branch: string; base: string; tip: string; files: DiffFile[]; patch: string; cut: boolean; commands: MergeCommand[] }

/** What a page asked for that isn't there to show: answered as 404, with these words. */
export class NotFound extends Error {}

/** A word as a POSIX shell reads it back unchanged: in single quotes, each quote in it closed, escaped and reopened. */
export const shellQuote = (word: string): string => `'${word.replace(/'/g, `'\\''`)}'`

/**
 * On top of SAFE: names as written (no octal quoting), the usual a/ b/ prefixes, the whole tree, no color, a
 * submodule as one line. A diff driver's command or textconv is refused on the command line itself (--no-ext-diff,
 * --no-textconv), which the repository's config can't undo.
 */
const READ = ['-c', 'core.quotePath=false', '-c', 'diff.noprefix=false', '-c', 'diff.mnemonicPrefix=false', '-c', 'diff.relative=false', '-c', 'diff.submodule=short', '-c', 'color.ui=false']

type Read = { code: number; out: Buffer; over: boolean; err: string }

/** Git that reads, its output kept up to `limit` bytes; past that, git is stopped and `over` says so. */
function read(repo: string, args: string[], limit: number): Promise<Read> {
  return new Promise((resolve) => {
    const child = spawn(GIT, ['--no-pager', '-C', repo, ...SAFE, ...READ, ...args], { env: { ...GIT_ENV, ...LOCAL_ONLY } as NodeJS.ProcessEnv, stdio: ['ignore', 'pipe', 'pipe'], timeout: 60_000 })
    const chunks: Buffer[] = []
    let size = 0
    let over = false
    let err = ''
    child.stdout.on('data', (chunk: Buffer) => {
      if (over) return
      chunks.push(chunk)
      size += chunk.length
      if (size > limit) {
        over = true
        child.kill('SIGKILL')
      }
    })
    child.stderr.on('data', (chunk: Buffer) => {
      if (err.length < 4096) err += chunk.toString('utf8')
    })
    child.on('error', (error) => resolve({ code: -1, out: Buffer.concat(chunks), over, err: error.message }))
    child.on('close', (code) => resolve({ code: code ?? -1, out: Buffer.concat(chunks), over, err: err.trim() }))
  })
}

/** The commit a ref names, or null when there is none; throws when git can't say. */
async function commitOf(repo: string, ref: string): Promise<string | null> {
  const at = await read(repo, ['rev-parse', '--verify', '--quiet', '--end-of-options', `${ref}^{commit}`], 4096)
  const out = at.out.toString('utf8').trim()
  if (at.code === 0 && /^[0-9a-f]{40,64}$/.test(out)) return out
  if (at.code === 1 && out === '') return null
  throw new Error(`git rev-parse failed in ${repo}: ${at.err.split('\n')[0]}`)
}

/** `text` cut to at most `cap` bytes, at the end of its last whole line that fits. */
const cutAt = (text: Buffer, cap: number): Buffer => {
  if (text.length <= cap) return text
  const end = text.lastIndexOf(0x0a, cap - 1)
  return end < 0 ? Buffer.alloc(0) : text.subarray(0, end + 1)
}

/** `git diff --numstat -z`: `added\tremoved\tpath\0` each, `-` for a binary file's counts. */
function filesOf(out: string): DiffFile[] {
  const files: DiffFile[] = []
  for (const entry of out.split('\0')) {
    const found = /^(-|\d+)\t(-|\d+)\t([\s\S]+)$/.exec(entry)
    if (!found) continue
    const path = found[3]!
    files.push({ path, added: found[1] === '-' ? null : Number(found[1]), removed: found[2] === '-' ? null : Number(found[2]), flagged: isGuardedName(path) })
  }
  // Flagged first, each group in git's order (by path).
  return [...files.filter((file) => file.flagged), ...files.filter((file) => !file.flagged)].map((file) => ({ ...file, path: redact(file.path) }))
}

/** The commands to merge the task by hand: onto the branch the card named, the task's branch, or its whole stage once merged. */
function commandsOf(job: Job, branch: string, stage: number): MergeCommand[] {
  const commands: MergeCommand[] = []
  if (job.ref) commands.push({ label: `Onto the branch this work started from`, command: `git switch ${shellQuote(job.ref)}` })
  commands.push({ label: 'This task\'s branch', command: `git merge --no-ff ${shellQuote(branch)}` })
  if (job.stages?.[stage]) commands.push({ label: `Or all of stage ${stage}, with the stages before it`, command: `git merge --no-ff ${shellQuote(stageBranch(job.id, stage))}` })
  return commands
}

/**
 * The diff of task `id`'s branch (`branch`: exactly the task's, as the work view names it) against the commit its stage
 * started from, read in the job's repository. Throws NotFound when the branch or that commit isn't there.
 */
export async function jobDiff(job: Job, id: number, branch: string): Promise<JobDiff> {
  const entry = job.tasks.find((task) => task.id === id)
  if (!entry) throw new NotFound(`#${id} isn't a task of this work.`)
  const stage = entry.stage ?? 1
  let from: string
  try {
    from = stageStart(job, stage)
  } catch {
    // A stage whose start was never recorded: the work's base is what its branches all grew from.
    from = job.base
  }
  const tip = await commitOf(job.repo, `refs/heads/${branch}`)
  if (tip === null) throw new NotFound(`${branch} isn't in the work's repository: it may have been merged and deleted, or renamed.`)
  const base = await commitOf(job.repo, from)
  if (base === null) throw new NotFound('The commit this task started from isn\'t in the work\'s repository any more.')
  const range = `${base}..${tip}`
  const listed = await read(job.repo, ['diff', '--numstat', '-z', '--no-renames', '--no-ext-diff', '--no-textconv', '--end-of-options', range, '--'], LIST_CAP)
  if (listed.code !== 0 || listed.over) throw new Error(listed.over ? `the file list of ${range} is longer than parade shows` : `git diff --numstat failed: ${listed.err.split('\n')[0]}`)
  const shown = await read(job.repo, ['diff', '--no-renames', '--no-ext-diff', '--no-textconv', '--no-color', '--end-of-options', range, '--'], PATCH_CAP)
  if (shown.code !== 0 && !shown.over) throw new Error(`git diff failed: ${shown.err.split('\n')[0]}`)
  let cut = shown.over || shown.out.length > PATCH_CAP
  let patch = redact(cutAt(shown.out, PATCH_CAP).toString('utf8'))
  // Redaction can make a line longer (`key=x` becomes `key=[REDACTED]`): cut again if it went past.
  if (Buffer.byteLength(patch) > PATCH_CAP) {
    patch = cutAt(Buffer.from(patch), PATCH_CAP).toString('utf8')
    cut = true
  }
  return { branch, base, tip, files: filesOf(listed.out.toString('utf8')), patch, cut, commands: commandsOf(job, branch, stage) }
}
