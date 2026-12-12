'use client'
import {useState,useEffect} from 'react'
import {read,write} from '@/lib/client'
import {Button} from '@/components/parade/button'
import {Input} from '@keystoneui/react/input'
import {NativeSelect,NativeSelectOption as Option} from '@keystoneui/react/native-select'
import type {Rule} from '@/lib/automations'

type Data={history:{id:number;channel:string;at:string;result:string;message?:number}[];rules:Rule[];supported:boolean;channels:string[];schedules:{id:number;next:string;channel:string;text:string;cron?:string}[]}
const url='/api/automations'
export function Automations(){
  const [data,set]=useState<Data>()
  const [mode,pick]=useState('once')
  const [busy,lock]=useState(false)
  const [status,say]=useState('')
  const [confirm,ask]=useState<string>()
  const timezone=Intl.DateTimeFormat().resolvedOptions().timeZone
  const schedule=mode==='once'||mode==='cron'
  async function refresh(){
    try{set(await read<Data>(url))}catch(e){say((e as Error).message)}
  }
  useEffect(()=>{void refresh()},[])
  async function act(body:object,form?:HTMLFormElement){
    lock(true)
    try{
      await write(url,body)
      if(form) {form.reset();pick('once')}
      ask(undefined)
      say('Saved.')
      await refresh()
    }catch(e){say((e as Error).message)}finally{lock(false)}
  }
  const remove=(id:string|number,action:string)=>confirm===String(id)?
    <><Button size="sm" disabled={busy} onClick={()=>act({action,id})}>Confirm removal</Button><Button size="sm" variant="ghost" onClick={()=>ask(undefined)}>Keep</Button></>:
    <Button size="sm" variant="ghost" onClick={()=>ask(String(id))}>Remove</Button>
  return <section id="automations" className="my-6 space-y-3 rounded-xl border bg-panel p-4 text-sm">
    <div className="flex items-center justify-between"><h2 className="text-lg font-semibold">Automations</h2><Button variant="ghost" size="sm" onClick={refresh}>Refresh rules</Button></div>
    {data && <>
      {data.schedules.map(s=><div className="flex flex-wrap items-center gap-2 border-t py-2" key={s.id}>
        <div className="min-w-0 flex-1"><p className="truncate">#{s.channel} · {s.text}</p><p className="text-xs text-muted-foreground">{s.cron||'Once'} · {new Date(s.next).toLocaleString()}</p></div>
        {remove(s.id,'cancel')}
      </div>)}
      {data.history.length>0&&<details className="text-xs text-muted-foreground">
        <summary className="cursor-pointer py-2">Recent deliveries · {data.history.length}</summary>
        {data.history.map(h=><p key={h.id+h.at} className="break-all py-1">
          {h.result} · #{h.channel} · {new Date(h.at).toLocaleString()}
          {h.message&&<a className="ml-2 underline" href={`/?c=${encodeURIComponent(h.channel)}&t=${h.message}`}>Open message</a>}
        </p>)}
      </details>}
      {data.rules.map(r=><div key={r.id} className="flex flex-wrap items-center gap-2 border-t py-2">
        <div className="min-w-0 flex-1">{r.kind} → #{r.channel} · {r.creates}
          <code className="block break-all text-xs text-muted-foreground">http://127.0.0.1:4315/events/{r.id}</code>
        </div><Button variant="outline" size="sm" disabled={busy} onClick={()=>act({action:'toggle',id:r.id})}>{r.enabled?'Pause':'Resume'}</Button>{remove(r.id,'delete')}
      </div>)}
      <form className="grid gap-3 border-t pt-3 sm:grid-cols-2" onSubmit={e=>{
        e.preventDefault()
        const form=e.currentTarget
        const fields=Object.fromEntries(new FormData(form))
        if(mode==='once')fields.at=new Date(String(fields.at)).toISOString()
        void act({...fields,action:schedule?'schedule':'create',tz:timezone,kind:mode},form)
      }}>
        <label>Trigger<NativeSelect value={mode} onChange={e=>pick(e.target.value)}>
          <Option value="once">Once</Option><Option value="cron">Recurring</Option>
          <Option disabled={!data.supported} value="linear">Linear issue created</Option>
          <Option disabled={!data.supported} value="github">GitHub issue opened</Option>
          <Option disabled={!data.supported} value="ci">GitHub Actions failure</Option>
        </NativeSelect></label>
        <label>Destination<NativeSelect name="channel" required>{data.channels.map(c=><Option key={c} value={c}>#{c}</Option>)}</NativeSelect></label>
        {schedule?<><label>{mode==='once'?'Send at':'Cron'} · {timezone}
          {mode==='once'?<Input key="once" type="datetime-local" required name="at"/>:<Input key="cron" name="cron" required placeholder="0 9 * * MON-FRI"/>}
        </label><label>Channel message<Input required name="text" maxLength={4000} placeholder="Review open tasks"/></label>
        <p className="text-xs text-muted-foreground sm:col-span-2">Messages stay on this board. A direct agent mention may wake that agent. The host must be running.</p></>:<>
          <label>Create<NativeSelect name="creates"><Option value="task">Held task</Option><Option value="message">Message</Option></NativeSelect></label>
          <label>Webhook signing secret<Input required type="password" autoComplete="new-password" minLength={16} name="secret"/></label>
          <p className="text-xs text-muted-foreground sm:col-span-2">Use a unique provider secret. It stays in the local service folder. Forward only the displayed webhook path through your HTTPS proxy. Incoming events cannot start workers.</p>
        </>}
        <div><Button type="submit" disabled={busy}>{schedule?'Schedule message':'Create rule'}</Button></div>
      </form>
      {!data.supported&&<p>Event rules require a local Muster host with signed sources.</p>}
    </>}
    <p role="status">{status}</p>
  </section>
}
