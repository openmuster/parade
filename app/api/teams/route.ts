import { team } from '@/lib/board'
import { boardOf } from '@/lib/jobs'
import { workThreadOf } from '@/lib/work-thread'
import { changeCrew, crews } from '@/lib/teams'
import { refused } from '@/lib/guard'
import { jobBody, jobError } from '@/lib/job-respond'
import { ok } from '@/lib/respond'

export async function GET(request:Request) {
  const no=refused(request,{keyAlways:true})
  if(no) return no
  const id=Number(new URL(request.url).searchParams.get('thread'))
  return ok({list:crews(), selected:id ? workThreadOf(await boardOf(team),id)?.crew : undefined})
}
export async function POST(request:Request) {
  const no=refused(request,{keyAlways:true,write:true})
  if(no) return no
  const b=await jobBody(request,['crew','remove'])
  if(b instanceof Response) return b
  try {return ok(changeCrew(b.crew,b.remove))} catch {return jobError(400,'team','Check team name, instructions and model IDs.')}
}
