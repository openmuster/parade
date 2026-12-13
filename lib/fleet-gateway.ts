import {createServer,request,type Server} from 'node:http'
import {existsSync} from 'node:fs'
import {routeFile} from './fleet-network.ts'

// Dedicated loopback endpoint. Never forward cookies, user-selected URLs or owner routes.
export function gateway(){
  let server:Server|undefined
  function sync(){
    if(!existsSync(routeFile())){server?.close();server=undefined;return}
    if(server)return
    server=createServer((req,res)=>{
      if(req.method!=='POST'||req.url!=='/api/fleet'||req.headers.origin!==undefined){res.writeHead(403).end();return}
      const upstream=request({hostname:'127.0.0.1',port:Number(process.env.PARADE_PORT??4310),path:'/api/fleet',method:'POST',
        headers:{'content-type':'application/json',authorization:req.headers.authorization??''}},response=>{
        res.writeHead(response.statusCode??502,{'cache-control':'no-store','content-type':response.headers['content-type']??'application/json'})
        response.on('error',()=>res.destroy()).pipe(res)
      })
      upstream.on('error',()=>{if(!res.headersSent)res.writeHead(502);res.end()})
      res.on('close',()=>upstream.destroy())
      req.pipe(upstream)
    })
    server.once('error',()=>{server=undefined})
    server.listen(4319,'127.0.0.1')
  }
  sync()
  const timer=setInterval(sync,1000)
  return ()=>{clearInterval(timer);server?.close()}
}
