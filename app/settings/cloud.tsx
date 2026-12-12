'use client'
import {useState} from 'react'
import {Input} from '@keystoneui/react/input'
import {Button} from '@/components/parade/button'
import {write} from '@/lib/client'
import type {estimate} from '@/lib/cloud'

export function CloudFields({created}:{created:(notice:string)=>void}){
  const [quote,set]=useState<Awaited<ReturnType<typeof estimate>>>()
  const [busy,lock]=useState(false),[error,say]=useState('')
  return <form className="grid gap-3 border-t pt-3 sm:grid-cols-2" onChange={e=>{
    if(!['confirm','limit','auth'].includes(e.target.getAttribute('name')??''))set(undefined)
  }} onSubmit={async e=>{
    e.preventDefault()
    const values=Object.fromEntries(new FormData(e.currentTarget))
    if(busy)return
    lock(true);say('')
    try{
      const payload=quote?{...values,action:'provision',total:quote.total,currency:quote.currency,confirm:values.confirm==='on'}:{...values,action:'estimate'}
      const result=await write<{quote?:typeof quote;notice?:string}>('/api/machines',payload)
      if(result.quote)set(result.quote)
      else created(result.notice??'Check server status.')
    }catch(err){say((err as Error).message);set(undefined)}finally{lock(false)}
  }}>
    <p className="text-xs text-muted-foreground sm:col-span-2">Use a dedicated Hetzner project. Parade stores its read/write token on this Mac with owner-only permissions until cleanup. The disposable Ubuntu VM joins your private network.</p>
    <label>Machine name<Input name="name" required maxLength={48}/></label>
    <label>Project path on coordinator<Input name="repo" required placeholder="/Users/me/dev/project"/></label>
    <label>Server type<Input required name="type" placeholder="cx23"/></label>
    <label>Location<Input required name="location" placeholder="fsn1"/></label>
    <label>Concurrent tasks<Input required name="slots" type="number" defaultValue={1} min={1} max={8}/></label>
    <label>Labels<Input name="labels" defaultValue="linux, cloud"/></label>
    <label>Lifetime in hours<Input name="hours" required type="number" min={1} max={168} defaultValue={2}/></label>
    <label>Delete after idle minutes<Input name="idle" required type="number" min={5} max={1440} defaultValue={30}/></label>
    <label className="sm:col-span-2">Hetzner API token<Input name="token" autoComplete="off" type="password" required/></label>
    {quote&&<>
      <div className="space-y-1 text-xs sm:col-span-2">
        <strong>{quote.type} · {quote.location} · {quote.currency} {quote.price.toFixed(5)}/hour including IPv4</strong>
        <p>Estimated {quote.currency} {quote.total.toFixed(2)} for {quote.hours} hours. Traffic and agent usage cost extra. This limit checks the estimate only. Cleanup requires this Mac online and waits for unfinished work. Billing continues until deletion.</p>
      </div>
      <label>Maximum estimate ({quote.currency})<Input name="limit" type="number" step="0.01" min={quote.total} required/></label>
      <label>Single-use Tailscale key<Input name="auth" type="password" required autoComplete="off"/></label>
      <label className="flex items-start gap-2 text-sm sm:col-span-2"><input className="mt-1" name="confirm" required type="checkbox"/>Create a paid VM and automatically delete it with its disk after the idle or lifetime limit. Use a short-lived, restricted Tailscale key. Hetzner receives it in cloud-init.</label>
    </>}
    {error&&<p role="alert" className="sm:col-span-2">{error}</p>}
    <Button disabled={busy} type="submit">{busy?'Contacting Hetzner…':quote?'Create paid worker':'Review cost'}</Button>
  </form>
}
