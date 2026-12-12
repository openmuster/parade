import { it, expect } from 'vitest'
import { approve, combine } from '../lib/swarm-review.ts'
import { readCardValue, sheetHash } from '../lib/job-start.ts'
import { runArgs } from '../lib/run-args.ts'
import type { Job } from '../lib/jobs.ts'
import type { JobDiff } from '../lib/job-diff.ts'

const raw = { provider: 'codex', thread: 1, channel: 'qa', repo: '/tmp/qa', base: 'main', access: 'sandboxed', hosts: [], questions: 'owner',
  tasks: ['east','west'].map(text => ({ text, worker: 'worker', check: null })) }
it('binds provider to owner consent and launches only sandboxed Codex workers', () => {
  const card = readCardValue(raw, '/')
  expect(sheetHash(card,'sha')).not.toBe(sheetHash({ ...card, provider: undefined },'sha'))
  const task = { id: 2, worker: 'worker', check: null }
  const opts = { outside: false, onBoard: null, guard: '', worktreeRoot: '/tmp/w' }
  const job = { ...card, model: 'opus', tasks: [task] } as Job
  const args = runArgs(job,task,opts)
  expect(args).toContain('--sandbox')
  expect(args[args.indexOf('--agent') + 1]).toBe('codex')
  expect(args).not.toContain('opus')
  expect(() => runArgs(job,task,{ ...opts, outside: true })).toThrow()
  for (const change of [{ provider: 'other' }, { access: 'full' }, { outside: true }, { hosts: ['test.com'] }, { tasks: raw.tasks.slice(1) }])
    expect(() => readCardValue({ ...raw, ...change },'/')).toThrow()
})
const sample = () => {
  const parts = [1,2].map(task => ({ task, brief: 'test', diff: { base:'main', tip:String(task), patch:'+x', files:[{path:String(task), added:1, removed:0, shown:'whole', at:[0,2]}] } as JobDiff }))
  const job = { tasks:[{id:1},{id:2}],base:'main',branches:{1:{tip:'1'},2:{tip:'2'}} } as unknown as Job
  return { job, parts }
}
it('requires a passing review of exactly the displayed combined snapshot', () => {
  const {job,parts} = sample()
  const {digest,files} = combine(job,parts)
  expect(files).toHaveLength(2)
  expect(() => approve(job,digest)).toThrow()
  job.swarmReview = {digest,pass:false,findings:'fix'}
  expect(() => approve(job,digest)).toThrow()
  job.swarmReview.pass = true
  parts[1]!.diff.patch = '+y'
  expect(() => approve(job,combine(job,parts).digest)).toThrow()
  approve(job,digest)
  expect(job.swarmReview.approvedAt).toBeTruthy()
})
it('rejects overlapping, moved or partial changes', () => {
  const {job,parts} = sample()
  for (const change of [{cut:true},{hidden:1},{moved:'yes'},{tip:'other'},{base:'other'}])
    expect(() => combine(job,[parts[0]!,{ ...parts[1]!,diff:{ ...parts[1]!.diff,...change } }])).toThrow()
  parts[1]!.diff.files[0]!.path = '1'
  expect(() => combine(job,parts)).toThrow()
})

it('accepts eight independent Codex tasks and trusts only the exact approved check', () => {
  const tasks = Array.from({ length: 8 }, (_, i) => ({ ...raw.tasks[0]!, text: String(i), check: 'pnpm test' }))
  const card = readCardValue({ ...raw, tasks }, '/')
  const task = { id: 2, worker: 'worker', check: 'pnpm test', verify: 'guard && pnpm test' }
  const opts = { outside: false, onBoard: task.verify, guard: '', worktreeRoot: '/tmp/w' }
  const job = { ...card, tasks: [task] } as Job
  expect(runArgs(job,task,opts)).toContain('--trust-check')
  expect(runArgs(job,task,{ ...opts, onBoard: 'other' })).not.toContain('--trust-check')
  expect(() => readCardValue({ ...raw, tasks: [...tasks,tasks[0]] },'/')).toThrow()
  expect(() => readCardValue({ ...raw, tasks: [tasks[0],{ ...tasks[1], waitsOn:[0] }] },'/')).toThrow()
})

it('allows a larger combined snapshot and rejects oversized input without truncation', () => {
  const {job,parts} = sample()
  const file = parts[0]!.diff
  file.patch = '+' + 'x'.repeat(120000)
  file.files[0]!.at = [0,file.patch.length]
  expect(combine(job,parts).files[0]?.patch).toEqual(file.patch)
  file.patch = '界'.repeat(100000)
  file.files[0]!.at = [0,file.patch.length]
  expect(() => combine(job,parts)).toThrow(/256/)
})
it('counts remote checks only on the exact published worker tip',()=>{
  const {job,parts}=sample()
  job.crew={seats:[{command:'node --test'},{}]} as unknown as Job['crew']
  job.dispatch={1:{tip:'1'}} as unknown as Job['dispatch']
  job.tasks[1]!.check='npm test'
  expect(combine(job,parts)).toMatchObject({checks:2})
  job.dispatch![1]!.tip='stale'
  expect(()=>combine(job,parts)).toThrow(/worker check/)
})
