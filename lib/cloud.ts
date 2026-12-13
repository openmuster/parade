import {gzipSync} from 'node:zlib'
import {join} from 'node:path'
import {existsSync,statSync,mkdirSync,readFileSync,readdirSync,renameSync,rmSync,writeFileSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {stateDir} from './activity.ts'
import {invite,machine,parseLabels,revoke} from './machines.ts'
import {installer} from './installer.ts'
import {routeFile} from './fleet-network.ts'
import {assignments} from './fleet.ts'
import {openJobs} from './jobs.ts'

type Rate={location:string;price_hourly:{gross:string}}
type Pricing={currency:string;server_types:{name:string;prices:Rate[]}[];primary_ips:{type:string;prices:Rate[]}[]}
type Server={id:number;name:string;status:string;labels:Record<string,string>}
type VM={id:string;name:string;token:string;server?:number;started:number;last:number;idle:number;hours:number;price:number;currency:string;status:string;deleting?:boolean}
export type Summary=Omit<VM,'token'>
const folder=()=>join(stateDir(),'cloud')
const file=(id:string)=>join(folder(),id+'.json')
function records():VM[]{
  if(!existsSync(folder()))return []
  return readdirSync(folder()).filter(n=>/^[a-f0-9]{16}\.json$/.test(n)).map(n=>JSON.parse(readFileSync(join(folder(),n),'utf8')))
}
export const instances=():Summary[]=>records().map(({token,...rest})=>rest)
function save(vm:VM){
  mkdirSync(folder(),{recursive:true,mode:0o700})
  const tmp=file(vm.id)+randomUUID()
  writeFileSync(tmp,JSON.stringify(vm),{mode:0o600,flag:'wx'})
  renameSync(tmp,file(vm.id))
}
async function api(token:string,path:string,method='GET',body?:unknown){
  if(!/^[a-zA-Z0-9_-]{32,128}$/.test(token))throw Error('Use a dedicated Hetzner Cloud project token.')
  const r=await fetch('https://api.hetzner.cloud/v1/'+path,{method,headers:{authorization:'Bearer '+token,'content-type':'application/json'},
    body:body?JSON.stringify(body):undefined,redirect:'error',signal:AbortSignal.timeout(20000)})
  if(!r.ok)throw Error('Hetzner returned '+r.status+'. Check the token, region and server availability.')
  return r.status===204?{}:r.json()
}
export async function estimate(b:Record<string,unknown>){
  const token=String(b.token),type=String(b.type),location=String(b.location)
  const hours=Number(b.hours),idle=Number(b.idle)
  if(!/^[a-z0-9-]+$/.test(type)||!/^\w+$/.test(location)||!Number.isInteger(hours)||hours<1||hours>168||!Number.isInteger(idle)||idle<5||idle>1440)
    throw Error('Choose a server type, location, 1–168 hours and 5–1440 idle minutes.')
  const {pricing}:{pricing:Pricing}=await api(token,'pricing')
  const rate=(rates:Rate[]|undefined)=>Number(rates?.find(p=>p.location===location)?.price_hourly.gross)
  const price=rate(pricing.server_types.find(i=>i.name===type)?.prices)+rate(pricing.primary_ips.find(i=>i.type==='ipv4')?.prices)
  if(!(price>0&&Number.isFinite(price)))throw Error('No price for this type and location. Try another combination.')
  const total=Math.ceil(price*hours*100)/100
  return {price,currency:pricing.currency,total,hours,idle,type,location}
}

// Cloud-init gets only short lived, one-use enrollment material. Agent keys are set after registration.
export function bootstrap(url:string,code:string,auth:string,path?:string){
  if(!/^tskey-auth-[a-zA-Z0-9_-]{10,180}$/.test(auth))throw Error('Enter a single-use Tailscale auth key.')
  const worker=gzipSync(installer(url,code,path)).toString('base64')
  return `#!/bin/bash
set -euo pipefail
umask 077
export DEBIAN_FRONTEND=noninteractive
apt-get update -q
apt-get install -y ca-certificates curl git docker.io xz-utils
curl -fsSL https://pkgs.tailscale.com/stable/ubuntu/noble.noarmor.gpg > /usr/share/keyrings/tailscale-archive-keyring.gpg
chmod 644 /usr/share/keyrings/tailscale-archive-keyring.gpg
curl -fsSL https://pkgs.tailscale.com/stable/ubuntu/noble.tailscale-keyring.list > /etc/apt/sources.list.d/tailscale.list
apt-get update -q
apt-get install -y tailscale
systemctl enable --now tailscaled docker
printf '%s' '${auth}' > /run/parade-join
tailscale up --auth-key=file:/run/parade-join --accept-dns --ssh=false
rm -f /run/parade-join
cd /root
case "$(uname -m)" in x86_64) arch=x64;; aarch64) arch=arm64;; *) exit 1;; esac
pkg=node-v24.23.0-linux-$arch.tar.xz
curl -fsSLO https://nodejs.org/dist/v24.23.0/$pkg
curl -fsSL https://nodejs.org/dist/v24.23.0/SHASUMS256.txt | grep "  $pkg$" | sha256sum -c -
umask 022
tar -xJf "$pkg" --strip-components=1 -C /usr/local
npm install -g @openai/codex @anthropic-ai/claude-code
useradd -m -s /bin/bash parade
usermod -aG docker parade
loginctl enable-linger parade
uid=$(id -u parade)
systemctl start user@$uid.service
printf '%s' '${worker}' | base64 -d | gzip -dc | runuser -u parade -- env HOME=/home/parade PATH=/usr/local/bin:/usr/bin:/bin XDG_RUNTIME_DIR=/run/user/$uid /bin/sh
docker pull node:24-bookworm-slim
`
}

export async function provision(b:Record<string,unknown>,path?:string){
  const q=await estimate(b)
  if(b.confirm!==true||b.currency!==q.currency||b.total!==q.total||Number(b.limit)<q.total||!Number.isFinite(Number(b.limit)))throw Error('Review the current cost and set a sufficient budget.')
  const url=readFileSync(routeFile(),'utf8')
  if(!/^https:\/\/[-a-z0-9.]+\.ts\.net:8443$/.test(url))throw Error('Set up private routing first.')
  const started=Date.now()
  const {code,id}=invite(String(b.name??''),String(b.repo),Number(b.slots),false,parseLabels(b.labels),1800000,false,started+q.hours*3600000)
  let user_data
  try{user_data=bootstrap(url,code,String(b.auth),path)}catch(e){revoke(id);throw e}
  const vm:VM={id,name:String(b.name),token:String(b.token),started,last:started,idle:q.idle,hours:q.hours,price:q.price,currency:q.currency,status:'Provisioning'}
  const release=acquire(id)
  try{
    save(vm)
    const {server}=await api(vm.token,'servers','POST',{name:'parade-'+id,server_type:q.type,location:q.location,image:'ubuntu-24.04',
      start_after_create:true,labels:{parade:id},user_data,public_net:{enable_ipv4:true,enable_ipv6:true}})
    if(!Number.isSafeInteger(server.id))throw Error('Invalid server ID')
    vm.server=server.id
    vm.status='Starting'
    save(vm)
  }catch{vm.status='Creation unconfirmed. Refresh before retrying.';save(vm)}finally{release()}
}

export function lifecycle(vm:Summary,busy:boolean,now=Date.now()){
  const deadline=vm.started+vm.hours*3600000
  if(busy)return now>=deadline-60000?'drain':'busy'
  return vm.deleting||now>=deadline-60000||now-vm.last>=vm.idle*60000?'delete':'wait'
}
// The supervisor and the web process both manage the same instance.
function acquire(id:string){
  mkdirSync(folder(),{recursive:true,mode:0o700})
  const lock=file(id)+'.lock'
  try{
    if(existsSync(lock)&&Date.now()-statSync(lock).mtimeMs>120000)rmSync(lock)
    writeFileSync(lock,String(process.pid),{mode:0o600,flag:'wx'})
    return ()=>rmSync(lock,{force:true})
  }catch{throw Error('Server operation in progress. Refresh shortly.')}
}
export async function manage(id:string,action:string,board:string){
  if(!/^[a-f0-9]{16}$/.test(id))throw Error('Invalid instance.')
  const release=acquire(id)
  try{
    const vm=records().find(v=>v.id===id)
    if(!vm)throw Error('Unknown instance.')
    await reconcile(vm,action,board)
  }finally{release()}
}
async function reconcile(vm:VM,action:string,board:string){
  const {id}=vm
  try{
    const {servers}:{servers:Server[]}=await api(vm.token,'servers?label_selector=parade%3D'+id)
    const server=servers.find(s=>s.labels.parade===id&&s.name==='parade-'+id&&Number.isSafeInteger(s.id)&&(!vm.server||vm.server===s.id))
    if(!server){
      if(servers.length)throw Error('Server identity changed. Check Hetzner Console.')
      if(vm.deleting||(Date.now()-vm.started>1800000&&action==='forget')){
        revoke(id);rmSync(file(id));return
      }
      throw Error('No matching server. Verify it in Hetzner Console.')
    }
    vm.server=server.id
    vm.status=server.status
    const device=machine(id,undefined,true)
    const busy=()=>assignments(openJobs(board)).some(t=>t.machine===id)
    const decision=lifecycle(vm,busy())
    if(!device&&Date.now()-vm.started<1800000)vm.last=Date.now()
    if(action==='delete'||action==='sweep'&&(decision==='delete'||decision==='drain')&&(device||Date.now()-vm.started>=1800000||Date.now()>=vm.started+vm.hours*3600000-60000)){
      machine(id,m=>{m.mode='drain'},true)
      if(busy()){vm.status='Draining · finish or reassign work';save(vm);return}
      vm.deleting=true
      save(vm)
      revoke(id)
      await api(vm.token,'servers/'+server.id,'DELETE')
      vm.status='Deleting'
    }else if(action==='poweron'){
      if(server.status!=='off'||vm.deleting||decision==='delete')throw Error('Check the current state and lifetime before starting.')
      await api(vm.token,'servers/'+server.id+'/actions/poweron','POST',{})
      vm.status='Starting'
    }else if(busy())vm.last=Date.now()
    save(vm)
  }catch(e){
    vm.status='Check Hetzner Console · billing may continue'
    save(vm)
    throw e
  }
}
