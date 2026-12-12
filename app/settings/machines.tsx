'use client'
import {useEffect,useState} from 'react'
import {CloudFields} from './cloud'
import type {Summary} from '@/lib/cloud'
import {Monitor,Plus} from 'lucide-react'
import {read,write} from '@/lib/client'
import {Button} from '@/components/parade/button'
import {Input} from '@keystoneui/react/input'
import {NativeSelect,NativeSelectOption as Option} from '@keystoneui/react/native-select'
import type {Device} from '@/lib/machines'
import type {assignments} from '@/lib/fleet'

const url='/api/machines'
type Data={pending?:{id:string;name:string;expiry:number}[];cloud?:Summary[];awake?:boolean;local?:boolean;mobile?:{host:string;active:boolean;expiry:number}|null;list:(Device&{canConfigure:boolean;updating:boolean})[];tasks:ReturnType<typeof assignments>}
export function Machines(){
  const [data,set]=useState<Data>({list:[],tasks:[]})
  const [status,say]=useState(''),[adding,add]=useState(false),[busy,lock]=useState(false),[location,here]=useState('remote')
  const local=location==='local'
  const [address,addressSet]=useState('')
  const [phone,show]=useState('')
  const [confirm,ask]=useState('')
  async function load(){try{set(await read<Data>(url))}catch(e){say((e as Error).message)}}
  useEffect(()=>{void load();const id=setInterval(load,5000);return ()=>clearInterval(id)},[])
  async function act(body:Record<string,unknown>){
    lock(true)
    say('')
    try{
      const r=await write<{script?:string;link?:string;origin?:string;notice?:string}>(url,body)
      if(r.notice)say(r.notice)
      if(r.origin)addressSet(r.origin)
      if(body.action==='disable')addressSet('')
      if(body.action==='mobile'||body.action==='disconnect')show(r.link??'')
      if(r.script){
        const a=document.createElement('a')
        a.href=URL.createObjectURL(new Blob([Uint8Array.from(atob(r.script),v=>v.charCodeAt(0))],{type:'application/octet-stream'}))
        a.download='Muster-Worker.tar.gz'
        a.click()
        setTimeout(()=>URL.revokeObjectURL(a.href),60000)
        say(body.action==='update'?'Extract and run the update on an idle paired machine.':'Private installer ready. Extract and run on the target within five minutes. Verify the worker identity and press Resume after registration. Use an unpaired account. Delete the installer after use.')
      }
      if(body.action==='local')say('Worker requested. Registration can take a few seconds.')
      if(body.action==='local'||body.action==='pair')add(false)
      ask('');await load()
    }catch(e){say((e as Error).message)}finally{lock(false)}
  }
  return <section id="machines" className="my-6 space-y-3 rounded-xl border bg-panel p-4 text-sm">
    <div className="flex items-center justify-between gap-2"><h2 className="text-lg font-semibold">Machines</h2>
      <Button size="sm" variant="outline" onClick={()=>add(!adding)}>{adding?'Cancel':<><Plus size={14}/>Add machine</>}</Button></div>
    <p className="text-muted-foreground">Pair workers for individual projects. Claude and Codex use their sign-in on each machine. Approvals stay here.</p>
    {adding&&<div className="space-y-3">
      <label>Location<NativeSelect value={location} onChange={e=>here(e.target.value)}>
        <Option value="remote">Another computer</Option><Option value="local">This Mac · isolated worker process</Option>
        {data.local&&<Option value="cloud">Hetzner Cloud</Option>}
      </NativeSelect></label>
      {!local&&data.local&&<div className="space-y-2 rounded-lg border p-3">
        <p>Private connection</p>
        <p className="text-xs text-muted-foreground">Sign in to Tailscale on this Mac. Enable only the worker endpoint on private HTTPS port 8443. Keep your Mac awake.</p>
        <div className="flex flex-wrap gap-2">{[['diagnose','Check connection'],['enable','Enable private route'],['disable','Disable route']].map(([action,title])=>
          <Button key={action} size="sm" disabled={busy} variant="outline" onClick={()=>act({action})}>{title}</Button>)}</div>
        {address&&<p className="text-xs break-all">{address}</p>}
      </div>}
      {location==='cloud'?<CloudFields created={message=>{say(message);add(false);void load()}}/>:<form className="grid gap-3 border-t pt-3 sm:grid-cols-2" onSubmit={e=>{e.preventDefault();void act({...Object.fromEntries(new FormData(e.currentTarget)),action:local?'local':'pair'})}}>
      <label>Labels<Input name="labels" placeholder="frontend, linux"/></label>
      <label>Machine name<Input required name="name" maxLength={48} placeholder="Studio"/></label>
      <label>Project path on coordinator<Input required name="repo" placeholder="/Users/me/dev/project"/></label>
      <label>Concurrent tasks<Input name="slots" type="number" defaultValue={1} required min={1} max={8}/></label>
      {!local&&<><label>Private HTTPS address<Input required name="url" value={address} onChange={e=>addressSet(e.target.value)} type="url" placeholder="https://your-mac.example"/></label>
      <p className="text-xs text-muted-foreground">Connect the target to the same private network. Install Node 22+, Git and the provider CLIs first. Extract and run the single-use installer within five minutes on macOS or Linux with systemd, including WSL2. Once online, open Providers to complete setup.</p></>}
      <div><Button type="submit" disabled={busy}>{local?'Start local worker':'Download private installer'}</Button></div>
    </form>}
    </div>}
    {status&&<p role="status" className="text-sm break-words">{status}</p>}
    {data.pending?.map(m=><div key={m.id} className="flex flex-wrap items-center gap-2 border-t pt-2">
      <span className="mr-auto">{m.name} · Waiting for pairing until {new Date(m.expiry).toLocaleTimeString()}</span>
      <Button size="sm" variant="ghost" onClick={()=>act({action:'revoke',id:m.id})}>Cancel invitation</Button>
    </div>)}
    {data.cloud?.map(vm=><div key={vm.id} className="space-y-2 border-t pt-3">
      <strong>{vm.name} · Hetzner {vm.server??''}</strong>
      <p className="text-xs text-muted-foreground">{vm.status} · {vm.currency} {vm.price.toFixed(5)}/h · delete after {vm.idle} min idle or {new Date(vm.started+vm.hours*3600000).toLocaleString()}</p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" disabled={busy} onClick={()=>act({action:'refresh',id:vm.id})}>Refresh server</Button>
        {vm.status==='off'&&<Button size="sm" variant="outline" disabled={busy} onClick={()=>act({action:'poweron',id:vm.id})}>Start server</Button>}
        <Button size="sm" disabled={busy} variant="destructive" onClick={()=>confirm==='delete'+vm.id?act({action:'delete',id:vm.id,confirm:true}):ask('delete'+vm.id)}>{confirm==='delete'+vm.id?'Confirm deletion of VM and disk':'Delete server'}</Button>
        {vm.status.startsWith('Check Hetzner')&&Date.now()-vm.started>1800000&&<Button size="sm" variant="ghost" onClick={()=>act({action:'forget',id:vm.id})}>Forget failed request</Button>}
      </div>
    </div>)}
    {data.list.map(m=>{
      const active=data.tasks.filter(t=>t.machine===m.id&&t.status==='Running').length
      const online=m.seen>Date.now()-45000
      return <div key={m.id} className="flex flex-wrap items-center gap-3 border-t py-3">
        <Monitor size={17}/><div className="min-w-0 flex-1 basis-48"><div className="flex items-center gap-2"><span className="font-medium break-all">{m.name}</span><span className="text-xs text-muted-foreground">{online?m.mode==='ready'?'Online':m.mode==='drain'?'Draining':'Paused':'Offline'} · {active}/{m.slots}</span></div>
        <p className="break-all text-xs text-muted-foreground">{m.local?'This Mac':m.system} · {m.version===2?m.checks?'Full checkout · Git + Node':'Full checkout · Git only':'Update worker for checkouts'} · {m.engines.join(', ')||'No providers signed in'} · {m.repo}</p>
        <details className="my-1 text-xs"><summary className="cursor-pointer">Routing · {m.labels?.join(', ')||'No labels'}</summary>
          <form className="flex gap-2 py-2" onSubmit={e=>{e.preventDefault();void act({action:'labels',id:m.id,labels:new FormData(e.currentTarget).get('labels')})}}>
            <Input name="labels" aria-label={'Labels for '+m.name} defaultValue={m.labels?.join(', ')}/><Button size="sm" type="submit" disabled={busy}>Save labels</Button>
          </form>
        </details>
        {m.canConfigure&&<details className="my-1 text-xs"><summary className="cursor-pointer">Providers · {m.updating?'Updating…':m.setupFailed?'Setup failed':'Manage keys'}</summary>
          <p className="my-2">Use a dedicated key with a spending limit. Parade encrypts it for {m.name}. The worker stores it under its user account. Leave blank to remove a supplied key. Existing CLI sign-ins may remain active.</p>
          <form className="grid gap-2 pb-2" onSubmit={e=>{e.preventDefault();const values=Object.fromEntries(new FormData(e.currentTarget));e.currentTarget.reset();void act({...values,id:m.id,action:'provider',confirm:true})}}>
            <NativeSelect name="provider" aria-label="Provider"><Option value="claude">Claude</Option><Option value="codex">Codex</Option></NativeSelect>
            <Input name="secret" type="password" autoComplete="off" aria-label="Dedicated API key" placeholder="Dedicated API key"/>
            <label><input type="checkbox" required/> Update provider credentials on {m.name}</label>
            <Button size="sm" type="submit" disabled={busy||!online||m.updating}>Apply to worker</Button>
          </form>
        </details>}
        <details className="text-xs text-muted-foreground"><summary className="cursor-pointer">Details</summary>{m.cpu} cores · {m.free} MB free · Last seen {m.seen?new Date(m.seen).toLocaleString():'never'} · {m.id}</details></div>
        {m.mode==='ready'?<><Button size="sm" variant="ghost" onClick={()=>act({action:'paused',id:m.id})}>Pause queue</Button><Button size="sm" variant="ghost" onClick={()=>act({action:'drain',id:m.id})}>Drain</Button></>:<Button size="sm" variant="outline" onClick={()=>act({action:'ready',id:m.id})}>Resume</Button>}
        <Button size="sm" variant="ghost" onClick={()=>confirm===m.id?act({action:'revoke',id:m.id}):ask(m.id)}>{confirm===m.id?'Confirm revoke':'Revoke'}</Button>
      </div>
    })}
    {data.tasks.map(t=><form key={t.job+t.id} className="flex flex-wrap items-center gap-2 border-t pt-2" onSubmit={e=>{e.preventDefault();void act({action:'reassign',job:t.job,task:t.id,id:new FormData(e.currentTarget).get('id')})}}>
      <span className="mr-auto">#{t.id} · {t.engine} · {t.status}</span><NativeSelect name="id" required aria-label={'Reassign #'+t.id}><Option value="">Choose worker</Option>{data.list.filter(m=>m.repo===t.repo&&m.engines.includes(t.engine)).map(m=><Option key={m.id} value={m.id}>{m.name}</Option>)}</NativeSelect>
      <Button type="submit" variant="outline" size="sm" disabled={busy}>Reassign</Button>
    </form>)}
    {data.list.some(m=>!m.local)&&<Button size="sm" variant="outline" onClick={()=>act({action:'update'})}>Download worker update</Button>}
    {data.local&&data.awake!==undefined&&<label className="flex items-start gap-2 border-t pt-3">
      <input type="checkbox" className="mt-1" checked={data.awake} disabled={busy} onChange={e=>act({action:e.target.checked?'awake':'sleep'})}/>
      <span>Keep this Mac awake for scheduled work<span className="block text-xs text-muted-foreground">Prevents idle sleep while the host runs. Closing the lid, logging out or shutting down can interrupt work.</span></span>
    </label>}
    {data.local&&<details className="border-t pt-3">
      <summary className="cursor-pointer font-medium">Phone access · {data.mobile?.active?'Connected':data.mobile?'Pairing':'Off'}</summary>
      <p className="my-2 text-xs text-muted-foreground">Requires a private HTTPS proxy to Parade preserving Host and Origin. Keep this Mac awake and signed in. A paired browser has owner access, including approval and launch rights, for eight hours.</p>
      {data.mobile?<><p className="break-all">{data.mobile.host} · expires {new Date(data.mobile.expiry).toLocaleString()}</p>
        {!data.mobile.active&&phone&&<Button size="sm" onClick={()=>navigator.clipboard.writeText(phone).then(()=>say('Private link copied. Open on your device within two minutes.'),()=>say('Clipboard unavailable.'))}>Copy one-time link</Button>}
        <Button size="sm" variant="ghost" onClick={()=>act({action:'disconnect'})}>Revoke phone access</Button></>:
        <form className="flex flex-wrap items-end gap-2" onSubmit={e=>{e.preventDefault();void act({action:'mobile',url:new FormData(e.currentTarget).get('host')})}}>
        <label className="min-w-0 flex-1">Private DNS name<Input required name="host" placeholder="mac.example.ts.net"/></label>
        <Button type="submit" disabled={busy}>Pair phone</Button></form>}
    </details>}

  </section>
}
