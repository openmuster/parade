import { choose, hash, ConflictError } from '@/lib/conflicts'
import { integrate, verifySources, ReviewError } from '@/lib/review'
import { team } from '@/lib/board'
import { refused } from '@/lib/guard'
import { jobBody, jobError } from '@/lib/job-respond'
import { jobDiff } from '@/lib/job-diff'
import { updateJob } from '@/lib/job-write'
import { boardOf, loadJob, type Job } from '@/lib/jobs'
import { ok } from '@/lib/respond'
import { approve, combine, suggest, reviewSnapshot, SwarmError } from '@/lib/swarm-review'

// Only cache diffs for exact published commits. Board state and briefs
// are read on every request. Never reuse a moved or incomplete diff.
const patches=new Map<string,Awaited<ReturnType<typeof jobDiff>>[]>()
async function sources(job: Job, verifyNow=true) {
  if (job.provider !== 'codex' || job.board !== await boardOf(team)) throw new SwarmError('No mixed swarm on this board.')
  const key=hash([job.id,job.repo,job.base,job.tasks,job.stages,job.branches])
  const cached=patches.get(key)
  const parts=await Promise.all(job.tasks.map(async ({ id },i) => {
    const branch = job.branches?.[id]?.branch
    if (!branch || !new RegExp('^muster/[0-9a-f]{8}/' + id + '$').test(branch) || (await team.task(id))?.state !== 'completed')
      throw new SwarmError('Waiting for all completed branches. Refresh to try again.')
    const brief = (await team.readThread({ id })).message.text
    return { task: id, brief, diff:cached?.[i]??await jobDiff(job,id,branch) }
  }))
  const data=combine(job,parts)
  if(cached) {
    // Resolve checks every live source inside the write lock.
    if(verifyNow) verifySources(job,data.tips)
  }
  else {
    if(patches.size>=8) patches.delete(patches.keys().next().value!)
    patches.set(key,parts.map(p=>p.diff))
  }
  return {parts,data:{...data,target:job.ref}}
}

const running = new Set<string>()

export async function POST(request: Request) {
  const no = refused(request, { keyAlways: true, write: true })
  if (no) return no
  const body = await jobBody(request, ['job', 'action', 'digest', 'conflict', 'choice', 'text'])
  if (body instanceof Response) return body
  const { job: id, action, digest } = body
  try {
    const job = typeof id === 'string' && loadJob(id)
    if (!job || typeof action!=='string' || !['load','suggest','resolve','review','approve','check','merge'].includes(action)) throw new SwarmError('Invalid mixed swarm request.')
    const {parts,data}=await sources(job,action!=='resolve')
    const review = job.swarmReview?.digest === data.digest ? job.swarmReview : undefined
    if (action === 'load') return ok({ ...data, review })
    if (digest !== data.digest) throw new SwarmError('Changes moved. Refresh the diff.')
    if (running.has(job.id)) throw new SwarmError('Review in progress. Refresh shortly.')
    running.add(job.id)
    try {
      const conflict=data.conflicts.find(c=>c.id===body.conflict)
      if(action==='suggest' || action==='resolve'){
        if(!conflict || review?.merged || job.swarmReview?.merged) throw new SwarmError('Refresh the current conflict.')
        if(action==='suggest') {
          const text=await suggest(data,conflict,job.crew?.reviewer)
          return ok({text})
        }
        const resolution=choose(conflict,body.choice,body.text)
        const resolutions=[...data.conflicts.flatMap(c=>c.resolution && c.id!==resolution.id?[c.resolution]:[]),resolution]
        const next=combine({...job,resolutions},parts)
        const updated=await updateJob(job.id,fresh=>{
          if(hash(fresh)!==hash(job) || fresh.swarmReview?.merged) throw new SwarmError('Changes moved. Refresh the diff.')
          if(next.tree) integrate(fresh,next)
          else verifySources(fresh,next.tips)
          fresh.resolutions=resolutions
          delete fresh.swarmReview
        })
        if(!updated) throw new SwarmError('Work no longer available.')
        return ok({...next,target:updated.ref})
      }
      if(data.overlap && !data.tree) throw new SwarmError('Resolve every conflict before review.')
      const result = action === 'review' && !review ? await reviewSnapshot(data,job.crew?.reviewer) : undefined
      const saved = await updateJob(job.id, async fresh => {
        if (hash(fresh)!==hash(job) || (result && (await sources(fresh)).data.digest !== digest)) throw new SwarmError('Changes moved. Refresh the diff.')
        if (result && fresh.swarmReview?.digest !== digest) {
          fresh.swarmReview = result
          if(data.overlap && result.pass) fresh.swarmReview.tree=integrate(fresh,data)
        }
        if(action==='approve' && data.overlap && integrate(fresh,data)!==fresh.swarmReview?.tree)
          throw new SwarmError('Recheck integration before approving.')
        if (action === 'approve') approve(fresh, digest)
        if (action === 'check' || action === 'merge') {
          if (!fresh.swarmReview?.pass || fresh.swarmReview.digest!==digest || fresh.swarmReview.merged) throw new SwarmError('Review the current changes first.')
          fresh.swarmReview.tree=integrate(fresh,data,action==='merge')
        }
      })
      if (!saved) throw new SwarmError('Work no longer available.')
      return ok({ ...data, review: saved.swarmReview })
    } finally { running.delete(job.id) }
  } catch (error) {
    return jobError(409, 'review', error instanceof ConflictError || error instanceof SwarmError || error instanceof ReviewError ? error.message : 'Cannot read this swarm. Check the branches and try again.')
  }
}
