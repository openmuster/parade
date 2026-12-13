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

/** Prepare an integration commit without checking out any worker code. Validate each
 * resulting blob against its reviewed tip. The target must still be the reviewed base. */
// Check all live sources in one Git invocation, including writers whose
// conflicting lines were entirely replaced by the owner.
export function verifySources(job:Job,tips:string[]) {
  const refs=job.tasks.map(({id},i)=>{
    const record=job.branches?.[id]
    if(!record || record.tip!==tips[i]) throw new ReviewError('A source moved. Refresh the diff.')
    return 'refs/heads/'+record.branch
  })
  const live=git(job,'rev-parse','--revs-only','--end-of-options',...refs).split('\n')
  if(live.length!==tips.length || live.some((tip,i)=>tip!==tips[i])) throw new ReviewError('A source moved. Refresh the diff.')
}

export function integrate(job: Job, snapshot: import('./swarm-review.ts').Snapshot, merge = false) {
  const {base,digest,files,tips} = snapshot
  if(snapshot.overlap && !snapshot.tree) throw new ReviewError('Resolve every conflict before integration.')
  const verify = () => {
    const [oid,branch,...changes]=git(job,'status','--porcelain=v2','--branch','--untracked-files=normal','--ignore-submodules=none').split('\n')
    if(job.id!==snapshot.job || base!==job.base || oid!=='# branch.oid '+base || !job.ref || branch!=='# branch.head '+job.ref)
      throw new ReviewError('The target moved or is not checked out. Rebase and review again.')
    if(changes.some(line=>!line.startsWith('# '))) throw new ReviewError('Save local changes before integration.')
    verifySources(job,tips)
    for(const {id} of job.tasks){
      if(job.reviews?.[id]?.decision==='discard') throw new ReviewError('Restore discarded tasks before integration.')
    }
  }
  if(merge && (!job.swarmReview?.approvedAt || job.swarmReview.digest!==digest || !job.swarmReview.pass))
    throw new ReviewError('Approve the current combined diff first.')
  verify()
  let commit=base
  if(snapshot.tree){
    if(!merge) commit=snapshot.tree
    else {
    const parents=Array.from(new Set([base,...tips])).flatMap(tip=>['-p',tip])
    commit=git(job,'-c','user.name=Parade','-c','user.email=parade@localhost','commit-tree',snapshot.tree,...parents,'-m','Integrate '+job.id)
    }
  } else for(const tip of new Set(tips)){
    if(git(job,'merge-base',base,tip)!==base) throw new ReviewError('Task history has diverged.')
    let tree:string
    try {tree=git(job,'merge-tree','--write-tree',commit,tip)}
    catch {throw new ReviewError('Git found a conflict. The checkout is unchanged.')}
    if(!/^[a-f0-9]{40,64}$/.test(tree)) throw new ReviewError('Invalid integration tree.')
    commit=git(job,'-c','user.name=Parade','-c','user.email=parade@localhost','commit-tree',tree,'-p',commit,'-p',tip,'-m','Integrate '+job.id)
  }
  const paths=git(job,'diff','--no-ext-diff','--no-textconv','--no-renames','--name-only','-z',base,commit,'--').split('\0').filter(Boolean)
  const expected=new Map(files.map(f=>[f.path,f.contributors.length>1?snapshot.tree!:f.contributors[0]!.tip]))
  if(paths.length!==expected.size || paths.some(p=>!expected.has(p))) throw new ReviewError('The integrated file list differs from the review.')
  try {git(job,'diff','--no-ext-diff','--no-textconv','--check',base,commit,'--')}
  catch {throw new ReviewError('Whitespace or conflict markers failed verification.')}
  const groups=new Map<string,string[]>()
  for(const [path,tip] of expected){
    if(tip===snapshot.tree) continue
    const paths=groups.get(tip)??[]
    paths.push(':(literal)'+path)
    groups.set(tip,paths)
  }
  for(const [tip,paths] of groups){
    if(git(job,'diff','--no-ext-diff','--no-textconv','--name-only','-z',tip,commit,'--',...paths))
      throw new ReviewError('Integration changed a reviewed file.')
  }
  const tree=snapshot.tree&&!merge?snapshot.tree:git(job,'rev-parse',commit+'^{tree}')
  if(merge){
    if(job.swarmReview?.tree!==tree) throw new ReviewError('Run integration checks again.')
    verify()
    git(job,'merge','--ff-only','--no-edit','--no-autostash','--no-overwrite-ignore',commit)
    job.swarmReview.merged=commit
  }
  return tree
}
