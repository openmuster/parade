import { CONTROL, MODEL_ID } from './card-rules.ts'

export type Seat = { machine?:string; checkout?:boolean; command?:string; after?:number; role:string; engine:'claude'|'codex'; model:string; instructions:string; skills:string; permission:'sandbox'|'verify'; fallback:'stop'|'claude'|'codex' }
export type Crew = { name:string; planner:string; reviewer:string; seats:Seat[] }
export const emptySeat = ():Seat => ({role:'Engineer', engine:'codex', model:'', instructions:'', skills:'', permission:'sandbox', fallback:'stop'})
export const defaultCrew = ():Crew => ({name:'',planner:'',reviewer:'',seats:[emptySeat()]})
const line = (v:unknown, limit:number) => typeof v === 'string' && !CONTROL.test(v) && v.length <= limit
const model = (v:unknown) => typeof v === 'string' && (!v || MODEL_ID.test(v))
export function validCrew(input:unknown):input is Crew {
  const c = input as Crew
  return !!c && line(c.name,64) && !!c.name.trim() && model(c.planner) && model(c.reviewer) &&
    Array.isArray(c.seats) && c.seats.length >= 1 && c.seats.length <= 8 && c.seats.every(s =>
      !!s && (s.checkout===undefined||s.checkout===true&&!!s.machine) &&
      (s.command===undefined||s.checkout===true&&s.permission==='verify'&&line(s.command,200)&&projectCommand(s.command)) &&
      (s.machine===undefined || typeof s.machine==="string" && /^(auto|pool-[a-z0-9][a-z0-9-]{0,30}|[a-f0-9]{16})$/.test(s.machine)) && (s.after===undefined || !!s.machine && Number.isSafeInteger(s.after) && s.after>0 && s.after<8640000000000000) && line(s.role,64) && !!s.role.trim() && ['codex','claude'].includes(s.engine) && model(s.model) &&
      line(s.skills,256) && line(s.instructions,1500) && ['sandbox','verify'].includes(s.permission) &&
      ['stop','codex','claude'].includes(s.fallback))
}
export function allocate(crew:Crew,count:number):Crew {
  return {...crew,seats:Array.from({length:count},(_,i)=>({...crew.seats[i%crew.seats.length]!}))}
}
export const seatBrief = (s:Seat) => [s.role, s.skills && 'Skills requested: '+s.skills, s.instructions].filter(Boolean).join(' · ')

export const projectCommand=(s:string)=>/^(?:git diff --cached --check|npm (?:test|run [\w:-]+)|node --(?:test|check)(?: [\w][\w./-]*)?)$/.test(s)&&!s.includes('..')&&s!=='node --check'

export function pools(list:{labels?:string[];repo:string}[],repo:string){
  return [...new Set(list.filter(m=>m.repo===repo).flatMap(m=>m.labels??[]))].sort()
}
