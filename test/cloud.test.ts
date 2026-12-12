import {generateKeyPairSync,privateDecrypt} from 'node:crypto'
import {configure} from '../lib/provider-setup.ts'
import {it,expect,vi,afterEach} from 'vitest'
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {estimate,provision,lifecycle,instances,manage} from '../lib/cloud.ts'
import {network,routeFile} from '../lib/fleet-network.ts'
import {parseLabels,compatible,invite,machine,pair,pending} from '../lib/machines.ts'

afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals();vi.unstubAllEnvs()})
it('simulates a priced VM, validates funding, reconciles and deletes only the enrolled server',async()=>{
 const root=mkdtempSync(join(tmpdir(),'cloud-'))
 vi.stubEnv('PARADE_STATE',root)
 try{
  const token='x'.repeat(64),origin='https://mac.example.ts.net:8443'
  writeFileSync(routeFile(),origin)
  const rates=(gross:string)=>[{location:'fsn1',price_hourly:{gross}}]
  const pricing={currency:'EUR',server_types:[{name:'cx23',prices:rates('0.035')}],primary_ips:[{type:'ipv4',prices:rates('0.005')}]}
  const data={name:'test',slots:1,repo:root,token,type:'cx23',location:'fsn1',hours:2,idle:10,auth:'tskey-auth-fixture-only-123',confirm:true}
  let server:{id:number;status:string;name:string;labels:Record<string,string>}|undefined
  let created=0,deleted=0,started=0
  vi.stubGlobal('fetch',async(url:string,opts:RequestInit)=>{
    expect(url.startsWith('https://api.hetzner.cloud/v1/')).toBe(true)
    if(url.endsWith('/pricing'))return Response.json({pricing})
    if(url.endsWith('/servers')&&opts.method==='POST'){
      const body=JSON.parse(String(opts.body))
      expect(body.user_data).not.toContain(token)
      execFileSync('/bin/bash',['-n'],{input:body.user_data})
      created++
      server={id:123,status:'off',name:body.name,labels:body.labels}
      return Response.json({server})
    }
    if(url.includes('?label_selector='))return Response.json({servers:server?[server]:[]})
    if(url.endsWith('/123/actions/poweron')){started++;return Response.json({})}
    if(url.endsWith('/123')&&opts.method==='DELETE'){server=undefined;deleted++;return Response.json({})}
    throw Error('Unexpected request')
  })
  const q=await estimate(data)
  expect(q.total).toBe(0.08)
  await expect(provision({...data,...q,limit:0.01},import.meta.filename)).rejects.toThrow(/budget/)
  expect(created).toBe(0)
  await provision({...data,...q,limit:1},import.meta.filename)
  expect(created).toBe(1)
  const vm=instances()[0]!
  expect(JSON.stringify(vm)).not.toContain(token)
  expect(lifecycle(vm,true,vm.started+7200000)).toBe('drain')
  expect(lifecycle(vm,false,vm.started+600000)).toBe('delete')
  await manage(vm.id,'poweron','test')
  expect(started).toBe(1)
  server!.name='changed'
  await expect(manage(vm.id,'delete','test')).rejects.toThrow()
  expect(deleted).toBe(0)
  server!.name='parade-'+vm.id
  await manage(vm.id,'delete','test')
  await manage(vm.id,'sweep','test')
  expect(deleted).toBe(1)
  expect(instances()).toEqual([])
  await provision({...data,...q,limit:1},import.meta.filename)
  const ephemeral=instances()[0]!
  vi.useFakeTimers({toFake:['Date']})
  vi.setSystemTime(ephemeral.started+7200000)
  await manage(ephemeral.id,'sweep','test')
  expect(deleted).toBe(2)
  await manage(ephemeral.id,'sweep','test')
  expect(instances()).toEqual([])
 }finally{rmSync(root,{recursive:true,force:true})}
})
it('leaves other routes alone and verifies a worker-only private route',async()=>{
 const root=mkdtempSync(join(tmpdir(),'gateway-'))
 vi.stubEnv('PARADE_STATE',root)
 try{
  const host='mac.example.ts.net'
  const state=JSON.stringify({Self:{DNSName:host+'.'},BackendState:'Running'})
  await expect(network('enable',async()=>JSON.stringify({BackendState:'NeedsLogin'}))).rejects.toThrow(/Sign in/)
  await expect(network('enable',async(arg)=>arg==='status'?state:JSON.stringify({TCP:{8443:{}}}))).rejects.toThrow(/another route/)
  const commands:string[]=[]
  vi.stubGlobal('fetch',async()=>Response.json({fleet:2}))
  const result=await network('enable',async(...args)=>{commands.push(args.join(' '));return args[0]==='status'?state:'{}'})
  expect(result.origin).toBe('https://'+host+':8443')
  expect(commands.at(-1)).toBe('serve --bg --yes --https=8443 http://127.0.0.1:4319')
 }finally{rmSync(root,{recursive:true,force:true})}
})
it('requires compatible roles, projects and capabilities for label pools',()=>{
 const root=mkdtempSync(join(tmpdir(),'labels-'))
 vi.stubEnv('PARADE_STATE',root)
 try{
  const {code,id}=invite('test',root,1,false,parseLabels('East, east, Linux'),300000,true)
  expect(pending()[0]?.id).toBe(id)
  const m=machine(pair(code)!,m=>{m.engines=['codex'];m.version=2;m.seen=Date.now()})!
  expect(m.mode).toBe('paused')
  expect(pending()).toEqual([])
  m.mode='ready'
  expect(compatible(m,root,'codex',{machine:'pool-east'})).toBe(true)
  const expiring={...m,expires:Date.now()+30000}
  expect(compatible(expiring,root,'codex',{machine:'pool-east'})).toBe(false)
  expect(compatible(m,root,'codex',{machine:'pool-west'})).toBe(false)
  expect(compatible(m,root,'codex',{machine:'pool-linux',command:'npm test'})).toBe(false)
  expect(compatible(m,root,'claude',{machine:'pool-east'})).toBe(false)
 }finally{rmSync(root,{recursive:true,force:true})}
})
it('queues an encrypted credential only for the chosen online device',()=>{
 const root=mkdtempSync(join(tmpdir(),'credentials-'))
 vi.stubEnv('PARADE_STATE',root)
 try{
  const {publicKey,privateKey}=generateKeyPairSync('rsa',{modulusLength:3072})
  const {code,id}=invite('test',root,1,false)
  const token=pair(code)!
  const secret='sk-ant-'+'x'.repeat(48)
  expect(()=>configure(id,'claude',secret)).toThrow(/Update/)
  machine(token,m=>{
    m.seen=Date.now()
    m.publicKey=publicKey.export({format:'der',type:'spki'}).toString('base64')
  })
  configure(id,'claude',secret)
  const m=machine(token)!
  expect(JSON.stringify(m)).not.toContain(secret)
  const payload=privateDecrypt({key:privateKey,oaepHash:'sha256'},Buffer.from(m.delivery!.payload,'base64'))
  expect(JSON.parse(payload.toString())).toEqual({provider:'claude',secret})
  expect(()=>configure(id,'codex','')).toThrow(/previous/)
 }finally{rmSync(root,{recursive:true,force:true})}
},20000)
