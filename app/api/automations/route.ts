import * as muster from '@openmuster/muster'
import {team} from '@/lib/board'
import {ok,failed} from '@/lib/respond'
import {refused} from '@/lib/guard'
import {jobBody,jobError} from '@/lib/job-respond'
import {rulePath,rules,saveRule,scheduleHistory} from '@/lib/automations'

const supported=()=>Reflect.has(muster,'signedSource') && !process.env.MUSTER_URL
export async function GET(req:Request){
  const no=refused(req,{keyAlways:true})
  if(no)return no
  try{
    const [{schedules},{channels},path,history]=await Promise.all([team.scheduleList(),team.channels(),rulePath(team),scheduleHistory(team)])
    return ok({history,schedules:schedules.filter(s=>!s.canceled&&s.next),channels:channels.map(c=>c.path),supported:supported(),
      rules:rules(path).map(({secret:_secret,...rule})=>rule)})
  }catch(e){return failed(e)}
}
export async function POST(req:Request){
  const no=refused(req,{keyAlways:true,write:true})
  if(no)return no
  const b=await jobBody(req,['action','id','channel','text','at','cron','tz','secret','kind','creates'])
  if(b instanceof Response)return b
  if(process.env.MUSTER_URL)return jobError(400,'remote','Manage rules on the host.')
  try{
    if(b.action==='cancel' && typeof b.id==='number')return ok(await team.scheduleCancel({id:b.id}))
    if(b.action==='schedule'||b.action==='create'){
      if(typeof b.channel!=='string'||!(await team.channels()).channels.some(c=>c.path===b.channel))throw Error('Choose an existing channel.')
      if(b.action==='schedule'){
        if(typeof b.text!=='string'||!b.text.trim()||b.text.length>4000)throw Error('Enter a scheduled message.')
        const timing=typeof b.cron==='string' && b.cron ? {cron:b.cron,tz:String(b.tz)}:{at:new Date(String(b.at)).toISOString()}
        return ok(await team.scheduleCreate({channel:b.channel,text:b.text,noSync:true,...timing}))
      }
    }
    if(!supported())throw Error('The local Muster runtime needs signed source support.')
    saveRule(await rulePath(team),b)
    return ok(true)
  }catch(e){return jobError(400,'automation',(e as Error).message)}
}
