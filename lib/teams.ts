import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { stateDir } from './activity.ts'
import { validCrew, type Crew } from './roster-plan.ts'

export function crews(env = process.env as Record<string,string|undefined>):Crew[] {
  try {
    const data = JSON.parse(readFileSync(join(stateDir(env),'teams.json'),'utf8'))
    if (Array.isArray(data) && data.every(validCrew)) return data
    throw Error('Invalid team settings')
  } catch(e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') return []; throw e }
}
export function changeCrew(input:unknown, remove:unknown,env = process.env as Record<string,string|undefined>) {
  const list = crews(env)
  if (!validCrew(input) && typeof remove !== 'string') throw Error('Check team name, roles and model IDs.')
  const next = list.filter(c=>c.name !== (validCrew(input)?input.name:remove))
  if (validCrew(input)) next.push(input)
  if (next.length>40) throw Error('Save up to 40 teams.')
  const dir=stateDir(env)
  mkdirSync(dir,{recursive:true,mode:0o700})
  const temp=join(dir,randomUUID()+'.tmp')
  writeFileSync(temp,JSON.stringify(next),{flag:'wx',mode:0o600})
  renameSync(temp,join(dir,'teams.json'))
  return next
}
