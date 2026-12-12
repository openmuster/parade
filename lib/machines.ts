import {DatabaseSync} from 'node:sqlite'
import {createHash,randomBytes} from 'node:crypto'
import {mkdirSync,realpathSync} from 'node:fs'
import {join,isAbsolute} from 'node:path'
import {stateDir} from './activity.ts'

export type Device={expires?:number;setupFailed?:boolean;labels?:string[];publicKey?:string;delivery?:{id:string;payload:string;expiry:number};version?:number;checks?:boolean;id:string;name:string;repo:string;slots:number;engines:string[];seen:number;mode:'ready'|'paused'|'drain';system?:string;cpu?:number;free?:number;local:boolean}
const hash=(s:string)=>createHash('sha256').update(s).digest('hex')
const secret=()=>randomBytes(32).toString('base64url')
function db<T>(fn:(d:DatabaseSync)=>T){
  mkdirSync(stateDir(),{recursive:true,mode:0o700})
  const d=new DatabaseSync(join(stateDir(),'machines.sqlite'))
  try{
    d.exec('PRAGMA busy_timeout=3000; CREATE TABLE IF NOT EXISTS devices(id TEXT PRIMARY KEY, credential TEXT UNIQUE, expiry INTEGER, details TEXT); BEGIN IMMEDIATE')
    const out=fn(d)
    d.exec('COMMIT')
    return out
  }finally{d.close()}
}
export const devices=()=>db(d=>d.prepare('SELECT details FROM devices WHERE expiry=0').all().map(row=>JSON.parse(String(row.details)) as Device))
export function invite(name:string,repo:string,slots:number,local:boolean,labels:string[]=[],ttl=300000,review=false,expires?:number){
  if(typeof name!=='string'||!name.trim()||name.length>48||!isAbsolute(repo)||!Number.isInteger(slots)||slots<1||slots>8)throw Error('Choose a machine name, full repository path and 1–8 slots.')
  const id=randomBytes(8).toString('hex'),code=secret()
  const details:Device={expires,labels,name:name.trim(),repo:realpathSync(repo),slots,id,engines:[],seen:0,local,mode:review?'paused':'ready'}
  db(d=>{
    d.prepare('DELETE FROM devices WHERE expiry>0 AND expiry<?').run(Date.now())
    d.prepare('INSERT INTO devices VALUES(?,?,?,?)').run(id,hash(code),Date.now()+ttl,JSON.stringify(details))
  })
  return {code,id}
}
export function pair(code:string){
  const token=secret()
  return db(d=>d.prepare('UPDATE devices SET credential=?,expiry=0 WHERE credential=? AND expiry>?').run(hash(token),hash(code),Date.now()).changes===1?token:null)
}
export function machine(value:string,change?:(m:Device)=>void,byId=false){
  return db(d=>{
    const row=d.prepare('SELECT details FROM devices WHERE expiry=0 AND '+(byId?'id':'credential')+'=?').get(byId?value:hash(value))
    if(!row)return null
    const m=JSON.parse(String(row.details)) as Device
    if(change){
      change(m)
      d.prepare('UPDATE devices SET details=? WHERE id=?').run(JSON.stringify(m),m.id)
    }
    return m
  })
}
export function revoke(id:string){db(d=>d.prepare('DELETE FROM devices WHERE id=?').run(id))}
export function compatible(m:Device,repo:string,engine:string,seat?:{after?:number;machine?:string;checkout?:boolean;command?:string}){
  if(m.expires!==undefined&&m.expires<=Math.max(Date.now(),seat?.after??0)+60000)return false
  return (!seat?.machine?.startsWith('pool-')||m.labels?.includes(seat.machine.slice(5))===true)&&(!seat?.checkout||m.version===2)&&(!seat?.command||seat.command==='git diff --cached --check'||m.checks===true)&&m.mode==='ready'&&m.seen>Date.now()-45000&&m.engines.includes(engine)&&realpathSync(repo)===m.repo
}

export function parseLabels(raw:unknown){
  const values=String(raw??'').split(',').map(s=>s.trim().toLowerCase()).filter(Boolean)
  if(values.length>8||values.some(v=>!/^([a-z0-9][a-z0-9-]{0,30})$/.test(v)))throw Error('Use up to eight comma-separated labels with letters, digits or hyphens.')
  return [...new Set(values)]
}

export function pending(){
  return db(d=>d.prepare('SELECT details,expiry FROM devices WHERE expiry>?').all(Date.now()).map(row=>{
    const {id,name}=JSON.parse(String(row.details))
    return {id,name,expiry:Number(row.expiry)}
  }))
}
