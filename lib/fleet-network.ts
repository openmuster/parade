import {setTimeout as delay} from 'node:timers/promises'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {existsSync,writeFileSync,rmSync,mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {stateDir} from './activity.ts'

const cli=['/usr/local/bin/tailscale','/opt/homebrew/bin/tailscale','/usr/bin/tailscale'].find(existsSync)
const run=async(...args:string[])=>{
  if(!cli)throw Error('Install Tailscale on the coordinator first.')
  return (await promisify(execFile)(cli,args,{timeout:10000,maxBuffer:4<<20})).stdout
}
export const routeFile=()=>join(stateDir(),'fleet-route')
const target='http://127.0.0.1:4319'
export async function network(action:string,command=run){
  let state
  try{state=JSON.parse(await command('status','--json'))}
  catch{throw Error('Open Tailscale on this Mac, sign in and retry.')}
  const host=String(state.Self?.DNSName??'').replace(/\.$/,'')
  if(state.BackendState!=='Running'||!/^[-a-z0-9.]+\.ts\.net$/.test(host))throw Error('Sign in to Tailscale on this Mac and connect it to your private network.')
  const origin='https://'+host+':8443'
  let status
  try{status=JSON.parse(await command('serve','status','--json'))??{}}
  catch{throw Error('Cannot read private routing. Check Tailscale permissions.')}
  const key=host+':8443'
  const handlers=status.Web?.[key]?.Handlers
  if(status.AllowFunnel?.[key]||((status.TCP?.['8443']||handlers)&&
    (handlers?.['/']?.Proxy!==target||Object.keys(handlers).length!==1)))
    throw Error('Port 8443 already has another route. Leave it intact and use a separate private proxy.')
  if(action==='disable'){
    if(handlers&&existsSync(routeFile()))await command('serve','--https=8443','off')
    rmSync(routeFile(),{force:true})
    return {notice:'Parade private routing disabled.'}
  }
  if(action==='enable'){
    mkdirSync(stateDir(),{recursive:true,mode:0o700})
    writeFileSync(routeFile(),origin,{mode:0o600})
    let ready=false
    for(let i=0;i<8&&!ready;i++){
      try{
        const r=await fetch(target+'/api/fleet',{method:'POST',redirect:'error',body:'{"action":"probe"}',signal:AbortSignal.timeout(1500)})
        ready=r.ok&&(await r.json()).fleet===2
      }catch{}
      if(!ready)await delay(300)
    }
    if(!ready){rmSync(routeFile(),{force:true});throw Error('Local worker gateway unavailable. Check that the Parade host is running and port 4319 is free.')}
    try{if(!handlers)await command('serve','--bg','--yes','--https=8443',target)}
    catch{rmSync(routeFile(),{force:true});throw Error('Allow HTTPS and Serve in Tailscale, then retry.')}
  }
  if(!handlers&&action!=='enable')return {notice:'Tailscale connected. Enable the private worker route to continue.'}
  if(!existsSync(routeFile()))throw Error('Enable private routing to start the worker gateway.')
  try{
    const response=await fetch(origin+'/api/fleet',{method:'POST',redirect:'error',headers:{'content-type':'application/json'},body:'{"action":"probe"}',signal:AbortSignal.timeout(6000)})
    if(response.ok&&(await response.json()).fleet===2)return {origin,notice:'Worker endpoint verified on this Mac. Connect the other machine to the same tailnet.'}
  }catch{}
  throw Error('Route configured but unreachable. Recheck after HTTPS starts or disable the route.')
}
