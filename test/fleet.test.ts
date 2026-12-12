import {it,expect} from 'vitest'
import {board} from '@openmuster/muster'
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {boardOf,loadJob,saveJob,type Job} from '../lib/jobs.ts'
import {hostRecord} from '../lib/host-record.ts'
import {invite,pair,machine,revoke} from '../lib/machines.ts'
import {download,exchange,reassign} from '../lib/fleet.ts'
import {publish} from '../lib/fleet-git.ts'
import {installer} from '../lib/installer.ts'
import {emptySeat} from '../lib/roster-plan.ts'

it('pairs once, isolates projects, fences reassignment and publishes into an untouched repository',async()=>{
 const team=board({dir:process.env.MUSTER_DIR!})
 const dir=mkdtempSync(join(tmpdir(),'fleet-'))
 const git=(...args:string[])=>execFileSync('/usr/bin/git',['-c','user.name=QA','-c','user.email=test@localhost','-c','commit.gpgsign=false',...args],{cwd:dir,encoding:'utf8'}).trim()
 try{
  git('init','-q','-b','main')
  writeFileSync(join(dir,'README.md'),'seed')
  writeFileSync(join(dir,'.env'),'private')
  git('add','-f','.')
  git('commit','-qm','base')
  const base=git('rev-parse','HEAD')
  for(const path of ['../file','.git/config','AGENTS.md','readme.md','README.md','src/.env','README.md/file']){
    expect(()=>publish(dir,base,'muster/abcdaaaa/5',[{path,text:'bad'}])).toThrow()
  }
  const here=await boardOf(team)
  writeFileSync(hostRecord(),JSON.stringify({pid:process.pid,url:'http://127.0.0.1:4314',board:here}))
  function register(repo:string){
    const {code}=invite('Device',repo,1,false)
    const key=pair(code)!
    expect(pair(code)).toBeNull()
    const worker=machine(key,m=>{m.engines=['codex'];m.seen=Date.now()})!
    return {worker,key}
  }
  const {worker,key}=register(dir), second=register(dir).worker
  const channel='fleet-test'
  await team.createChannel({path:channel})
  const {task:{id}}=await team.taskCreate({channel,text:'write file'})
  const job={id:'job-abcd-abcd',board:here,channel,repo:dir,base,tasks:[{id,worker:'worker',check:null}],access:'sandboxed',provider:'codex',timeout:'10m',budget:1,crew:{seats:[{...emptySeat(),machine:'auto'}]},closed:false} as unknown as Job
  saveJob(job)
  const poll={action:'poll',active:[]}
  const scheduled=job.crew!.seats[0]!
  scheduled.after=Date.now()+60000
  saveJob(job)
  expect(await exchange(team,worker,poll)).toEqual({keep:[]})
  delete scheduled.after
  saveJob(job)
  expect(await exchange(team,{...worker,mode:'drain'},poll)).toEqual({keep:[]})
  expect(await exchange(team,register(tmpdir()).worker,poll)).toEqual({keep:[]})
  const one=await exchange(team,worker,poll) as unknown as {task:{key:string;files:unknown[]}}
  expect(one.task.files).toEqual([{path:'README.md',text:'seed'}])
  expect(await exchange(team,second,poll)).toEqual({keep:[]})
  await reassign(team,job.id,id,second.id)
  const two=await exchange(team,second,poll) as unknown as typeof one
  const finish={action:'finish',key:one.task.key,edits:[{path:'src/ok.txt',text:'good'}]}
  await exchange(team,worker,finish)
  expect(loadJob(job.id)?.branches).toBeUndefined()
  await exchange(team,second,{...finish,key:two.task.key})
  const tip=loadJob(job.id)?.branches?.[id]?.tip
  expect(git('show',tip+':src/ok.txt')).toBe('good')
  expect(git('rev-parse','HEAD')).toBe(base)
  expect((await team.task(id))?.state).toBe('completed')
  git('rm','.env')
  git('commit','-qm','clean')
  const clean=git('rev-parse','HEAD')
  const task=(await team.taskCreate({channel,text:'verify project'})).task
  const device=machine(key,m=>{m.version=2;m.checks=true;m.seen=Date.now()})!
  const command='node --test'
  const checked={...job,id:'job-efef-efef',base:clean,tasks:[{id:task.id,worker:'worker',check:null}],
    crew:{...job.crew!,seats:[{...emptySeat(),machine:device.id,checkout:true,command,permission:'verify' as const}]}}
  saveJob(checked)
  expect(await exchange(team,worker,poll)).toEqual({keep:[]})
  const request=await exchange(team,device,poll) as unknown as typeof one
  expect(request.task).toMatchObject({command,checkout:true,files:[]})
  expect(await download(team,{...second,version:2},request.task.key)).toBeUndefined()
  const pack=await download(team,device,request.task.key)
  expect((await pack!.arrayBuffer()).byteLength).toBeGreaterThan(0)
  await exchange(team,device,{...finish,key:request.task.key,base:clean,command,exit:1,failed:'check'})
  expect(loadJob(checked.id)?.dispatch?.[task.id]?.error).toMatch(/Project check failed/)
  expect(loadJob(checked.id)?.branches).toBeUndefined()
  expect(await download(team,device,request.task.key)).toBeUndefined()
  revoke(worker.id)
  expect(machine(key)).toBeNull()
 }finally{team.close();rmSync(dir,{recursive:true,force:true})}
})
it('refuses plaintext remote addresses',()=>expect(()=>installer('http://worker.invalid','code')).toThrow(/HTTPS/))

import {link,redeem,session,disconnect} from '../lib/mobile.ts'
it('limits browser pairing to one redemption on the approved host and revokes access',()=>{
 const env={PARADE_STATE:mkdtempSync(join(tmpdir(),'phone-')),PARADE_KEY:'test-only'}
 try{
  const host='mac.example.ts.net'
  expect(()=>link('example.org',env)).toThrow()
  const code=link(host,env).split('#k=')[1]!
  expect(redeem('another.ts.net',code,env)).toBeNull()
  const token=redeem(host,code,env)!
  expect(redeem(host,code,env)).toBeNull()
  expect(session(host,token,env)).toBe(true)
  expect(session('another.ts.net',token,env)).toBe(false)
  disconnect(env)
  expect(session(host,token,env)).toBe(false)
 }finally{rmSync(env.PARADE_STATE,{recursive:true,force:true})}
})

import {readCardValue} from '../lib/job-start.ts'
it('limits direct paired work to a single sandboxed job with owner approval',()=>{
 const card={channel:'qa',questions:'owner',repo:'/tmp/example',base:'main',access:'sandboxed',hosts:[],ownerApproval:true,provider:'codex',tasks:[{text:'add example',worker:'worker',check:null}],crew:{name:'single',planner:'',reviewer:'',seats:[{...emptySeat(),machine:'auto'}]}}
 expect(readCardValue(card,'/').crew?.seats[0]?.machine).toBe('auto')
 for(const patch of [{ownerApproval:false},{access:'full'},{outside:true},{hosts:['example.org']},{tasks:[{...card.tasks[0],check:'pnpm run test'}]}]){
  expect(()=>readCardValue({...card,...patch},'/')).toThrow()
 }
})

import {archive} from '../lib/installer.ts'
it('packages a self-contained executable worker installer with valid shell syntax',()=>{
 const script=installer('https://mac.example.ts.net','temporary',import.meta.filename)
 execFileSync('/bin/sh',['-n'],{input:script})
 const gzip=Buffer.from(archive(script),'base64')
 const name='Install Muster Worker.command'
 expect(execFileSync('/usr/bin/tar',['-xOzf','-',name],{input:gzip,encoding:'utf8'})).toBe(script)
 expect(execFileSync('/usr/bin/tar',['-tvzf','-'],{input:gzip,encoding:'utf8'})).toMatch(/^-rwx/)
})

import {checkoutPack} from '../lib/fleet-git.ts'
import {projectCommand} from '../lib/roster-plan.ts'

it('exports the approved tree including binary files but no history, secrets or dirty files',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'pack-')),dest=mkdtempSync(join(tmpdir(),'receive-'))
 const git=(cwd:string,...args:string[])=>execFileSync('/usr/bin/git',['-c','user.name=QA','-c','user.email=test@localhost','-c','commit.gpgsign=false',...args],{cwd,encoding:'utf8',stdio:'pipe'}).trim()
 try{
  git(dir,'init','-q')
  writeFileSync(join(dir,'.env'),'removed')
  git(dir,'add','-f','.')
  git(dir,'commit','-qm','private')
  const old=git(dir,'rev-parse','HEAD')
  expect(()=>checkoutPack(dir,old)).toThrow()
  git(dir,'rm','.env')
  writeFileSync(join(dir,'.binary'),Buffer.alloc(300000))
  git(dir,'add','-f','.')
  git(dir,'commit','-qm','approved')
  const base=git(dir,'rev-parse','HEAD')
  writeFileSync(join(dir,'.binary'),'dirty')
  const pack=Buffer.from(await checkoutPack(dir,base).arrayBuffer())
  git(dest,'init','-q')
  execFileSync('/usr/bin/git',['index-pack','--stdin'],{cwd:dest,input:pack})
  expect(git(dest,'cat-file','-s',base+':.binary')).toBe('300000')
  expect(()=>git(dest,'cat-file','-t',old)).toThrow()
  expect(()=>publish(dir,base,'muster/abcdaaaa/5',[{path:'new',text:'change'}],[],'a'.repeat(40))).toThrow(/mismatch/)
 }finally{for(const root of [dir,dest])rmSync(root,{recursive:true,force:true})}
})
it('only accepts direct, restricted offline checks',()=>{
 for(const s of ['npm test','npm run build','node --test','node --check file.js','git diff --cached --check'])expect(projectCommand(s)).toBe(true)
 for(const s of ['npm test; id','node --check ../foo','node --test /tmp/foo','npm install','node --check'])expect(projectCommand(s)).toBe(false)
})
