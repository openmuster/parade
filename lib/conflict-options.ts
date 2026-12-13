import type { Conflict, Choice } from './conflicts.ts'

export function options(c:Conflict): {choice:Choice; label:string; text:string}[] {
  const versions=[{label:c.left,text:c.ours},{label:c.right,text:c.theirs},...c.others??[]]
  const all=[...new Set(versions.map(v=>v.text))].filter(Boolean)
  return [
    ...versions.map(({label,text},i)=>({
      choice:(i===0?'ours':i===1?'theirs':`worker-${i}`) as Choice,
      label:c.others?label.split(' · ')[0]!:(i?'theirs':'ours'),text
    })),
    {choice:'both',label:c.others?'all':'both',text:all.map((s,i)=>i<all.length-1&&!s.endsWith('\n')?s+'\n':s).join('')}
  ]
}
