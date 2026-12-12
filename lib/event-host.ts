import {createServer,type Server} from 'node:http'
import * as muster from '@openmuster/muster'
import {rulePath,rules,type Rule} from './automations.ts'

// The registry version predates signed sources. Older installations still run schedules.
type Receiver={declaration:unknown;receive:(body:Buffer,headers:Headers)=>Promise<number>}
type Signed=(kind:Rule['kind'],key:string,to:Pick<Rule,'channel'|'creates'>)=>Receiver

export function eventHost(team:muster.Board,log:(s:string)=>void){
  const factory=(muster as unknown as {signedSource?:Signed}).signedSource
  let server:Server|undefined
  let running=false,stopped=false,version=''
  let board:muster.Board|undefined
  let host:ReturnType<muster.Board['start']>|undefined
  const routes=new Map<string,Receiver>()
  async function close(){
    routes.clear()
    server?.close()
    server=undefined
    host?.stop()
    await host?.done
    board?.close()
    host=undefined
    board=undefined
  }
  async function sync(){
    if(running||stopped||!factory)return
    running=true
    try{
      const list=rules(await rulePath(team)).filter(r=>r.enabled)
      const revision=JSON.stringify(list.map(r=>r.id))
      if(revision===version)return
      await close()
      if(stopped)return
      version=''
      if(!list.length){version=revision;return}
      for(const rule of list) routes.set(rule.id,factory(rule.kind,rule.secret,{channel:rule.channel,creates:rule.creates}))
      const sources=Object.fromEntries([...routes].map(([id,r])=>[id,r.declaration]))
      board=muster.board({sources} as Parameters<typeof muster.board>[0])
      host=board.start({log})
      server=createServer(async(req,res)=>{
        const send=(status:number)=>{res.writeHead(status);res.end()}
        const id=req.url?.match(/^\/events\/(r[a-f0-9]{16})$/)?.[1]
        const receiver=id&&routes.get(id)
        if(!receiver||req.method!=='POST')return send(404)
        try{
          const chunks:Buffer[]=[]
          let size=0
          for await(const part of req){
            size+=part.length
            if(size>2097152)return send(413)
            chunks.push(part)
          }
          const headers=new Headers()
          for(const k of ['linear-signature','x-hub-signature-256'])if(typeof req.headers[k]==='string')headers.set(k,req.headers[k])
          if(routes.get(id)!==receiver)return send(404)
          send(await receiver.receive(Buffer.concat(chunks),headers))
        }catch{send(500)}
      })
      server.on('error',()=>{log('Webhook listener unavailable. Check port 4315.');version=''})
      server.listen(4315,'127.0.0.1')
      version=revision
    }catch{log('Could not activate event rules. Check configuration.');version=''}
    finally{running=false}
  }
  const timer=setInterval(()=>void sync(),2500)
  void sync()
  return ()=>{stopped=true;clearInterval(timer);void close()}
}
