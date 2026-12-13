import * as childProcess from 'node:child_process'
import * as conflicts from '../lib/conflicts.ts'
import { expect, it, vi } from 'vitest'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import type { Job } from '../lib/jobs.ts'
import { jobDiff } from '../lib/job-diff.ts'
import { combine } from '../lib/swarm-review.ts'
import { integrate } from '../lib/review.ts'

async function fixture(baseText:string, edits:string[], run:(job:Job, snapshot:()=>ReturnType<typeof combine>, git:(...args:string[])=>string)=>Promise<void>|void) {
  const repo=mkdtempSync(join(tmpdir(),'swarm-conflict-'))
  const git=(...args:string[])=>execFileSync('/usr/bin/git',['-C',repo,'-c','user.name=Test','-c','user.email=test@example.com','-c','commit.gpgSign=false',...args],{encoding:'utf8'}).trim()
  try {
    git('init','-q','-b','main')
    writeFileSync(join(repo,'shared.md'),baseText)
    git('add','.'); git('commit','-qm','base')
    const tasks=edits.map((_,i)=>({id:i+1,worker:'worker',check:null}))
    const job={tasks,id:'test',base:git('rev-parse','HEAD'),repo,ref:'main',branches:{}} as unknown as Job
    for(const {id} of tasks){
      const branch='muster/abcdef01/'+id
      git('checkout','-qb',branch,'main')
      writeFileSync(join(repo,'shared.md'),edits[id-1]!)
      writeFileSync(join(repo,'own'+id),'unchanged by resolution\n')
      git('add','.');git('commit','-qm','worker')
      job.branches![id]={branch,tip:git('rev-parse','HEAD')}
    }
    git('checkout','-q','main')
    const parts=await Promise.all(tasks.map(async({id})=>({task:id,brief:'test',diff:await jobDiff(job,id,job.branches![id]!.branch)})))
    await run(job,()=>combine(job,parts),git)
  } finally {rmSync(repo,{recursive:true,force:true})}
}

it('combines clean edits in the same file once without modifying the checkout',async()=>{
  await fixture('one\nmid\ntwo\n',['A\nmid\ntwo\n','one\nmid\nB\n'],(job,snapshot,git)=>{
    const data=snapshot()
    expect(data.files).toHaveLength(3)
    expect(data.files.find(f=>f.path==='shared.md')?.contributors).toEqual(data.tips.map((tip,i)=>({task:i+1,tip})))
    const tree=integrate(job,data)
    expect(git('show',tree+':shared.md')).toBe('A\nmid\nB')
    expect(git('rev-parse','HEAD')).toBe(job.base)
    expect(git('status','--porcelain')).toBe('')
  })
})

import { choose, safeText } from '../lib/conflicts.ts'
it.each(['ours','theirs','both','custom','ai'] as const)('resolves %s without losing clean edits and requires exact approval',async choice=>{
  await fixture('base\nmid\nend\n',['amber\nmid\nend\n','coral\nmid\nnew\n'],(job,snapshot,git)=>{
    const before=snapshot()
    expect(before.conflicts).toHaveLength(1)
    expect(()=>integrate(job,before)).toThrow(/Resolve/)
    const conflict=before.conflicts[0]!
    expect(conflict).toMatchObject({base:'base\n',ours:'amber\n',theirs:'coral\n'})
    job.resolutions=[choose(conflict,choice,'both colors\n')]
    const after=snapshot()
    expect(before.digest).not.toBe(after.digest)
    const tree=integrate(job,after)
    job.swarmReview={digest:before.digest,pass:true,approvedAt:'now',tree,findings:'ok'}
    expect(()=>integrate(job,after,true)).toThrow(/Approve/)
    job.swarmReview.digest=after.digest
    integrate(job,after,true)
    const start={ours:'amber',theirs:'coral',both:'amber\ncoral',custom:'both colors',ai:'both colors'}[choice]
    expect(readFileSync(join(job.repo,'shared.md'),'utf8')).toBe(start+'\nmid\nnew\n')
    expect(git('ls-files')).toBe('own1\nown2\nshared.md')
    expect(git('status','--porcelain')).toBe('')
    expect(snapshot().digest).toBe(after.digest)
  })
})
it('blocks hidden secrets and unresolved markers, including values supplied as suggestions',()=>{
  for(const text of ['password=hidden','<<<<<<< ours\n','a\0b']) expect(()=>safeText(text)).toThrow()
})
it('preserves separate choices across multiple hunks and refuses stale tips',async()=>{
  await fixture('one\nmid\ntwo\n',['A\nmid\nX\n','B\nmid\nY\n'],(job,snapshot,git)=>{
    const before=snapshot()
    expect(before.conflicts).toHaveLength(2)
    job.resolutions=[choose(before.conflicts[0]!,'ours',null)]
    const partial=snapshot()
    expect(partial.tree).toBeUndefined()
    expect(partial.digest).not.toBe(before.digest)
    job.resolutions.push(choose(partial.conflicts[1]!,'theirs',null))
    const after=snapshot()
    expect(git('show',integrate(job,after)+':shared.md')).toBe('A\nmid\nY')
    git('branch','-f',job.branches![1]!.branch,job.base)
    expect(()=>integrate(job,after)).toThrow(/source moved/)
  })
})
it('records who applied a suggestion independently of how the text was drafted',()=>{
  const conflict={id:'hunk',path:'x',line:1,base:'a',ours:'b',theirs:'c',left:'#1',right:'#2'}
  const result=choose(conflict,'ai','b\nc\n')
  expect(result).toMatchObject({choice:'ai',appliedBy:'owner',appliedAt:expect.any(String)})
})

it('resolves four writers together, preserves independent edits and verifies all parents',async()=>{
  await fixture('base\nmid\nend\n',['A\nmid\nend\n','B\nmid\nend\n','C\nmid\nnew\n','A\nmid\nend\n'],(job,snapshot,git)=>{
    const before=snapshot()
    expect(before.conflicts).toHaveLength(1)
    const conflict=before.conflicts[0]!
    expect(choose(conflict,'worker-2','ignored').text).toBe('C\n')
    expect(()=>choose(conflict,'worker-4','')).toThrow()
    job.resolutions=[choose(conflict,'both',null)]
    const after=snapshot()
    const shared=after.files.find(f=>f.path==='shared.md')!
    expect(shared.contributors).toEqual(after.tips.map((tip,i)=>({task:i+1,tip})))
    for(const key of ['task','tip','otherTask','otherTasks']) expect(shared).not.toHaveProperty(key)
    for(const [i,tip] of after.tips.entries()){
      expect(after.files.find(f=>f.path==='own'+(i+1))?.contributors).toEqual([{task:i+1,tip}])
    }
    const tree=integrate(job,after)
    expect(git('show',tree+':shared.md')).toBe('A\nB\nC\nmid\nnew')
    job.swarmReview={digest:after.digest,pass:true,approvedAt:'now',tree,findings:'ok'}
    integrate(job,after,true)
    expect(git('show','-s','--format=%P','HEAD').split(' ')).toEqual([job.base,...after.tips])
  })
},20000)
it('combines three independent edits with no final newline',async()=>{
  await fixture('one\ntwo\nthree',['a\ntwo\nthree','one\nb\nthree','one\ntwo\nc'],(job,snapshot,git)=>{
    const data=snapshot()
    expect(data.conflicts).toEqual([])
    expect(git('show',integrate(job,data)+':shared.md')).toBe('a\nb\nc')
  })
},15000)
it('reuses unchanged previews but invalidates changed choices and rechecks the last live source',async()=>{
  await fixture('base\n',['1\n','2\n','3\n'],(job,snapshot,git)=>{
    const build=vi.spyOn(conflicts,'preview')
    try {
      const first=snapshot()
      expect(snapshot()).toEqual(first)
      expect(build).toHaveBeenCalledTimes(1)
      job.resolutions=[choose(first.conflicts[0]!,'ours',null)]
      const resolved=snapshot()
      expect(snapshot()).toEqual(resolved)
      expect(build).toHaveBeenCalledTimes(2)
      git('branch','-f',job.branches![3]!.branch,job.base)
      expect(()=>integrate(job,snapshot())).toThrow(/source moved/)
    } finally { build.mockRestore() }
  })
},15000)

it('applies a fresh four-way custom resolution without reloading worker histories or blobs',async()=>{
  await fixture('base\n',['1\n','2\n','3\n','4\n'],(job,snapshot,git)=>{
    const before=snapshot()
    const conflict=before.conflicts[0]!
    job.resolutions=[choose(conflict,'custom','new text\n')]
    const calls=vi.mocked(childProcess.execFileSync).mockClear()
    try {
      const after=snapshot()
      const commands=calls.mock.calls.map(call=>String(call[1]))
      expect(commands.filter(c=>/merge-base|cat-file|--raw|-U0/.test(c))).toEqual([])
      expect(commands.length).toBeLessThanOrEqual(5)
      expect(git('show',integrate(job,after)+':shared.md')).toBe('new text')
      expect(after.conflicts[0]?.resolution).toEqual(job.resolutions[0])
      expect(before.conflicts[0]?.resolution).toBeUndefined()
    } finally {calls.mockClear()}
  })
},15000)
vi.mock(import('node:child_process'),async original=>{
  const real=await original()
  return {...real,execFileSync:vi.fn(real.execFileSync) as unknown as typeof real.execFileSync}
})
