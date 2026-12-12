'use client'
import {useEffect,useState} from 'react'
import {read,write} from '@/lib/client'
import {defaultCrew,emptySeat,type Crew,type Seat} from '@/lib/roster-plan'
import {Button} from '@/components/parade/button'
import {Input} from '@keystoneui/react/input'
import {NativeSelect,NativeSelectOption as Option} from '@keystoneui/react/native-select'

export function useTeams(thread?:number) {
  const [data,set]=useState<{list:Crew[];selected?:Crew}>({list:[]})
  const [error,fail]=useState('')
  useEffect(()=>{
    let live=true
    read<typeof data>('/api/teams'+(thread?'?thread='+thread:'')).then(d=>{if(live)set(d)},e=>{if(live)fail(e.message)})
    return ()=>{live=false}
  },[thread])
  return {data,set,error}
}

export function SeatFields({seat,change,index,edit=false}:{seat:Seat;change:(s:Seat)=>void;index:number;edit?:boolean}) {
  const update=(patch:Partial<Seat>)=>change({...seat,...patch})
  return <div className="grid gap-2 sm:grid-cols-2">
    {edit && <label>Role <Input value={seat.role} onChange={e=>update({role:e.target.value})}/></label>}
    <label>Worker {index+1}
      <NativeSelect value={seat.engine} onChange={e=>update({engine:e.target.value as Seat['engine'],model:''})}>
        <Option value="codex">Codex</Option><Option value="claude">Claude</Option>
      </NativeSelect>
    </label>
    <label>Model <Input value={seat.model} placeholder="Provider default" onChange={e=>update({model:e.target.value})}/></label>
    {edit && <>
      <label>If unavailable<NativeSelect value={seat.fallback} onChange={e=>update({fallback:e.target.value as Seat['fallback']})}>
        <Option value="stop">Stop</Option><Option value="claude">Offer Claude</Option><Option value="codex">Offer Codex</Option>
      </NativeSelect></label>
      <label>Skills to request<Input value={seat.skills} onChange={e=>update({skills:e.target.value})}/></label>
      <label>Instructions<Input value={seat.instructions} onChange={e=>update({instructions:e.target.value})}/></label>
    </>}
    <label className="flex items-center gap-2"><input type="checkbox" checked={seat.permission==='verify'} onChange={e=>update({permission:e.target.checked?'verify':'sandbox'})}/> Allow approved host checks</label>
  </div>
}

export function Teams(){
  const {data,set,error}=useTeams()
  const [crew,edit]=useState(defaultCrew)
  const [notice,say]=useState('')
  const [busy,lock]=useState(false)
  async function save(remove=false){
    lock(true)
    try{
      set({list:await write<Crew[]>('/api/teams',remove?{remove:crew.name}:{crew})})
      say(remove?'Team removed.':'Team saved. Choose it in Swarm.')
      edit(defaultCrew())
    }catch(e){say((e as Error).message)}finally{lock(false)}
  }
  return <section id="teams" className="my-6 space-y-3 rounded-xl border bg-panel p-4 text-sm">
    <h2 className="text-lg font-semibold">Agent teams</h2>
    <p className="text-muted-foreground">Claude plans and reviews. Workers take tasks in order, repeating as needed. Skills are instructions for the worker. All workers run sandboxed.</p>
    <div className="flex flex-wrap gap-2">{data.list.map(c=><Button key={c.name} size="sm" variant="outline" onClick={()=>edit(c)}>{c.name}</Button>)}<Button size="sm" variant="ghost" onClick={()=>edit(defaultCrew())}>New team</Button></div>
    <div className="grid gap-2 sm:grid-cols-3">{(['name','planner','reviewer'] as const).map((field,i)=><label key={field}>{['Team name','Planning model','Review model'][i]}<Input value={crew[field]} placeholder={i?'Claude default':'Frontend'} onChange={e=>edit({...crew,[field]:e.target.value})}/></label>)}</div>
    {crew.seats.map((s,i)=><fieldset key={i} className="border-t py-2">
      <SeatFields index={i} seat={s} edit change={seat=>edit({...crew,seats:crew.seats.map((v,j)=>i===j?seat:v)})}/>
      {crew.seats.length>1&&<Button size="sm" variant="ghost" onClick={()=>edit({...crew,seats:crew.seats.filter((_,j)=>i!==j)})}>Remove worker</Button>}
    </fieldset>)}
    <div className="flex flex-wrap gap-2"><Button disabled={busy||!crew.name.trim()} onClick={()=>save()}>{data.list.some(c=>c.name===crew.name)?'Update team':'Save team'}</Button>
      <Button variant="outline" disabled={crew.seats.length>=8} onClick={()=>edit({...crew,seats:[...crew.seats,emptySeat()]})}>Add worker</Button>
      {data.list.some(c=>c.name===crew.name)&&<Button disabled={busy} variant="ghost" onClick={()=>save(true)}>Delete team</Button>}
    </div><p role="status">{notice||error}</p>
  </section>
}
