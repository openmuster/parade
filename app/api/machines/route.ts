import {configure} from '@/lib/provider-setup'
import {network} from '@/lib/fleet-network'
import {estimate,provision,instances,manage} from '@/lib/cloud'
import {awake,keepAwake} from '@/lib/availability'
import {mobile,link,disconnect} from '@/lib/mobile'
import {isLocal} from '@/lib/host'
import {spawn} from 'node:child_process'
import {join} from 'node:path'
import {team} from '@/lib/board'
import {stateDir} from '@/lib/activity'
import {boardOf,openJobs} from '@/lib/jobs'
import {assignments,reassign} from '@/lib/fleet'
import {devices,invite,machine,revoke,parseLabels,pending} from '@/lib/machines'
import {archive,installer,workerPath} from '@/lib/installer'
import {refused} from '@/lib/guard'
import {ok} from '@/lib/respond'
import {jobBody,jobError} from '@/lib/job-respond'

export async function GET(req:Request){
  const no=refused(req,{keyAlways:true})
  if(no)return no
  const local=isLocal(req.headers.get('host'))
  const list=devices().map(({delivery,publicKey,...m})=>({...m,canConfigure:local&&!!publicKey,updating:!!delivery}))
  return ok({list,pending:pending(),cloud:local?instances():[],awake:process.platform==='darwin'?awake():undefined,mobile:mobile(),local:isLocal(req.headers.get('host')),tasks:assignments(openJobs(await boardOf(team)))})
}
export async function POST(req:Request){
  const no=refused(req,{keyAlways:true,write:true})
  if(no)return no
  const b=await jobBody(req,['action','name','repo','slots','id','url','job','task','labels','provider','secret','type','location','hours','idle','limit','token','auth','total','currency','confirm'])
  if(b instanceof Response)return b
  try{
    if(process.env.MUSTER_URL)throw Error('Manage workers on the coordinator.')
    const {action,id}=b
    if(['enable','disable','diagnose','estimate','provision','poweron','refresh','delete','forget','provider'].includes(String(action))){
      if(!isLocal(req.headers.get('host')))throw Error('Manage access on this Mac.')
      if(action==='enable'||action==='disable'||action==='diagnose')return ok(await network(action))
      if(action==='estimate')return ok({quote:await estimate(b)})
      if(action==='provision'){
        const route=await network('diagnose')
        if(!route.origin)throw Error('Enable private routing first.')
        await provision(b)
        return ok({notice:'Check server status below. Registration may take several minutes.'})
      }
      if(typeof id!=='string')throw Error('Select a worker.')
      if(action==='provider'){
        if(b.confirm!==true)throw Error('Confirm the destination first.')
        configure(id,b.provider,b.secret)
        return ok({notice:'Provider change queued. Check the worker status after its next poll.'})
      }
      if(action==='delete'&&b.confirm!==true)throw Error('Confirm deletion first.')
      await manage(id,String(action),await boardOf(team))
      return ok({notice:'Server status updated.'})
    }
    if(action==='mobile'||action==='disconnect'||action==='awake'||action==='sleep'){
      if(!isLocal(req.headers.get('host')))throw Error('Manage phone access from this Mac.')
      if(action==='awake'||action==='sleep'){keepAwake(action==='awake');return ok(true)}
      if(action==='mobile')return ok({link:link(String(b.url))})
      disconnect()
      return ok(true)
    }
    if(action==='update')return ok({script:archive(installer('https://update.invalid',''))})
    if(action==='local'||action==='pair'){
      const {code,id}=invite(String(b.name??''),String(b.repo??''),Number(b.slots),action==='local',parseLabels(b.labels),300000,action==='pair')
      if(action==='pair'){
        try{return ok({id,script:archive(installer(String(b.url),code))})}
        catch{revoke(id);throw Error('Check the HTTPS address and installed Muster package.')}
      }
      const dir=join(stateDir(),'workers',id)
      const url='http://127.0.0.1:'+(process.env.PARADE_PORT||process.env.PORT||'4310')
      const child=spawn(process.execPath,[workerPath()],{cwd:stateDir(),detached:true,stdio:'ignore',env:{NODE_ENV:process.env.NODE_ENV,
        ...Object.fromEntries(['HOME','USER','PATH','LANG','TMPDIR','CODEX_HOME','CLAUDE_CONFIG_DIR'].map(k=>[k,process.env[k]])),
        MUSTER_PAIR:JSON.stringify({url,code,dir})}})
      child.unref()
      return ok({id})
    }
    if(typeof id!=='string')throw Error('Choose a machine.')
    if(action==='labels'){const labels=parseLabels(b.labels);machine(id,m=>{m.labels=labels},true)}
    else if(action==='revoke')revoke(id)
    else if(action==='reassign')await reassign(team,String(b.job),Number(b.task),id)
    else if(action==='ready'||action==='paused'||action==='drain'){
      machine(id,m=>{m.mode=action},true)
    }else throw Error('Unsupported action.')
    return ok(true)
  }catch(e){return jobError(400,'machine',e instanceof Error?e.message:'Could not save machine.')}
}
