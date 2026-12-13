import { options } from './conflict-options.ts'
import { createHash } from 'node:crypto'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { GIT, GIT_ENV } from './guard-match.ts'
import { LOCAL_ONLY, SAFE } from './stages.ts'
import { redact } from './redact.ts'
import type { Job } from './jobs.ts'

export class ConflictError extends Error {}
export type Choice = `worker-${number}` | 'ours' | 'theirs' | 'both' | 'custom' | 'ai'
export type Resolution = { id:string; choice:Choice; text:string; appliedBy:'owner'; appliedAt:string }
export type Conflict = {
  id:string; path:string; line:number; base:string; ours:string; theirs:string
  left:string; right:string; others?:{label:string;text:string}[]; resolution?:Resolution
}
export type Change = {task:number; tip:string; path:string; added:number; removed:number; patch:string; otherTask?:number; otherTasks?:number[]}
export const hash = (value:unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const limit=256*1024
export function safeText(text:string) {
  if(Buffer.byteLength(text)>limit || /[\0\uFFFD]|^(?:<{7}|>{7}|={7}|\|{7})/m.test(text) || redact(text)!==text)
    throw new ConflictError('Large, protected, binary or marker-containing text needs separate review.')
  return text
}

export function choose(c:Conflict, choice:unknown, text:unknown):Resolution {
  const selected=options(c).find(o=>o.choice===choice)
  if(!selected && choice!=='custom' && choice!=='ai') throw new ConflictError('Select a resolution.')
  const result=selected?.text??text
  if(typeof result!=='string') throw new ConflictError('Enter the replacement text.')
  // Called only by the authenticated Apply action, never when generating a draft.
  return {id:c.id,choice:choice as Choice,text:safeText(result),appliedBy:'owner',appliedAt:new Date().toISOString()}
}

type Entry = {mode:string; oid:string; base:string; oldMode:string}
const diff=['diff','--no-ext-diff','--no-textconv','--no-renames','--no-color']
const unsupported=()=>new ConflictError('This overlap needs separate review. Use regular text files with matching file modes.')

// Use zero-context Git edits in common-base coordinates. Reconstruct each
// input before trusting offsets (attributes, binary output or truncation).
type Edit={start:number; end:number; text:string; writer:number}
const lines=(text:string)=>text.match(/[^\n]*\n|[^\n]+$/g)??[]
function many(original:string, versions:string[], patch:(i:number)=>string,
  resolve:(line:number,base:string,sides:{writer:number;text:string}[])=>string) {
  const base=lines(original)
  const slice=(a:number,b:number)=>base.slice(a,b).join('')
  const apply=(start:number,end:number,edits:Edit[])=>{
    let result='',at=start
    for(const e of edits){
      if(e.start<at || e.end>end) throw unsupported()
      result+=slice(at,e.start)+e.text
      at=e.end
    }
    return result+slice(at,end)
  }
  const edits=versions.flatMap((text,writer)=>{
    if(!base.length) return [{start:0,end:0,text,writer}]
    const next=lines(text)
    const changes:Edit[]=[]
    for(const m of patch(writer).matchAll(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm)){
      const removed=Number(m[2]??1),added=Number(m[4]??1)
      const start=Number(m[1])-Number(removed>0), from=Number(m[3])-Number(added>0)
      changes.push({start,end:start+removed,text:next.slice(from,from+added).join(''),writer})
    }
    if(apply(0,base.length,changes)!==text) throw unsupported()
    return changes
  }).sort((a,b)=>a.start-b.start || a.end-b.end)
  let result='',at=0
  for(let i=0;i<edits.length;){
    const start=edits[i]!.start
    let end=start
    const group=new Map<number,Edit[]>()
    while(i<edits.length && (edits[i]!.start===start || edits[i]!.start<end)){
      const e=edits[i++]!
      end=Math.max(end,e.end)
      if(!group.has(e.writer)) group.set(e.writer,[])
      group.get(e.writer)!.push(e)
    }
    const sides=[...group].sort(([a],[b])=>a-b).map(([writer,changes])=>({writer,text:apply(start,end,changes)}))
    result+=slice(at,start)
    result+=sides.every(v=>v.text===sides[0]!.text)?sides[0]!.text:resolve(start+1,slice(start,end),sides)
    at=end
  }
  return result+slice(at,base.length)
}

// The layout is immutable for a given set of commits. NUL is excluded by
// safeText, so slots cannot be forged by a worker or collide with file text.
type Layout = {
  conflicts: Conflict[]
  entries: {path:string; mode:string; oid:string; template?:string}[]
}
const layouts=new Map<string, Layout>()
type Run=(args:string[], input?:string)=>string
function layout(job:Job,source:string,paths:Map<string,Change[]>,changes:Change[],run:Run,dir:string,env:NodeJS.ProcessEnv) {
  const key=hash([job.repo,source,job.crew?.seats.map(s=>s.engine)])
  const cached=layouts.get(key)
  if(cached) return cached
  const prepared:Layout={conflicts:[],entries:[]}
  const label=(task:number)=>'#'+task+' · '+(job.crew?.seats[job.tasks.findIndex(t=>t.id===task)]?.engine??'worker')
  const conflicts=prepared.conflicts
  const entries=new Map<string,Entry>()
  for(const tip of new Set(changes.map(f=>f.tip))){
    if(!/^[a-f0-9]{40,64}$/.test(tip) || run(['merge-base',job.base,tip]).trim()!==job.base)
      throw new ConflictError('Task history has diverged.')
    const raw=run([...diff,'--raw','--no-abbrev','-z',job.base,tip,'--']).split('\0')
    for(let i=0;i<raw.length-1;i+=2){
      const [,oldMode,mode,base,oid]=/^:(\d+) (\d+) ([0-9a-f]+) ([0-9a-f]+) [AMD]$/.exec(raw[i]!)??[]
      if(!mode||!oid||!base||!oldMode||!paths.get(raw[i+1]!)?.some(f=>f.tip===tip)) throw unsupported()
      entries.set(tip+':'+raw[i+1],{mode,oid,base,oldMode})
    }
  }
  const blob=(oid:string)=>/^0+$/.test(oid)?'':safeText(run(['cat-file','blob',oid]))
  let bytes=0
  for(const [path,group] of paths){
    const [a,b]=group
    const first=entries.get(a!.tip+':'+path)
    if(!first) throw unsupported()
    const {mode,oid}=first
    if(b){
      const writers=group.map(f=>{
        const entry=entries.get(f.tip+':'+path)
        if(!entry || !/^100(644|755)$/.test(mode) || mode!==entry.mode || first.base!==entry.base ||
            !/^(000000|100644|100755)$/.test(first.oldMode)) throw unsupported()
        return entry
      })
      const original=blob(first.base)
      const texts=writers.map(w=>blob(w.oid))
      bytes+=Buffer.byteLength(original)+texts.reduce((n,v)=>n+Buffer.byteLength(v),0)
      if(bytes>limit) throw new ConflictError('Shared text exceeds 256 KiB. Review separately.')
      let result:string
      if(group.length>2){
        result=many(original,texts,i=>run([...diff,'-U0','--inter-hunk-context=0',first.base,writers[i]!.oid]),
          (line,base,sides)=>{
            const variants=sides.map(({writer,text})=>({label:label(group[writer]!.task),text}))
            const id=hash([source,path,line,base,variants])
            conflicts.push({id,path,line,base,left:variants[0]!.label,ours:variants[0]!.text,
              right:variants[1]!.label,theirs:variants[1]!.text,others:variants.slice(2)})
            if(conflicts.length>64) throw unsupported()
            return '\0'+id+'\0'
          })
      } else {
        const versions=[texts[0]!,original,texts[1]!]
        const names=versions.map((v,i)=>{
          const name=join(dir,String(i))
          writeFileSync(name,v,{mode:0o600})
          return name
        })
        const merged=spawnSync(GIT,[...SAFE,'merge-file','-p','--diff3','-L','ours','-L','base','-L','theirs',...names],
          {cwd:dir,env,encoding:'utf8',timeout:5000,maxBuffer:limit*2})
        if(merged.error || merged.status===null || merged.status>127) throw unsupported()
        let count=0, markerLines=0
        result=merged.stdout.replace(/^<<<<<<< ours\r?\n([\s\S]*?)^\|{7} base\r?\n([\s\S]*?)^=======\r?\n([\s\S]*?)^>>>>>>> theirs(?:\r?\n|$)/gm,
          (block:string,ours:string,base:string,theirs:string,offset:number)=>{
            const id=hash([source,path,count++,ours,base,theirs])
            const line=merged.stdout.slice(0,offset).split('\n').length-markerLines
            markerLines+=block.split('\n').length-base.split('\n').length
            conflicts.push({id,path,line,ours,base,theirs,left:label(a!.task),right:label(b.task)})
            return '\0'+id+'\0'
          })
        if(count!==merged.status || conflicts.length>64) throw unsupported()
      }
      prepared.entries.push({path,mode,oid,template:result})
    } else prepared.entries.push({path,mode,oid})
  }
  if(layouts.size>=8) layouts.delete(layouts.keys().next().value!)
  layouts.set(key,prepared)
  return prepared
}

// Prepare Git objects in an isolated index, never in the worker checkout.
export function preview(job:Job, source:string, changes:Change[]) {
  const dir=mkdtempSync(join(tmpdir(),'parade-conflicts-'))
  const env:NodeJS.ProcessEnv={NODE_ENV:'production',...GIT_ENV,...LOCAL_ONLY,GIT_INDEX_FILE:join(dir,'index'),GIT_TERMINAL_PROMPT:'0'}
  const run:Run=(args,input)=>execFileSync(GIT,['-C',job.repo,...SAFE,...args],
    {env,encoding:'utf8',timeout:10000,maxBuffer:1024*1024,stdio:['pipe','pipe','pipe'],input})
  const paths=new Map<string,Change[]>()
  const files:Change[]=[]
  const shared=new Set<string>()
  try {
    for(const f of changes) paths.set(f.path,[...paths.get(f.path)??[],f])
    const plan=layout(job,source,paths,changes,run,dir,env)
    const choices=new Map(job.resolutions?.filter(r=>r.appliedBy==='owner' && r.appliedAt).map(r=>[r.id,r]))
    const conflicts=plan.conflicts.map(c=>({...c,resolution:choices.get(c.id)}))
    if(conflicts.some(c=>!c.resolution)) return {files:[],conflicts,tree:undefined}
    let index=''
    for(const {path,mode,oid,template} of plan.entries){
      let blob=oid
      if(template!==undefined){
        const result=template.replace(/\0([a-f0-9]{64})\0/g,(_,id:string)=>choices.get(id)!.text)
        blob=run(['hash-object','-w','--stdin'],safeText(result)).trim()
        shared.add(path)
      } else files.push(paths.get(path)![0]!)
      index+=mode+' '+blob+'\t'+path+'\0'
    }
    run(['read-tree',job.base])
    run(['update-index','-z','--index-info'],index)
    const tree=run(['write-tree']).trim()
    for(const path of shared.keys()){
      const [a,b]=paths.get(path)!
      const args=[job.base,tree,'--',':(literal)'+path]
      const output=run([...diff,'--numstat','-p',...args])
      const boundary=output.indexOf('\n\ndiff --git ')
      if(boundary<0) throw new ConflictError('Choose a text result that differs from the base.')
      const patch=safeTextPatch(output.slice(boundary+2))
      const [added,removed]=output.slice(0,boundary).split('\t').map(Number)
      if(!patch || !Number.isInteger(added)||!Number.isInteger(removed)) throw new ConflictError('Choose a text result that differs from the base.')
      files.push({...a!,otherTask:b!.task,...(paths.get(path)!.length>2?{otherTasks:paths.get(path)!.slice(1).map(f=>f.task)}:{}),added:added!,removed:removed!,patch})
    }
    return {files,conflicts,tree}
  }finally{rmSync(dir,{recursive:true,force:true})}
}

function safeTextPatch(patch:string) {
  if(redact(patch)!==patch || patch.includes('\uFFFD')) throw new ConflictError('Review protected content separately.')
  return patch
}
