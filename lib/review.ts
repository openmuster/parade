import { execFileSync } from 'node:child_process'
import { GIT, GIT_ENV } from './guard-match.ts'
import { SAFE, LOCAL_ONLY } from './stages.ts'
import type { Job } from './jobs.ts'
import type { JobDiff } from './job-diff.ts'

export class ReviewError extends Error {}

function git(job: Job, ...args: string[]) {
  return execFileSync(GIT, ['-C', job.repo, ...SAFE, '-c', 'submodule.recurse=false', '-c', 'merge.autoStash=false', ...args], {
    env: { ...GIT_ENV, ...LOCAL_ONLY, GIT_TERMINAL_PROMPT: '0', NODE_ENV: 'production' },
    encoding: 'utf8', timeout: 15000, stdio: ['ignore', 'pipe', 'pipe'],
  }).trim()
}

export function target(job: Job) {
  if (!job.ref || job.ref.startsWith('-')) return
  try {
    if (git(job, 'symbolic-ref', 'HEAD') !== 'refs/heads/' + job.ref) return
    return { name: job.ref, head: git(job, 'rev-parse', '--verify', 'HEAD'), repo: job.repo }
  } catch { return }
}

export function unreviewable(diff: JobDiff) {
  if (diff.moved) return 'The worker branch moved. Reopen review after the host records it.'
  if (diff.cut || diff.hidden || diff.files.some(f => f.added === null || f.shown !== 'whole')) return 'Review the complete, unredacted change locally before merging.'
  if (!diff.files.length) return 'No changes to merge.'
}

// No checkout, reset, stash or conflict state. Prepare the merge as objects, then
// advance the currently checked out branch only if it can fast-forward.
export function mergeReviewed(job: Job, diff: JobDiff, head: string) {
  const why = unreviewable(diff)
  if (why) throw new ReviewError(why)
  const check = () => {
    if (target(job)?.head !== head || git(job, 'rev-parse', '--verify', 'refs/heads/' + diff.branch) !== diff.tip)
      throw new ReviewError('The target or source changed. Reopen the diff to review again.')
    if (git(job, 'status', '--porcelain', '--untracked-files=normal', '--ignore-submodules=none'))
      throw new ReviewError('The target has local changes. Save them before merging.')
  }
  check()
  const ancestor = (a: string, b: string) => git(job, 'merge-base', a, b) === a
  if (ancestor(diff.tip, head)) return head
  if (!ancestor(diff.base, diff.tip)) throw new ReviewError('The task no longer descends from the reviewed base.')
  if (!ancestor(diff.base, head) && git(job, 'rev-parse', diff.base + '^{tree}') !== git(job, 'rev-parse', head + '^{tree}'))
    throw new ReviewError('Merge the earlier stages first, then reopen this change.')
  let commit = diff.tip
  if (!ancestor(head, diff.tip)) {
    let tree: string
    try { tree = git(job, 'merge-tree', '--write-tree', head, diff.tip) }
    catch { throw new ReviewError('Git could not combine these changes cleanly. Request changes against the latest target. No files were changed.') }
    if (!/^[a-f0-9]{40,64}$/.test(tree)) throw new ReviewError('Merge preview failed.')
    commit = git(job, '-c', 'user.name=Parade', '-c', 'user.email=parade@localhost', 'commit-tree', tree, '-p', head, '-p', diff.tip, '-m', 'Merge ' + diff.branch)
  }
  check()
  git(job, 'merge', '--ff-only', '--no-edit', '--no-autostash', '--no-overwrite-ignore', commit)
  return commit
}
