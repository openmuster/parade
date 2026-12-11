// Whose words in a task's thread are parade's own, for approved work (spec section 12.2 and 12.3). Every run of a job
// writes under the same profile, `worker`, so the profile says nothing about which task a run is for: one run's words
// in another task's thread are a stranger's there. The board stamps what a run's token writes with the task it was
// made for (`data.run.task` on `message.posted` and `message.edited`), from its own record of the token, and that is
// what this reads. In a task's thread, words are ours only when they are the board's, the owner's own, that task's own
// run's, or lead's (`parade-lead`) when the message is exactly one well-formed decision block for that task
// (lib/lead-block.ts). Everything else is outside: synced text, a connected agent, another principal, another task's
// run, lead's other words, and a roster agent that isn't lead (a profile named plain `lead` is no one of parade's).
// A message is ours only if its post and every edit to it were: muster
// lets a profile edit any message of that profile (so one run edits another's) and lets others edit a task's first
// message (holding the task `edited`), so who posted it says nothing of what it says now. lib/lead.ts and
// lib/supervisor.ts both ask this, and nothing else.
//
// One message is neither ours nor outside: the note `mu run --task-worktree` itself posts in the thread when a run ends,
// saying where the task's clone is. muster posts it as the worker with the owner's serve token, so it carries no run
// stamp. It is skipped only when it is under the owner's principal and the task's own worker profile, unstamped, never
// edited by anyone, and in the shape of that note for this task's branch. The check's report, which `mu run` posts the
// same way, is skipped on the same terms, as are its refusal note and its note that a run moved refs (ref names only);
// a judge's report never is.
//
// What guards this is who can write such a post, not its words. An unstamped post under the owner's principal and a
// worker profile comes from the host-started `mu run` (the agent under it holds only a run token, whose writes are
// stamped); from an agent woken on the file board, `claude` or `parade-lead`, which writes as the owner and can name any
// profile (`mu reply --as worker`); or from a full-access worker that read the owner's token, a risk full access
// already carries. muster says hiding `mu run`'s own environment from the agent "on macOS hasn't been verified". The
// shapes below only narrow what fits: free prose still fits in a diff-stat line's path, and in a check's output, which
// the repo's code (base and this task's commits) prints. If muster changes its words, the note counts as outside:
// questions go to the owner, which shows.
import { untrustedOf, type Board, type BoardEvent } from '@openmuster/muster'
import { config } from '../parade.config.ts'
import { parseLeadReply } from './lead-block.ts'
import { LEAD } from './lead-profile.ts'
import { outsideIn } from './decide.ts'

export { LEAD }

type By = { principal: string; profile: string | null }

/** The task a write's run token was made for, from the board's stamp; null for a write no run made. */
export const runTaskOf = (data: Record<string, unknown> | undefined): number | null => {
  const run = data?.run as { task?: unknown } | undefined
  return typeof run?.task === 'number' ? run.task : null
}

/**
 * Whether a write is ours in task `taskId`'s thread, given whether it was that task's own run's. Lead's is ours only
 * when its text is one well-formed decision block for this task, and nothing else: lead reads workers' words, so
 * anything else it writes (prose, a block for another task, one quoted from a worker) may be theirs.
 */
const ours = (by: By, owner: string, ownRun: boolean, text: unknown, taskId: number): boolean =>
  by.principal === 'board' ||
  (by.principal === owner && (by.profile === null || ownRun || (by.profile === LEAD && typeof text === 'string' && parseLeadReply(text, taskId) !== null)))

/**
 * What the log says of a task's thread: the messages the task's own run posted and nobody but ours edited (the set),
 * and `edited`, the messages any writer not ours for this task edited, whoever posted them.
 */
export type RunMessages = Set<number> & { readonly edited: ReadonlySet<number>; readonly notices: ReadonlySet<number> }

const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * muster's runner notice for task `taskId`, as closeTree() in node_modules/@openmuster/muster/dist/steps-B7D_A5LK.js
 * (0.3.1-alpha.20) writes it, lines 1810-1822, and main-Casb63eA.js line 4805 posts it: kept for a look (a run that
 * didn't complete), or the completed branch's head (no commits beyond the base, or its `git diff --stat` in a fence),
 * then perhaps why its clone was kept, one of the reasons removeTree() and cloneOf() give (lines 1585-1735, and LINKED
 * at line 1155). The branch is the task's own: `muster/<8 hex of the board>/<taskId>`.
 */
export function runnerNotice(taskId: number): RegExp {
  const branch = `muster/[0-9a-f]{8}/${taskId}`
  const kept = escape("The worktree of ") + branch + escape(" is kept on the runner's machine for a look: mu worktrees lists it, and mu worktrees prune removes it once the task is settled.")
  // `git diff --stat` as muster prints it, line by line: ` <path> | <n> <+->` or ` <path> | Bin <a> -> <b> bytes`, then
  // ` <n> file(s) changed[, <n> insertion(s)(+)][, <n> deletion(s)(-)]`. Only the shape: a path is any text without
  // `|`, a backtick or a line break, so a line of prose fits in it (the header says what guards this).
  const line = ' [^\\n|`]+\\| +(?:\\d+ ?\\+*-*|Bin \\d+ -> \\d+ bytes)\\n'
  const summary = ' \\d+ files? changed(?:, \\d+ insertions?\\(\\+\\))?(?:, \\d+ deletions?\\(-\\))?'
  // muster trims git's output, so the first line comes without its leading space.
  const first = line.slice(1)
  const head = `Branch ${branch}(?: has no commits beyond [^\\s:]+\\.|, from [^\\s:]+:\\n\\n\`\`\`\\n(?: ?${first})(?:${line})*${summary}\\n\`\`\`)`
  const reasons = [
    // The one reason removeTree() marks `dirty`, which closeTree() words as line 1817 does.
    "it has (?:1 uncommitted change|(?:[2-9]|[1-9]\\d+) uncommitted changes), which aren't on the branch",
    `it isn't on ${branch}, so its commits would be lost`,
    "its changes couldn't be read",
    "its branch couldn't be read",
    '1 commit is in it and not in the repository',
    '\\d+ commits are in it and not in the repository',
    "some of its files couldn't be removed",
    escape("it is a link, or isn't a folder of this user's, so muster won't make or read a task worktree through it"),
    'muster has no record of making it in this repository',
    "its git folder isn't as muster made it",
  ]
  const why = `\\n\\nIts worktree is kept on the runner's machine: (?:${reasons.join('|')})\\.`
  return new RegExp(`^(?:${kept}|${head}(?:${why})?)$`)
}

/**
 * muster's report of a command check, as checkReport() in node_modules/@openmuster/muster/dist/steps-B7D_A5LK.js
 * (0.3.1-alpha.20) writes it, lines 3698-3702, posted at line 3785: `check passed|failed (attempt <n> of <n>):
 * <reason>`, then the end of its output in a fence, in which muster turns any ``` into '''. The reasons are a command
 * check's, lines 3636-3662: `stopped`, `ran past its timeout of <n>s and was stopped`, `exited <code>`, `killed by
 * <signal>`. Not `couldn't run` (its reason is an error's message) and not a judge's. Only the shape: the output is
 * whatever the check printed, free text included (the header says what guards this).
 */
export const checkReport = /^check (?:passed|failed) \(attempt \d+ of \d+\): (?:stopped|ran past its timeout of \d+s and was stopped|exited -?\d+|killed by SIG[A-Z0-9]+)(?:\n\n```\n(?:(?!```)[\s\S])+\n```)?$/

/**
 * muster's note that it refused to start a run on the task, as note() in node_modules/@openmuster/muster/dist/
 * main-Casb63eA.js (0.3.1-alpha.20) writes it, line 2430: `mu run refused to start on this task (<reason>): <note>`,
 * with the note for its reason from NOTES, lines 2379-2389, word for word. Nothing of the agent's is in it: no run
 * started. Any other text after the reason is outside.
 */
const REFUSAL_NOTES: Record<string, string> = {
  path_relative: "PATH has a relative or empty entry, which names a folder a confined agent may write. Take those entries out of the PATH the run starts with, or run it with --bypass-permissions, which runs the agent unconfined.",
  board_folder_unsafe: "the board's folder holds what muster runs or trusts outside a confined agent's sandbox, or a path the run names can't be judged against it. Keep the board in a folder of its own: --dir <dir> or MUSTER_DIR.",
  program_in_tree: "the only copy of a program muster runs is in a folder a confined agent may write. Install it elsewhere on PATH.",
  cwd_holds_config: "the folder its agent would work in is, holds or lies inside muster's config folder, as a home folder holds it by default, or can't be judged against it. Start it from the project's own folder, or give it --cwd <project>. With --task-worktree, give its clones another folder: --worktree-root <dir>.",
  sandbox_unavailable: "this machine can't sandbox the agent as asked. Run the same mu run by hand there to see why, or run it without --sandbox.",
  worktree_root_writable: "its task worktrees would go in a folder a confined agent may write, such as the board's. Give them a folder elsewhere: --worktree-root <dir> or MUSTER_WORKTREE_ROOT.",
  commondir_unsafe: "a git folder of the repository it works in has a commondir file git would never make, or one muster can't read, so muster runs no git there. Run the same mu run by hand there to see which.",
  program_not_found: "a program the run needs, such as git, isn't on PATH. Install it on the PATH the run starts with.",
  sandbox_cwd_has_secrets: "the folder its agent would work in is the home folder, or holds a folder of secrets, which a sandbox can't open. Give it the repository's folder: --cwd <repo>.",
}
const refusalText = new Set(Object.entries(REFUSAL_NOTES).map(([reason, note]) => `mu run refused to start on this task (${reason}): ${note}`))
export const isRefusalNotice = (text: string): boolean => refusalText.has(text)

/**
 * muster's note that a run moved refs in the owner's repository, as movedReason() in node_modules/@openmuster/muster/
 * dist/steps-B7D_A5LK.js (0.3.1-alpha.20) writes it, lines 1975-1978, for the thread: up to 10 ref names, then
 * ", and <n> more". Only ref-shaped names, so no prose fits in it. (Another worktree of the same repository moving a
 * branch while a run goes is enough to post it.)
 */
const REF = 'refs/[A-Za-z0-9._/-]+'
export const movedNotice = new RegExp(`^This task's run changed refs in the repository: ${REF}(?:, ${REF}){0,9}(?:, and \\d+ more)?\\. muster changed nothing back: look at them\\.$`)

/**
 * Whether a post is taken as muster's own, for the task's run: by the owner's principal (muster writes with the owner's
 * serve token), under the task's own worker profile, unstamped, in the shape of its runner notice, its check's report,
 * its refusal note or its moved-refs note.
 */
const isNotice = (by: By, owner: string, data: Record<string, unknown> | undefined, text: unknown, taskId: number, worker: string | undefined): boolean =>
  worker !== undefined && validWorker(worker) && by.principal === owner && by.profile === worker && data?.run === undefined && typeof text === 'string' && (runnerNotice(taskId).test(text) || checkReport.test(text) || isRefusalNotice(text) || movedNotice.test(text))

/**
 * Whether one message in task `taskId`'s thread is from outside. `ownRun`: what `ownRunMessages` read, so a message
 * edited by a writer not ours is outside whoever posted it.
 */
export const outsideInTask = (said: { id: number; by: By; text?: string; untrusted?: unknown }, owner: string, ownRun: ReadonlySet<number> & { readonly edited?: ReadonlySet<number>; readonly notices?: ReadonlySet<number> }, taskId: number): boolean =>
  (said.untrusted ?? null) !== null || (ownRun.edited?.has(said.id) ?? false) || (!(ownRun.notices?.has(said.id) ?? false) && !ours(said.by, owner, ownRun.has(said.id), said.text, taskId))

/**
 * Whether one event in task `taskId`'s thread (a message posted or edited) brought words from outside. With `worker`,
 * the task's worker profile, muster's runner notice as posted is not; any edit of it is judged as any edit is here,
 * and a full read of the thread counts an edited notice as outside.
 */
export const eventOutsideInTask = (event: Pick<BoardEvent, 'by' | 'data'> & { type?: string }, owner: string, taskId: number, worker?: string): boolean =>
  untrustedOf(event as BoardEvent) !== null ||
  (!(event.type === 'message.posted' && isNotice(event.by, owner, event.data, event.data?.text, taskId, worker)) && !ours(event.by, owner, runTaskOf(event.data) === taskId, event.data?.text, taskId))

/** How many events one read of a thread's log takes. */
const PAGE = 1000

/**
 * The messages in a task's thread that the task's own run posted, and those a writer not ours edited, from the log's
 * posts and edits. A message the run posted and someone else then edited is not the run's any more.
 */
export async function ownRunMessages(team: Board, taskId: number, worker?: string): Promise<RunMessages> {
  const owner = (await team.whoami()).principal
  const posted = new Set<number>()
  const edited = new Set<number>()
  const notices = new Set<number>()
  const touched = new Set<number>()
  let after = 0
  for (;;) {
    const page = await team.events({ after, filter: { re: taskId, types: ['message.posted', 'message.edited'] }, limit: PAGE })
    for (const event of page.events) {
      const id = (event as { message?: { id?: unknown } }).message?.id ?? (event.data as { id?: unknown }).id
      if (typeof id !== 'number') continue
      if (event.type === 'message.posted' && runTaskOf(event.data) === taskId) posted.add(id)
      if (event.type === 'message.posted' && isNotice(event.by, owner, event.data, event.data.text, taskId, worker)) notices.add(id)
      if (event.type === 'message.edited') touched.add(id)
      if (event.type === 'message.edited' && eventOutsideInTask(event, owner, taskId)) edited.add(id)
    }
    after = page.cursor
    if (page.events.length < PAGE) break
  }
  for (const id of edited) posted.delete(id)
  // A notice anyone edited is no longer muster's word: it is judged as the unstamped worker post it is.
  for (const id of touched) notices.delete(id)
  return Object.assign(posted, { edited, notices })
}

/** Whether a task's thread holds words from outside, read now. When it can't be read, it does. `worker`: the task's worker profile, whose runner notice is skipped. */
export async function threadOutside(team: Board, taskId: number, owner: string, worker?: string): Promise<boolean> {
  try {
    const [{ message, replies }, ownRun] = await Promise.all([team.readThread({ id: taskId }), ownRunMessages(team, taskId, worker)])
    return [message, ...replies].filter((said) => !said.deleted).some((said) => outsideInTask(said, owner, ownRun, taskId))
  } catch {
    return true
  }
}

/**
 * Whether a job may run a task as this profile: one of `config.work.workers`, and not the profile of any agent parade
 * starts. A card naming `parade-lead` or `claude` as the worker would have a run write as that agent.
 */
export const validWorker = (profile: string): boolean => config.work.workers.includes(profile) && !config.agents.some((agent) => agent.profile === profile)

/**
 * Whether a work thread ever held words from outside, by decide's rule for lead (lib/decide.ts): its messages as they
 * are, and every post and edit in its log, so words posted and then deleted or edited away still count. Lead's
 * proposal may have been shaped by them. When it can't be read, it did.
 */
export async function workThreadOutside(team: Board, thread: number, roster: readonly string[] = config.agents.map((agent) => agent.profile)): Promise<boolean> {
  try {
    const id = `${(await team.whoami()).principal}+${LEAD}`
    const { message, replies } = await team.readThread({ id: thread })
    if (outsideIn([message, ...replies], LEAD, id, roster)) return true
    let after = 0
    for (;;) {
      const page = await team.events({ after, filter: { re: thread, types: ['message.posted', 'message.edited'] }, limit: PAGE })
      if (outsideIn(page.events.map((event) => ({ by: event.by, untrusted: untrustedOf(event), mentions: [], deleted: false })), LEAD, id, roster)) return true
      after = page.cursor
      if (page.events.length < PAGE) return false
    }
  } catch {
    return true
  }
}
