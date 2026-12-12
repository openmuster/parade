import {team} from '@/lib/board'
import {exchange,download} from '@/lib/fleet'
import {machine,pair} from '@/lib/machines'
import {jobBody} from '@/lib/job-respond'

export async function POST(req:Request){
  const deny=()=>new Response(null,{status:401})
  if(req.headers.has('origin')||process.env.MUSTER_URL||!process.env.PARADE_KEY)return deny()
  const b=await jobBody(req,['action','publicKey','ack','setupFailed','code','version','engines','system','host','cpu','free','active','key','edits','failed','checks','tree','command','base','exit'])
  if(b instanceof Response)return b
  if(b.action==='probe')return Response.json({fleet:2})
  if(b.action==='pair'&&typeof b.code==='string'){
    const token=pair(b.code)
    return token?Response.json({token}):deny()
  }
  const key=req.headers.get('authorization')?.match(/^Bearer ([A-Za-z0-9_-]{43})$/)?.[1]
  if(!key||!['poll','finish','checkout'].includes(String(b.action)))return deny()
  const worker=machine(key,m=>{
    if(b.action!=='poll'||(b.version!==1&&b.version!==2))return
    if(typeof b.publicKey==='string'&&b.publicKey.length<800)m.publicKey??=b.publicKey
    if(m.delivery&&m.delivery.id===b.ack){
      m.setupFailed=b.setupFailed===true
      delete m.delivery
    }
    if(m.delivery&&m.delivery.expiry<Date.now()){m.setupFailed=true;delete m.delivery}
    m.version=b.version
    m.checks=b.version===2&&b.checks===true
    m.seen=Date.now()
    m.engines=['claude','codex'].filter(e=>Array.isArray(b.engines)&&b.engines.includes(e))
    m.system=String(b.system).slice(0,20)
    m.cpu=Number(b.cpu)||0
    m.free=Number(b.free)||0
  })
  if(!worker||b.action==='poll'&&(b.version!==1&&b.version!==2))return deny()
  try{
    if(b.action==='checkout')return await download(team,worker,b.key)??deny()
    return Response.json({...await exchange(team,worker,b),delivery:b.action==='poll'&&worker.publicKey===b.publicKey?worker.delivery:undefined})}
  catch{return new Response(null,{status:503})}
}
