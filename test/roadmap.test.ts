import {expect,it} from 'vitest'
import {execFileSync} from 'node:child_process'
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import type {Job} from '../lib/jobs.ts'
import {routeOf} from '../lib/routing.ts'
import {allocate,emptySeat,validCrew} from '../lib/roster-plan.ts'
import {changeCrew,crews} from '../lib/teams.ts'
import {runArgs} from '../lib/run-args.ts'
import {integrate} from '../lib/review.ts'
import {jobDiff} from '../lib/job-diff.ts'
import {combine} from '../lib/swarm-review.ts'
import {briefsOf,type WorkSummary} from '../lib/work-state.ts'

it('keeps final approvals with the owner even when routine questions reach lead',()=>{
  const args={job:{ownerApproval:true,questions:'lead',escalated:[]} as unknown as Job,askedAt:new Date(1).toISOString(),taskId:1,now:2}
  expect(routeOf({...args,kind:'needs_input'})).toBe('lead')
  expect(routeOf({...args,kind:'awaiting_approval'})).toBe('owner')
})
it('saves and restores role models and rejects a role without check permission',()=>{
  const dir=mkdtempSync(join(tmpdir(),'team-'))
  const env={PARADE_STATE:dir}
  try{
    const c={name:'App',planner:'sonnet',reviewer:'opus',seats:[emptySeat(),{...emptySeat(),engine:'claude' as const,model:'sonnet'}]}
    expect(validCrew(c)).toBe(true)
    changeCrew(c,undefined,env)
    const crew=allocate(crews(env)[0]!,3)
    const tasks=[1,2,3].map(id=>({id,worker:'worker',check:null}))
    const j={tasks,crew,access:'sandboxed',provider:'codex',hosts:[]} as unknown as Job
    const args={onBoard:null,outside:false,worktreeRoot:'',guard:''}
    expect(runArgs(j,tasks[1]!,args)).toContain('sonnet')
    expect(runArgs(j,tasks[2]!,args)).toContain('codex')
    expect(()=>runArgs(j,{...tasks[0]!,check:'x'},args)).toThrow()
    expect(changeCrew(null,'App',env)).toEqual([])
  }finally{rmSync(dir,{recursive:true,force:true})}
})
it('shows budget warnings and pending diffs together',()=>{
  const job={tasks:[{id:12,state:'needs',asked:3,hold:'awaiting_approval'}],spent:4,budget:5} as WorkSummary
  expect(briefsOf({jobs:[job],hostDown:false}).jobs[0]).toMatchObject({attention:1,alerts:['Budget 80% used'],pendingDiffs:[12]})
})
it('integrates real git branches only after approval and a clean, matching target',async()=>{
  const repo=mkdtempSync(join(tmpdir(),'integrate-'))
  const git=(...args:string[])=>execFileSync('/usr/bin/git',['-C',repo,'-c','user.name=Test','-c','user.email=test@example.com','-c','commit.gpgSign=false',...args],{encoding:'utf8'}).trim()
  try{
    git('init','-q','-b','main')
    git('commit','--allow-empty','-qm','base')
    const base=git('rev-parse','HEAD')
    const tasks=[1,2].map(id=>({id,check:null,worker:'worker'}))
    const job={tasks,id:'test',base,repo,ref:'main',branches:{}} as unknown as Job
    for(const {id} of tasks){
      const branch='muster/abcdef01/'+id
      git('checkout','-qb',branch,'main')
      writeFileSync(join(repo,String(id)),'test\n')
      git('add',String(id));git('commit','-qm','test')
      job.branches![id]={branch,tip:git('rev-parse','HEAD')}
    }
    git('checkout','-q','main')
    const data=combine(job,await Promise.all(tasks.map(async({id})=>({task:id,brief:'test',diff:await jobDiff(job,id,job.branches![id]!.branch)}))))
    expect(()=>integrate(job,data,true)).toThrow(/Approve/)
    const tree=integrate(job,data)
    expect(git('rev-parse','HEAD')).toBe(base)
    job.swarmReview={digest:data.digest,pass:true,approvedAt:'now',tree,findings:'ok'}
    writeFileSync(join(repo,'dirty'),'test')
    expect(()=>integrate(job,data,true)).toThrow(/local changes/)
    rmSync(join(repo,'dirty'))
    integrate(job,data,true)
    expect(git('ls-files')).toBe('1\n2')
    expect(git('rev-parse','HEAD')).toBe(job.swarmReview.merged)
    expect(()=>integrate(job,data,true)).toThrow(/target moved/)
  }finally{rmSync(repo,{recursive:true,force:true})}
})

import {scheduleOutcome} from '../lib/automations.ts'
it('distinguishes scheduled deliveries, ordinary posts and missed schedules without exposing message bodies',()=>{
  const post={type:'message.posted',channel:'qa',at:'now',message:{id:99},data:{text:'private'}}
  expect(scheduleOutcome(post)).toEqual([])
  expect(scheduleOutcome({...post,data:{...post.data,schedule:{id:1}}})).toEqual([{id:1,message:99,channel:'qa',at:'now',result:'Sent'}])
  expect(scheduleOutcome({...post,type:'schedule.skipped',data:{id:2}})[0]?.result).toBe('Missed')
})
