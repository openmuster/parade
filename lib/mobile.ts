import {createHash,randomBytes} from 'node:crypto'
import {mkdirSync,readFileSync,renameSync,writeFileSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {stateDir} from './activity.ts'

type Env=Record<string,string|undefined>
const file=(env:Env)=>join(stateDir(env),'mobile.json')
const digest=(s:string)=>createHash('sha256').update(s).digest('hex')
const secret=()=>randomBytes(32).toString('base64url')
type Grant={host:string;expiry:number;hash:string;active:boolean}
function read(env:Env):Grant|null{
  if(!env.PARADE_KEY||!env.PARADE_STATE)return null
  try{
    const grant:Grant=JSON.parse(readFileSync(file(env),'utf8'))
    return grant.expiry>Date.now()?grant:null
  }catch{return null}
}
export function mobile(env:Env=process.env){
  const g=read(env)
  return g?{host:g.host,active:g.active,expiry:g.expiry}:null
}
export function mobileHost(host:string|null,env:Env=process.env){
  return !!host&&host.endsWith('.ts.net')&&mobile(env)?.host===host
}
function write(g:Grant,env:Env){
  const tmp=file(env)+'.'+secret()
  writeFileSync(tmp,JSON.stringify(g),{flag:'wx',mode:0o600})
  renameSync(tmp,file(env))
}
export function link(host:string,env:Env=process.env){
  if(!env.PARADE_STATE||!env.PARADE_KEY||!/^([a-z0-9][a-z0-9-]*\.)+ts\.net$/.test(host))throw Error('Use the private Tailscale DNS name of this coordinator.')
  mkdirSync(stateDir(env),{mode:0o700,recursive:true})
  const code='pair-'+secret()
  write({host,active:false,expiry:Date.now()+120000,hash:digest(env.PARADE_KEY+code)},env)
  return 'https://'+host+'/#k='+code
}
export function disconnect(env:Env=process.env){rmSync(file(env),{force:true})}
export function session(host:string|null,code:string|undefined|null,env:Env=process.env){
  if(!code?.startsWith('phone-'))return false
  const g=read(env)
  return !!g?.active&&host===g.host&&g.hash===digest(env.PARADE_KEY+code)
}
export function redeem(host:string|null,code:string,env:Env=process.env){
  if(!code.startsWith('pair-'))return null
  const g=read(env)
  if(!g||g.active||host!==g.host||g.hash!==digest(env.PARADE_KEY+code))return null
  const consumed=file(env)+'.'+secret()
  try{renameSync(file(env),consumed)}catch{return null}
  try{
    if(JSON.parse(readFileSync(consumed,'utf8')).hash!==g.hash)return null
    const token='phone-'+secret()
    write({host,active:true,expiry:Date.now()+8*3600000,hash:digest(env.PARADE_KEY+token)},env)
    return token
  }finally{rmSync(consumed,{force:true})}
}
