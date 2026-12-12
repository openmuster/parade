// What a done task changed, for the owner to review before merging it by hand (spec section 9): its branch against
// the commit it started from, in the owner's repository, with the paths that steer later agents or the install
// (lib/guard-match.ts isGuardedName) flagged, listed first, and their hunks first in the patch, and the commands to
// merge the very commit reviewed. Nothing here merges, writes a ref or touches a working tree: git only reads, as the
// stage merge runs it (lib/stages.ts SAFE and LOCAL_ONLY on top of GIT_ENV), and never with a diff driver, textconv
// or pager the repository's config names.
//
// The patch is a worker's words: each line goes through redaction on its own, so nothing hidden reaches past its
// line (a PEM key's body lines are hidden up to its END, within its file), and how many values were hidden is said,
// with the files they are in. The patch is cut past PATCH_CAP, and each file says whether it is shown. The file list
// is read apart from the patch, so it stays whole when the patch is cut.
import { spawn } from 'node:child_process'
import { GIT, GIT_ENV, isGuardedName } from './guard-match.ts'
import { stageBranch, type Job } from './jobs.ts'
import { redact, redactLineCounted } from './redact.ts'
import { LOCAL_ONLY, SAFE, stageStart } from './stages.ts'

/** The most of a patch the page gets, in bytes. */
export const PATCH_CAP = 512 * 1024
/** The most a file list may take, in bytes, before git is stopped: far past any list a page can show. */
const LIST_CAP = 16 * 1024 * 1024
/** The most flagged paths named to git one by one to put their hunks first; past it, the patch keeps git's order. */
const FLAGGED_FIRST_MAX = 1000
/** A line longer than this that doesn't fit is cut short with LINE_CUT, rather than left out with all after it. */
const LONG_LINE = 4096
const LINE_CUT = ' … [line cut]'

/** How much of a file's hunks the patch holds. */
export type Shown = 'whole' | 'part' | 'none'
/**
 * A file the branch changes. `added` and `removed` are null for a binary file. `at`: where its part of the patch is,
 * as string offsets into `patch`, null when none of it is shown. `hidden`: values redacted in its shown part.
 */
export type FileChange = { status?: 'added' | 'modified' | 'deleted' | 'renamed'; otherPath?: string }
export type DiffFile = FileChange & { path: string; added: number | null; removed: number | null; flagged: boolean; shown: Shown; at: [number, number] | null; hidden: number }
/** A command to copy, and what it does. */
export type MergeCommand = { label: string; command: string }
/**
 * GET /api/jobs/diff. `base` and `tip`: the commits diffed, `base..tip`. `cut`: some file isn't shown whole.
 * `hidden`: values redacted in the patch, in the files `hiddenIn` names.
 */
/** `moved`: the branch's live tip isn't the one the host recorded, which is the one shown; said in these words. */
export type JobDiff = {
  preview?: boolean
  review?: { target?: { name: string; head: string; repo: string }; reason?: string; decision?: 'merge' | 'discard'; repo: string; ref?: string }
  branch: string; base: string; tip: string; files: DiffFile[]; patch: string; cut: boolean; hidden: number; hiddenIn: string[]; commands: MergeCommand[]; moved?: string }

export const MOVED = 'The branch moved since parade’s host looked at it: this shows what the host saw.'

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
const DIFF = ['diff', '--no-renames', '--no-ext-diff', '--no-textconv', '--no-color']

type Read = { code: number; out: Buffer; over: boolean; err: string }

/** Git that reads, its output kept up to `limit` bytes; past that, git is stopped and `over` says so. */
export { read as readGit }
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
export async function commitOf(repo: string, ref: string): Promise<string | null> {
  const at = await read(repo, ['rev-parse', '--verify', '--quiet', '--end-of-options', `${ref}^{commit}`], 4096)
  const out = at.out.toString('utf8').trim()
  if (at.code === 0 && /^[0-9a-f]{40,64}$/.test(out)) return out
  if (at.code === 1 && out === '') return null
  throw new Error(`git rev-parse failed in ${repo}: ${at.err.split('\n')[0]}`)
}

/** Whether `ref` is a branch name as written and a branch in the repository. */
async function isBranch(repo: string, ref: string): Promise<boolean> {
  if (ref === '' || ref.startsWith('-')) return false
  const format = await read(repo, ['check-ref-format', '--branch', ref], 4096)
  if (format.code !== 0 || format.out.toString('utf8').trim() !== ref) return false
  return (await commitOf(repo, `refs/heads/${ref}`)) !== null
}

export type Listed = { path: string; added: number | null; removed: number | null; flagged: boolean }

/** `git diff --numstat -z`: `added\tremoved\tpath\0` each, `-` for a binary file's counts. In git's order (by path). */
function listOf(out: string): Listed[] {
  const files: Listed[] = []
  for (const entry of out.split('\0')) {
    const found = /^(-|\d+)\t(-|\d+)\t([\s\S]+)$/.exec(entry)
    if (!found) continue
    const path = found[3]!
    files.push({ path, added: found[1] === '-' ? null : Number(found[1]), removed: found[2] === '-' ? null : Number(found[2]), flagged: isGuardedName(path) })
  }
  return files
}

/** A patch as git wrote it, one piece per file (a piece starts at its `diff --git` line). */
function piecesOf(text: string): string[] {
  const pieces: string[] = []
  let start = text.startsWith('diff --git ') ? 0 : -1
  let at = text.indexOf('\ndiff --git ')
  if (start < 0 && at < 0) return text === '' ? [] : [text]
  if (start < 0) start = 0
  while (at >= 0) {
    if (at + 1 > start) pieces.push(text.slice(start, at + 1))
    start = at + 1
    at = text.indexOf('\ndiff --git ', start)
  }
  pieces.push(text.slice(start))
  return pieces.filter((piece) => piece !== '')
}

/** C escapes git writes in a quoted name. */
const ESCAPES: Record<string, string> = { '\x07': '\\a', '\b': '\\b', '\t': '\\t', '\n': '\\n', '\v': '\\v', '\f': '\\f', '\r': '\\r', '"': '\\"', '\\': '\\\\' }

/**
 * The `diff --git` line git writes for `path` with core.quotePath=false: as it is, or, holding a quote, a backslash or
 * a control character, in double quotes with C escapes (octal for the rest). Matched whole, so a piece is paired with
 * its own file by name, never by where it falls.
 */
export function headerOf(path: string): string {
  if (!/["\\\x00-\x1f\x7f]/.test(path)) return `diff --git a/${path} b/${path}`
  const quote = (name: string) => `"${name.replace(/["\\\x00-\x1f\x7f]/g, (c) => ESCAPES[c] ?? `\\${c.charCodeAt(0).toString(8).padStart(3, '0')}`)}"`
  return `diff --git ${quote(`a/${path}`)} ${quote(`b/${path}`)}`
}

/** Whether a whole piece's added and removed lines are the counts the file list gives. A binary file's has none to check. */
function countsMatch(file: Listed, piece: string): boolean {
  if (file.added === null || file.removed === null) return true
  let hunks = false
  let added = 0
  let removed = 0
  for (const line of piece.split('\n')) {
    if (line.startsWith('@@')) hunks = true
    else if (hunks && line.startsWith('+')) added++
    else if (hunks && line.startsWith('-')) removed++
  }
  return added === file.added && removed === file.removed
}

const PEM_BEGIN = /-----BEGIN ([A-Z0-9 ]+)-----/
const R = '[REDACTED]'

/**
 * One patch line redacted on its own. `pem`: the label of a PEM block begun on an earlier line of this file and not yet
 * ended: its lines are hidden, the diff's mark before each kept, up to its END.
 */
function redactLine(line: string, state: { pem: string | null }): { text: string; hidden: number } {
  if (state.pem !== null) {
    if (line.startsWith('@@')) return { text: line, hidden: 0 }
    const end = `-----END ${state.pem}-----`
    const at = line.indexOf(end)
    if (at < 0) return { text: `${line.slice(0, 1)}${R}`, hidden: 0 }
    state.pem = null
    const rest = redactLineCounted(line.slice(at + end.length))
    return { text: `${line.slice(0, 1)}${R}${rest.text}`, hidden: rest.hidden }
  }
  const begun = PEM_BEGIN.exec(line)
  if (begun && !line.includes(`-----END ${begun[1]}-----`, begun.index)) state.pem = begun[1]!
  return redactLineCounted(line)
}

/** `line` cut to at most `bytes` bytes, whole characters only. */
function cutLine(line: string, bytes: number): string {
  let out = line.slice(0, bytes)
  while (Buffer.byteLength(out) > bytes) out = out.slice(0, Math.max(0, out.length - Math.ceil((Buffer.byteLength(out) - bytes) / 4) - 1))
  // Never end on half a surrogate pair.
  return /[\uD800-\uDBFF]$/.test(out) ? out.slice(0, -1) : out
}

/** Builds the patch, file by file, within PATCH_CAP. */
class Patch {
  text = ''
  left = PATCH_CAP
  hidden = 0

  /** Adds `piece` (one file's hunks; `cutShort`: git's output stopped inside it). Says how much of it went in, where, and what it hid. */
  add(piece: string | undefined, cutShort: boolean): { shown: Shown; at: [number, number] | null; hidden: number } {
    if (piece === undefined || this.left <= 0) return { shown: 'none', at: null, hidden: 0 }
    const lines = piece.split('\n')
    // A piece ends with its newline: the last "line" is empty, or, cut short by git, the part of a line it got to.
    const ragged = lines.pop()!
    const start = this.text.length
    const state = { pem: null as string | null }
    let hidden = 0
    let whole = !cutShort
    const take = (line: string, partial: boolean): boolean => {
      const done = redactLine(line, state)
      const text = partial ? `${done.text}${LINE_CUT}` : done.text
      const bytes = Buffer.byteLength(text) + 1
      if (bytes <= this.left) {
        this.text += `${text}\n`
        this.left -= bytes
        hidden += done.hidden
        return true
      }
      // A very long line (minified code, a lockfile) is cut short rather than taking the rest of the patch with it.
      if (Buffer.byteLength(line) > LONG_LINE && this.left > Buffer.byteLength(LINE_CUT) + 64) {
        this.text += `${cutLine(done.text, this.left - Buffer.byteLength(LINE_CUT) - 1)}${LINE_CUT}\n`
        this.left = 0
        hidden += done.hidden
      }
      return false
    }
    let stopped = false
    for (const line of lines) {
      if (!take(line, false)) {
        stopped = true
        break
      }
    }
    // The line git was cut short in, marked as cut.
    if (!stopped && ragged !== '') take(ragged, true)
    if (stopped || ragged !== '') whole = false
    this.hidden += hidden
    const end = this.text.length
    if (end === start) return { shown: 'none', at: null, hidden: 0 }
    return { shown: whole ? 'whole' : 'part', at: [start, end], hidden }
  }
}

/** Git's output for one group of files: its text, and whether git was stopped at the cap. Null: not read, the patch was full. */
export type Output = { text: string; over: boolean } | null

/**
 * The patch laid out from git's output, group by group (the flagged files, then the rest), each file given the piece
 * whose `diff --git` line names it. A file with no piece of its own is not shown; one whose piece doesn't hold the
 * lines the file list counts is only partly shown; a piece that names no file is left out.
 */
export function layOut(groups: Listed[][], outputs: Output[]): { files: DiffFile[]; patch: string; hidden: number } {
  const patch = new Patch()
  const files: DiffFile[] = []
  for (const [at, group] of groups.entries()) {
    const output = outputs[at] ?? null
    const pieces = output ? piecesOf(output.text) : []
    const byHeader = new Map<string, number>()
    pieces.forEach((piece, index) => {
      const header = piece.slice(0, piece.indexOf('\n') < 0 ? piece.length : piece.indexOf('\n'))
      if (!byHeader.has(header)) byHeader.set(header, index)
    })
    for (const file of group) {
      const index = byHeader.get(headerOf(file.path))
      const piece = index === undefined ? undefined : pieces[index]
      const cutShort = !!output?.over && index === pieces.length - 1
      const added = patch.add(piece, cutShort)
      if (added.shown === 'whole' && !countsMatch(file, piece!)) added.shown = 'part'
      files.push({ ...file, path: redact(file.path), ...added })
    }
  }
  return { files, patch: patch.text, hidden: patch.hidden }
}

/** The commands to merge the task by hand: onto the branch the card named, then the commit reviewed, by its sha. */
async function commandsOf(job: Job, branch: string, tip: string, stage: number): Promise<MergeCommand[]> {
  const commands: MergeCommand[] = []
  const merge = (name: string, commit: string) => `git merge --no-ff -m ${shellQuote(`Merge ${name}`)} ${commit}`
  if (job.ref && (await isBranch(job.repo, job.ref))) commands.push({ label: 'Onto the branch this work started from', command: `git switch ${shellQuote(job.ref)}` })
  const before = stage > 1 ? job.stages?.[stage - 1] : undefined
  const earlier = stage - 1 === 1 ? 'stage 1' : `stages 1–${stage - 1}`
  if (before) commands.push({ label: `First, ${earlier}, which this task grew from`, command: merge(stageBranch(job.id, stage - 1), before.tip) })
  commands.push({ label: `This task's branch, at the commit reviewed${stage > 1 ? ` (also brings in ${earlier})` : ''}`, command: merge(branch, tip) })
  const whole = job.stages?.[stage]
  if (whole) commands.push({ label: `Or all of stage ${stage}, with the stages before it`, command: merge(stageBranch(job.id, stage), whole.tip) })
  return commands
}

/**
 * The diff of task `id`'s branch (`branch`: the one the host recorded, or works out, never one a thread names)
 * against the commit its stage started from, read in the job's repository. Throws NotFound when the branch or that
 * commit isn't there.
 */
async function resolveRange(job: Job, id: number, branch: string, mode: 'review' | 'preview' = 'review', since?: string) {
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
  // The tip the host recorded for this branch is the one reviewed and merged; only with no record is the live ref read.
  const recorded = mode === 'review' && job.branches?.[id]?.branch === branch ? job.branches[id]!.tip : null
  const [live, saved, base] = await Promise.all([
    commitOf(job.repo, `refs/heads/${branch}`),
    recorded === null ? null : commitOf(job.repo, recorded),
    commitOf(job.repo, from),
  ])
  const tip = recorded === null ? live : saved
  if (tip === null) throw new NotFound(recorded === null ? `${branch} isn't in the work's repository: it may have been merged and deleted, or renamed.` : `The commit the host recorded for ${branch} isn't in the work's repository any more.`)
  const moved = recorded !== null && live !== tip
  if (base === null) throw new NotFound('The commit this task started from isn\'t in the work\'s repository any more.')
  if (since && (/^[a-f0-9]{40,64}$/.test(since) === false ||
    (await read(job.repo,['merge-base','--is-ancestor',base,since],1024)).code !== 0 ||
    (await read(job.repo,['merge-base','--is-ancestor',since,tip],1024)).code !== 0))
    throw new NotFound('The previous commit is outside this task history. Show all changes.')
  const range = `${since ?? base}..${tip}`
  return { range, moved, tip, base, stage }
}

type Mode = 'review' | 'preview'
export async function changeSummary(job: Job, id: number, branch: string, mode: Mode) {
  const { range, tip } = await resolveRange(job, id, branch, mode)
  const result = await read(job.repo, [...DIFF, '--numstat', '-z', '--end-of-options', range, '--'], LIST_CAP)
  if (result.code !== 0 || result.over) throw new NotFound('File summary unavailable.')
  return { tip, files: listOf(result.out.toString('utf8')) }
}

// Keep both sides of renames in the patch so a guarded source cannot disappear.
async function statuses(repo: string, range: string) {
  const result = await read(repo, [...DIFF, '-M', '-l200', '--name-status', '-z', '--end-of-options', range, '--'], LIST_CAP)
  const changes = new Map<string, FileChange>()
  if (result.code || result.over) return changes
  const fields = result.out.toString('utf8').split('\0')
  for (let i = 0; i < fields.length - 1;) {
    const code = fields[i++]!
    const name = fields[i++]!
    if (code.startsWith('R')) {
      const to = fields[i++]!
      changes.set(name, { status: 'deleted', otherPath: to })
      changes.set(to, { status: 'renamed', otherPath: name })
    } else changes.set(name, { status: code === 'A' ? 'added' : code === 'D' ? 'deleted' : 'modified' })
  }
  return changes
}

export async function jobDiff(job: Job, id: number, branch: string, mode: Mode = 'review', since?: string, context = 3): Promise<JobDiff> {
  const { range, moved, tip, base, stage } = await resolveRange(job, id, branch, mode, since)
  const [listed, commands, changes] = await Promise.all([
    read(job.repo, ['diff', '--numstat', '-z', '--no-renames', '--no-ext-diff', '--no-textconv', '--end-of-options', range, '--'], LIST_CAP),
    mode === 'preview' ? [] : commandsOf(job, branch, tip, stage),
    statuses(job.repo, range),
  ])
  if (listed.code !== 0 || listed.over) throw new Error(listed.over ? `the file list of ${range} is longer than parade shows` : `git diff --numstat failed: ${listed.err.split('\n')[0]}`)
  const all = listOf(listed.out.toString('utf8'))
  const flaggedFirst = all.some((file) => file.flagged) && all.filter((file) => file.flagged).length <= FLAGGED_FIRST_MAX
  const groups: Listed[][] = flaggedFirst ? [all.filter((file) => file.flagged), all.filter((file) => !file.flagged)] : [all]
  const flaggedNames = flaggedFirst ? groups[0]!.map((file) => file.path) : []
  // Git reads the flagged paths' hunks first, by name and nothing else (`literal`), then the rest without them.
  const specs: string[][] = flaggedFirst ? [flaggedNames.map((path) => `:(literal)${path}`), flaggedNames.map((path) => `:(exclude,literal)${path}`)] : [[]]
  // Each group read within the whole cap; the layout keeps the patch within it across both.
  const outputs: Output[] = []
  let read_ = 0
  for (const [at, group] of groups.entries()) {
    if (group.length === 0 || read_ >= PATCH_CAP * 2) {
      outputs.push(null)
      continue
    }
    const shown = await read(job.repo, [...DIFF, '-U' + context, '--end-of-options', range, '--', ...specs[at]!], PATCH_CAP)
    if (shown.code !== 0 && !shown.over) throw new Error(`git diff failed: ${shown.err.split('\n')[0]}`)
    read_ += shown.out.length
    outputs.push({ text: shown.out.toString('utf8'), over: shown.over })
  }
  const { files, patch, hidden } = layOut(groups, outputs)
  for (const file of files) Object.assign(file, changes.get(file.path))
  const hiddenIn = files.filter((file) => file.hidden > 0).map((file) => file.path)
  return { branch, base, tip, files, patch, cut: files.some((file) => file.shown !== 'whole'), hidden, hiddenIn, commands, ...(mode === 'preview' ? { preview: true } : {}), ...(moved ? { moved: MOVED } : {}) }
}
