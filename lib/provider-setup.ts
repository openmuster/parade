import {createPublicKey,publicEncrypt,randomUUID} from 'node:crypto'
import {machine} from './machines.ts'

export function configure(id:string,provider:unknown,secret:unknown){
  if((provider!=='claude'&&provider!=='codex')||typeof secret!=='string'||(secret!==''&&
    (!(provider==='claude'?/^sk-ant-/:/^sk-/).test(secret)||!/^[-_A-Za-z0-9]{20,260}$/.test(secret))))
    throw Error('Enter a dedicated API key for this provider.')
  const found=machine(id,m=>{
    if(!m.publicKey||m.seen<Date.now()-45000)throw Error('Update the worker and wait for it to come online.')
    if(m.delivery&&m.delivery.expiry>Date.now())throw Error('Wait for the previous provider update.')
    const key=createPublicKey({key:Buffer.from(m.publicKey,'base64'),type:'spki',format:'der'})
    if(key.asymmetricKeyType!=='rsa'||key.asymmetricKeyDetails?.modulusLength!==3072)throw Error('Update this worker.')
    const payload=publicEncrypt({key,oaepHash:'sha256'},Buffer.from(JSON.stringify({provider,secret}))).toString('base64')
    m.delivery={payload,id:randomUUID(),expiry:Date.now()+120000}
  },true)
  if(!found)throw Error('Worker unavailable.')
}
