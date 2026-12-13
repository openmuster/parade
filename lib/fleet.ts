import {randomUUID} from 'node:crypto'
import type {Board} from '@openmuster/muster'
import {boardOf,openJobs,taskBranch,type Job} from './jobs.ts'
import {hostUrl,hostRunsWork} from './host-record.ts'
import {updateJob} from './job-write.ts'
import {compatible,machine,type Device} from './machines.ts'
import {realpathSync} from 'node:fs'
import {checkoutPack,source,publish} from './fleet-git.ts'

export function assignments(jobs:Job[]){
  return jobs.flatMap(job=>job.tasks.flatMap(({id},index)=>{
    const seat=job.crew?.seats[index]
    if(!seat?.machine||job.branches?.[id])return []
    const d=job.dispatch?.[id]
    return [{job:job.id,id,engine:seat.engine,repo:job.repo,machine:d?.machine??seat.machine,
      status:d?.error??(d?Math.min(d.until,d.deadline)<Date.now()?'Disconnected':'Running':job.paused?'Paused':seat.after&&seat.after>Date.now()?'Scheduled':'Queued')}]
  }))
}
export async function reassign(team:Board,jobId:string,id:number,target:string){
  const board=await boardOf(team)
  const saved=await updateJob(jobId,async j=>{
    const i=j.tasks.findIndex(t=>t.id===id),s=j.crew?.seats[i],d=j.dispatch?.[id]
    const m=machine(target,undefined,true)
    if(j.board!==board||j.closed||!s?.machine||!m||!compatible(m,j.repo,s.engine,s)||j.branches?.[id]||d?.tip)throw Error('Choose a compatible worker for unfinished work.')
    if(d){
      const worker=team.as(j.tasks[i]!.worker)
      if((await team.task(id))?.state==='claimed')await worker.taskRelease({id,token:d.token})
      delete j.dispatch![id]
    }
    s.machine=m.id
  })
  if(!saved)throw Error('Job unavailable')
}

function duration(value:string){
  return Math.min(86400000,Math.max(1000,parseInt(value)*({s:1000,m:60000,h:3600000,d:86400000}[value.slice(-1)]??1000)))
}

export async function exchange(team:Board,m:Device,b:Record<string,unknown>){
  const board=await boardOf(team),url=hostUrl()
  const keep:string[]=[]
  if(!url||!hostRunsWork())throw Error('Host unavailable')
  const jobs=openJobs(board)
  let busy=0
  for(const j of jobs)for(const [raw,d] of Object.entries(j.dispatch??{})){
    const id=Number(raw)
    if(d.machine!==m.id||d.error||j.branches?.[id])continue
    if(b.action==='finish'&&b.key!==d.key)continue
    if(d.deadline<Date.now() || (d.until<Date.now() && !(Array.isArray(b.active)&&b.active.includes(d.key))))continue
    busy++
    if(b.action==='poll'&&(!Array.isArray(b.active)||!b.active.includes(d.key)))continue
    if(b.action==='poll'&&d.until-Date.now()>30000){keep.push(d.key);continue}
    await updateJob(j.id,async fresh=>{
      const a=fresh.dispatch?.[id]
      const entry=fresh.tasks.find(t=>t.id===id)
      if(!entry||!a||a.key!==d.key||a.error||a.deadline<Date.now()||fresh.closed||fresh.branches?.[id]||!machine(m.id,undefined,true))return
      const worker=team.as(entry.worker)
      try{await worker.taskRenew({id,token:a.token,lease:120})}
      catch{
        if((await team.task(id))?.state!=='ready'){a.error='Claim lost';return}
        a.token=(await worker.taskClaim({id,lease:120})).token
      }
      if(b.action==='poll'){a.until=Math.min(a.deadline,Date.now()+60000);keep.push(a.key);return}
      const branch=taskBranch(url,id)
      try{
        const seat=fresh.crew?.seats[fresh.tasks.indexOf(entry)]
        if(b.failed)throw Error()
        if(seat?.checkout&&(b.base!==fresh.base||typeof b.tree!=='string'||!/^[a-f0-9]{40}$/.test(b.tree)||
           seat.command!==b.command||seat.command&&b.exit!==0))throw Error()
        a.tip??=publish(fresh.repo,fresh.base,branch,b.edits,a.paths??[],seat?.checkout?b.tree as string:undefined)
      }catch{
        a.error=b.failed==='checkout'?'Checkout failed':b.failed==='check'?'Project check failed'+(Number.isInteger(b.exit)?' (exit '+b.exit+')':''):b.failed?'Agent failed':'Edit rejected'
        await worker.taskRelease({id,token:a.token}).catch(()=>{})
        return
      }
      await worker.taskComplete({id,token:a.token,result:'Edits received from '+m.name+' · '+a.tip.slice(0,8)+(b.command?' · Passed '+b.command:'')})
      fresh.branches={...fresh.branches,[id]:{branch,tip:a.tip}}
    })
  }
  if(b.action!=='poll'||m.mode!=='ready'||busy>=m.slots||!Array.isArray(b.active)||b.active.length>=m.slots)return {keep}
  for(const j of jobs)for(const [i,t] of j.tasks.entries()){
    const s=j.crew?.seats[i]
    if(!s?.machine||(!s.machine.startsWith('pool-')&&![m.id,'auto'].includes(s.machine))||j.closed||j.paused||j.dispatch?.[t.id]||j.branches?.[t.id]||
      (s.after??0)>Date.now()||!compatible(m,j.repo,s.engine,s))continue
    let task:unknown
    await updateJob(j.id,async fresh=>{
      const seat=fresh.crew?.seats[i],id=t.id
      if(fresh.closed||fresh.paused||fresh.dispatch?.[id]||fresh.branches?.[id]||fresh.access!=='sandboxed'||fresh.board!==board||t.check||
        !seat?.machine||seat.machine!==s.machine||(await team.task(id))?.state!=='ready')return
      const brief=(await team.readThread({id})).message.text
      const files=seat.checkout?[]:source(fresh.repo,fresh.base,brief)
      const current=machine(m.id,undefined,true)
      if(!current||!compatible(current,fresh.repo,seat.engine,seat))return
      const timeout=Math.min(duration(fresh.timeout),current.expires===undefined?Infinity:current.expires-Date.now()-60000)
      if(timeout<1000)return
      const {token}=await team.as(t.worker).taskClaim({id,lease:120})
      const key=randomUUID()
      fresh.dispatch={...fresh.dispatch,[id]:{paths:files.map(f=>f.path),key,token,machine:m.id,name:m.name,until:Date.now()+Math.min(timeout,60000),deadline:Date.now()+timeout}}
      task={key,checkout:seat.checkout,command:seat.command,engine:s.engine,model:s.model,brief,files,base:fresh.base,budget:fresh.budget,timeout}
    })
    if(task)return {keep,task}
  }
  return {keep}
}

export async function download(team:Board,m:Device,key:unknown){
  if(!hostRunsWork()||typeof key!=='string'||m.version!==2)return
  for(const job of openJobs(await boardOf(team))){
    for(const [i,t] of job.tasks.entries()){
      const a=job.dispatch?.[t.id]
      if(a?.key===key&&a.machine===m.id&&job.crew?.seats[i]?.checkout&&!a.error&&!a.tip&&
        !job.closed&&!job.branches?.[t.id]&&Math.min(a.deadline,a.until)>Date.now()&&realpathSync(job.repo)===m.repo)
        return checkoutPack(m.repo,job.base)
    }
  }
}
