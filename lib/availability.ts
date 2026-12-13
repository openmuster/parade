import {spawn,type ChildProcess} from 'node:child_process'
import {existsSync,mkdirSync,rmSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {stateDir} from './activity.ts'

const path=()=>join(stateDir(),'keep-awake')
export const awake=()=>process.platform==='darwin'&&existsSync(path())
export function keepAwake(on:boolean){
  if(process.platform!=='darwin')throw Error('Use system power settings on this host.')
  mkdirSync(stateDir(),{recursive:true,mode:0o700})
  if(on)writeFileSync(path(),'enabled',{mode:0o600})
  else rmSync(path(),{force:true})
}
export function availability(){
  let child:ChildProcess|undefined
  const stop=()=>{child?.kill();child=undefined}
  function sync(){
    if(!awake())return stop()
    if(child)return
    const proc=spawn('/usr/bin/caffeinate',['-i','-w',String(process.pid)],{stdio:'ignore'})
    child=proc
    proc.on('error',()=>{if(child===proc)child=undefined})
    proc.on('exit',()=>{if(child===proc)child=undefined})
  }
  sync()
  const timer=setInterval(sync,5000)
  return ()=>{clearInterval(timer);stop()}
}
