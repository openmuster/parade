import {Readable} from 'node:stream'
import {spawn,execFileSync} from 'node:child_process'
import {mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {GIT,GIT_ENV,fold,isGuarded} from './guard-match.ts'
import {secretName,secretsAtBase} from './start-refusals.ts'

function git(repo:string,args:string[],input?:string,index?:string){
  return execFileSync(GIT,['-C',repo,'-c','core.hooksPath=/dev/null',...args],{env:{NODE_ENV:process.env.NODE_ENV,...GIT_ENV,...(index?{GIT_INDEX_FILE:index}:{})},input,timeout:10000,maxBuffer:64*1024*1024,encoding:'utf8',stdio:['pipe','pipe','pipe']})
}

export function source(repo:string,base:string,brief='') {
  const files:{path:string;text:string}[]=[]
  let bytes=0
  const names=git(repo,['ls-tree','-rzl',base]).split('\0').filter(Boolean)
  const score=(entry:string)=>{const path=entry.slice(entry.indexOf('\t')+1);return brief.includes(path)?2:brief.includes(path.split('/').pop()!)?1:0}
  for(const entry of names.sort((a,b)=>score(b)-score(a))){
    const [mode,,oid,size]=entry.split('\t')[0]!.split(/ +/)
    const path=entry.slice(entry.indexOf('\t')+1)
    if(!/^100(644|755)$/.test(mode!)||secretName(path)||/(^|\/)\.|lock\.(json|yaml)$|\.lock$/.test(path)||Number(size)>128000)continue
    if(files.length>=100)break
    if(bytes+Number(size)>256000)continue
    const text=git(repo,['cat-file','blob',oid!])
    if(text.includes('\0')||text.includes('\ufffd'))continue
    files.push({path,text})
    bytes+=Buffer.byteLength(text)
  }
  return files
}

// Import data through a disposable Git index. Never write into the working tree or run a checkout filter.
export function publish(repo:string,base:string,branch:string,edits:unknown,paths:string[]=[],checkedTree?:string){
  if(!Array.isArray(edits)||!edits.length||edits.length>64||!/^muster\/[a-f0-9]{8}\/\d+$/.test(branch))throw Error('Invalid result')
  const entries=new Map(git(repo,['ls-tree','-rz',base]).split('\0').filter(Boolean).map(s=>[s.slice(s.indexOf('\t')+1),s.slice(0,6)]))
  const existing=new Map([...entries.keys()].map(p=>[fold(p),p]))
  const changed=new Set<string>()
  const dir=mkdtempSync(join(tmpdir(),'parade-index-'))
  const run=(args:string[],input?:string)=>git(repo,args,input,join(dir,'index')).trim()
  try{
    run(['read-tree',base])
    for(const edit of edits){
      const {path,text}=edit
      if(typeof path!=='string'||path.length>400||!path.split('/').every((s:string)=>/^[a-zA-Z0-9_][a-zA-Z0-9._ -]*$/.test(s)&&!/[. ]$/.test(s))||
        secretName(path)||isGuarded(path)||changed.has(fold(path))||existing.has(fold(path))&&existing.get(fold(path))!==path||
        [...existing.keys(),...changed].some(p=>p.startsWith(fold(path)+'/')||fold(path).startsWith(p+'/')))throw Error('Unsafe path')
      changed.add(fold(path))
      const mode=entries.get(path)
      if(mode&&!checkedTree&&!paths.includes(path))throw Error('File outside approved snapshot')
      if(mode&&mode!=='100644'&&mode!=='100755')throw Error('Not a regular file')
      if(text===null&&mode)run(['update-index','--force-remove','--',path])
      else {
        if(typeof text!=='string'||text.includes('\0')||Buffer.byteLength(text)>200000)throw Error('Invalid content')
        const oid=run(['hash-object','-w','--stdin'],text)
        run(['update-index','--add','--cacheinfo',mode||'100644',oid,path])
      }
    }
    const tree=run(['write-tree'])
    if(checkedTree!==undefined&&checkedTree!==tree)throw Error('Checkout tree mismatch')
    if(tree===run(['rev-parse',base+'^{tree}']))throw Error('No changes')
    const tip=run(['-c','user.name=Muster','-c','user.email=worker@localhost','commit-tree',tree,'-p',base,'-m','Remote implementation '+branch])
    run(['update-ref','refs/heads/'+branch,tip,'0'.repeat(40)])
    return tip
  }finally{rmSync(dir,{recursive:true,force:true})}
}

// Enumerate objects explicitly. Walking revisions would disclose old commits,
// including files deleted before the owner-approved base.
export function checkoutPack(repo:string,base:string){
  if(!/^[a-f0-9]{40}$/.test(base)||secretsAtBase(repo,base))throw Error('Unsafe base')
  const ids=new Set([base,git(repo,['rev-parse',base+'^{tree}']).trim()])
  for(const entry of git(repo,['ls-tree','-rtz',base]).split('\0')){
    if(!entry)continue
    const [,type,id]=entry.split('\t',1)[0]!.split(' ')
    if(type==='commit'||!id)throw Error('Submodules require a local task')
    ids.add(id)
  }
  const pack=spawn(GIT,['-C',repo,'pack-objects','--stdout','--no-reuse-delta'],{
    env:GIT_ENV as NodeJS.ProcessEnv,timeout:120000,stdio:['pipe','pipe','ignore']
  })
  pack.stdin.on('error',()=>{}).end([...ids].join('\n')+'\n')
  pack.on('error',e=>pack.stdout.destroy(e))
  pack.stdout.on('close',()=>pack.kill())
  return new Response(Readable.toWeb(pack.stdout) as ReadableStream<Uint8Array>,{
    headers:{'content-type':'application/octet-stream','cache-control':'no-store'}
  })
}
