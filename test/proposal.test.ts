// Lead's proposal (spec section 2): one fenced `parade-proposal` block of JSON, read as untrusted text and checked
// field by field as a card is, then shown as a card the owner edits and starts. Nothing here starts anything.
import { describe, expect, it } from 'vitest'
import { readCardValue } from '../lib/job-start.ts'
import { latestProposal, parseProposal, proposalToCard, type Proposal } from '../lib/proposal.ts'

type Value = Record<string, unknown> & { tasks: Record<string, unknown>[] }

const task = (n: number, waitsOn: number[] = []): Record<string, unknown> => ({ title: `Step ${n}`, text: `Do step ${n}.`, worker: 'worker', check: n === 1 ? 'pnpm test' : null, waitsOn })

const value = (change: (value: Value) => void = () => undefined): Value => {
  const proposal: Value = {
    type: 'plan',
    title: 'Show who signed each change',
    tasks: [task(1), task(2, [0])],
    questions: 'lead',
    access: 'sandboxed',
    hosts: ['registry.npmjs.org'],
    repo: '/src/app',
    base: 'main',
    budget: 5,
    timeout: '45m',
    estimate: 3.5,
  }
  change(proposal)
  return proposal
}

const block = (json: unknown): string => `\`\`\`parade-proposal\n${typeof json === 'string' ? json : JSON.stringify(json, null, 2)}\n\`\`\``

const parsed = (text: string): Proposal => {
  const result = parseProposal(text)
  if ('error' in result) throw new Error(result.error)
  return result
}

describe('parseProposal', () => {
  it('reads a valid block', () => {
    const proposal = parsed(block(value()))
    expect(proposal).toMatchObject({ type: 'plan', title: 'Show who signed each change', questions: 'lead', access: 'sandboxed', hosts: ['registry.npmjs.org'], repo: '/src/app', base: 'main', budget: 5, timeout: '45m', estimate: 3.5, suggestSplit: false, stages: null })
    expect(proposal.tasks).toEqual([task(1), task(2, [0])])
    // Blank lines around it are fine, and so is an estimate lead can't make.
    expect(parsed(`\n\n${block(value((v) => { v.estimate = null }))}\n`).estimate).toBeNull()
  })

  it.each<[string, (value: Value) => void]>([
    ['a missing field', (v) => { delete v.budget }],
    ['a missing task field', (v) => { delete v.tasks[0]!.waitsOn }],
    ['an unknown key', (v) => { v.autoStart = true }],
    ['an unknown task key', (v) => { v.tasks[1]!.model = 'opus' }],
    ['a forward waitsOn', (v) => { v.tasks[0]!.waitsOn = [1] }],
    ['a task waiting on itself', (v) => { v.tasks[1]!.waitsOn = [1] }],
    ['a waitsOn that is no index', (v) => { v.tasks[1]!.waitsOn = [-1] }],
    ['a waitsOn that is not a whole number', (v) => { v.tasks[1]!.waitsOn = [0.5] }],
    ['a control character in the title', (v) => { v.title = 'Show who\u001b[2Ksigned' }],
    ['a bidi override in a check', (v) => { v.tasks[0]!.check = 'pnpm test \u202e' }],
    ['a line break in a task title', (v) => { v.tasks[0]!.title = 'Step\none' }],
    ['a control character in a task text', (v) => { v.tasks[0]!.text = 'Do it\u0007' }],
    ['a zero-width character in the base', (v) => { v.base = 'ma\u200bin' }],
    ['an unknown type', (v) => { v.type = 'epic' }],
    ['an unknown access', (v) => { v.access = 'root' }],
    ['questions to someone else', (v) => { v.questions = 'claude' }],
    ['a host that is no host name', (v) => { v.hosts = ['https://evil.example/x'] }],
    ['a budget of 0', (v) => { v.budget = 0 }],
    ['a timeout that is no duration', (v) => { v.timeout = 'soon' }],
    ['a relative repo', (v) => { v.repo = 'app' }],
    ['no tasks', (v) => { v.tasks = [] }],
    ['an empty check', (v) => { v.tasks[0]!.check = ' ' }],
    ['a negative estimate', (v) => { v.estimate = -1 }],
    ['a worker that is no profile', (v) => { v.tasks[0]!.worker = 'Worker Bee' }],
    ['more than 50 tasks', (v) => { v.tasks = Array.from({ length: 51 }, (_, at) => task(at + 1)) }],
    ['a title over 200 characters', (v) => { v.title = 'x'.repeat(201) }],
    ['a task title over 200 characters', (v) => { v.tasks[0]!.title = 'x'.repeat(201) }],
    ['a task text over 20000 characters', (v) => { v.tasks[0]!.text = 'x'.repeat(20_001) }],
    ['a check over 2000 characters', (v) => { v.tasks[0]!.check = 'x'.repeat(2_001) }],
    ['more than 20 hosts', (v) => { v.hosts = Array.from({ length: 21 }, (_, at) => `h${at}.example.com`) }],
    ['a budget over 10000', (v) => { v.budget = 10_001 }],
    ['an estimate over 10000', (v) => { v.estimate = 10_001 }],
    ['a task that is two tasks', (v) => { v.type = 'task' }],
    ['a goal that is two tasks', (v) => { v.type = 'goal' }],
  ])('refuses %s', (_, change) => {
    const result = parseProposal(block(value(change)))
    expect(result).toHaveProperty('error')
    expect(typeof (result as { error: string }).error).toBe('string')
  })

  it.each([
    ['words around the block', `Here it is:\n${block(value())}`],
    ['two blocks', `${block(value())}\n${block(value())}`],
    ['another fence tag', block(value()).replace('parade-proposal', 'json')],
    ['JSON that does not parse', block('{ "type": "plan", ')],
    ['a list, not an object', block([value()])],
    ['a fence inside the block', block(value((v) => { v.tasks[0]!.text = 'see ```' }))],
  ])('refuses %s', (_, text) => {
    expect(parseProposal(text)).toHaveProperty('error')
  })

  it('takes each limit itself', () => {
    const at = parsed(block(value((v) => {
      v.title = 'x'.repeat(200)
      v.tasks = Array.from({ length: 50 }, (_, n) => task(n + 1))
      v.tasks[0]!.text = 'x'.repeat(20_000)
      v.tasks[0]!.check = 'x'.repeat(2_000)
      v.hosts = Array.from({ length: 20 }, (_, n) => `h${n}.example.com`)
      v.budget = 10_000
      v.estimate = 10_000
    })))
    expect(at.tasks).toHaveLength(50)
    // A title is counted in characters, not UTF-16 units: 200 emoji are 200.
    expect(parsed(block(value((v) => { v.title = '🔏'.repeat(200) }))).title).toHaveLength(400)
    expect(parsed(block(value((v) => { v.type = 'task'; v.tasks = [task(1)] }))).type).toBe('task')
  })

  it('suggests a split above 8 tasks, and keeps the tasks', () => {
    const nine = parsed(block(value((v) => { v.tasks = Array.from({ length: 9 }, (_, at) => task(at + 1)) })))
    expect(nine.suggestSplit).toBe(true)
    expect(nine.tasks).toHaveLength(9)
    expect(parsed(block(value((v) => { v.tasks = Array.from({ length: 8 }, (_, at) => task(at + 1)) }))).suggestSplit).toBe(false)
  })

  it('groups more than 4 tasks into stages by how deep they wait', () => {
    // 0 and 1 first; 2 waits on 0; 3 waits on 1 and 2; 4 waits on nothing.
    const five = parsed(block(value((v) => { v.tasks = [task(1), task(2), task(3, [0]), task(4, [1, 2]), task(5)] })))
    expect(five.stages).toEqual([[0, 1, 4], [2], [3]])
    // Four or fewer are rows of their own.
    expect(parsed(block(value((v) => { v.tasks = [task(1), task(2, [0]), task(3), task(4)] }))).stages).toBeNull()
  })

  it('keeps unicode and right-to-left words that are not controls', () => {
    const proposal = parsed(block(value((v) => { v.title = 'הצג מי חתם 🔏 על כל שינוי' })))
    expect(proposal.title).toBe('הצג מי חתם 🔏 על כל שינוי')
    // An emoji joined by a zero-width joiner holds a format character: refused, as the CLI refuses it on a card.
    expect(parseProposal(block(value((v) => { v.title = 'Ship it 👩\u200d💻' })))).toHaveProperty('error')
  })
})

describe('proposalToCard', () => {
  it('is a card readCardValue takes, in the channel and thread it was proposed in', () => {
    const card = proposalToCard(parsed(block(value())), 'dev/show-who-signed', 41)
    expect(card).toEqual({
      title: 'Show who signed each change',
      channel: 'dev/show-who-signed',
      thread: 41,
      repo: '/src/app',
      base: 'main',
      access: 'sandboxed',
      hosts: ['registry.npmjs.org'],
      budget: 5,
      timeout: '45m',
      questions: 'lead',
      tasks: [
        { text: 'Step 1\n\nDo step 1.', worker: 'worker', check: 'pnpm test' },
        { text: 'Step 2\n\nDo step 2.', worker: 'worker', check: null, waitsOn: [0] },
      ],
    })
    expect(readCardValue(card, '/')).toEqual(card)
  })
})

it('only a valid owner lead proposal can supersede an earlier plan',()=>{
  const first={id:1,text:block(value()),by:{principal:'user',profile:'parade-lead'}}
  expect(latestProposal([first,{...first,id:2,text:'invalid'},{...first,id:3,by:{...first.by,principal:'other'}},{...first,id:4,deleted:true}],'user')).toBe(1)
  expect(latestProposal([first,{...first,id:5}],'user')).toBe(5)
})
