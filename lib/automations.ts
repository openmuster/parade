import {createHash,randomUUID} from 'node:crypto'
import {mkdirSync,readFileSync,renameSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {stateDir} from './activity.ts'
import type {Board} from '@openmuster/muster'
import {boardOf} from './jobs.ts'

export type Rule = {id:string;kind:'github'|'linear'|'ci'; channel:string; creates:'task'|'message';enabled:boolean}
type Stored=Rule & {secret:string}
export async function rulePath(team:Board) {
  const name=createHash('sha256').update(await boardOf(team)).digest('hex').slice(0,20)
  return join(stateDir(),'rules-'+name+'.json')
}
export function rules(path:string):Stored[] {
  try {return JSON.parse(readFileSync(path,'utf8'))}
  catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT') return []; throw e}
}
export function saveRule(path:string,b:Record<string,unknown>) {
  let list=rules(path)
  if(b.action==='create'){
    if(!['github','linear','ci'].includes(String(b.kind)) || typeof b.kind!=='string' || typeof b.channel!=='string' ||
      !/^[a-z0-9][a-z0-9_/-]{0,127}$/.test(b.channel) || typeof b.secret!=='string' || b.secret.length<16 || b.secret.length>512 ||
      list.some(r=>r.secret===b.secret) || list.length>=20) throw Error('Use a unique signing secret of 16–512 characters. Maximum 20 rules.')
    list.push({id:'r'+randomUUID().replaceAll('-','').slice(0,16),kind:b.kind as Rule['kind'],creates:b.creates==='task'?'task':'message',channel:b.channel,enabled:true,secret:b.secret})
  }else{
    const rule=list.find(r=>r.id===b.id)
    if(!rule) throw Error('Rule no longer exists.')
    if(b.action==='delete') list=list.filter(r=>r!==rule)
    else if(b.action==='toggle') rule.enabled=!rule.enabled
    else throw Error('Unknown action.')
  }
  mkdirSync(stateDir(),{mode:0o700,recursive:true})
  const temp=path+'.'+randomUUID()
  writeFileSync(temp,JSON.stringify(list),{mode:0o600,flag:'wx'})
  renameSync(temp,path)
}

export function scheduleOutcome(event:{type:string;at:string;channel:string|null;data:unknown;message?:{id:number;deleted?:unknown}|null}) {
  const data = event.data as {schedule?:{id:number}; id?:number; why?:string}
  const posted = event.type === 'message.posted'
  const id = posted ? data.schedule?.id : data.id
  if (!id || !event.channel || !['message.posted','schedule.skipped','schedule.canceled'].includes(event.type)) return []
  const result = posted ? 'Sent' : event.type==='schedule.skipped' ? 'Missed' : data.why ? 'Delivery failed' : 'Canceled'
  return [{id,channel:event.channel,at:event.at,result,message:posted && !event.message?.deleted ? event.message?.id : undefined}]
}

export async function scheduleHistory(team:Board) {
  const through=await team.head()
  const page=await team.events({after:Math.max(0,through-1000),through,limit:1000,
    filter:{types:['message.posted','schedule.skipped','schedule.canceled']}})
  return page.events.flatMap(scheduleOutcome).reverse().slice(0,8)
}
