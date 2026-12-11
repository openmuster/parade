import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { board, type Board, type Message } from '@openmuster/muster'
import { config } from '../parade.config.ts'
import { watchers } from '../lib/board.ts'
import { actorId } from '../lib/roster.ts'
import { agentEnv, decide, leadFolder, recent, wakesKey, workdir } from '../lib/wake.ts'
import { answerWakes } from '../lib/decide.ts'

// A real board in a temporary folder and the real watcher and wake script. Only the agent's CLI is stood in
// for: a shell script that records how it was started and, unless told to fail, replies through `mu`.
let dir: string
let team: Board
let claude: string
const log = () => join(dir, 'agent.log')
const runs = () => (existsSync(log()) ? readFileSync(log(), 'utf8').split('--run--').length - 1 : 0)

beforeEach(async () => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'parade-wake-')))
  const stub = join(dir, 'agent.sh')
  writeFileSync(stub, `#!/bin/sh\n{ echo "--run--"; echo "cwd=$PWD"; echo "args=$*"; env; echo "stdin=$(cat)"; } >> ${log()}\n[ -f ${join(dir, 'fail')} ] && exit 3\nmu reply "$MUSTER_THREAD" "on it" > /dev/null\n`)
  chmodSync(stub, 0o755)
  process.env.PARADE_AGENT = stub
  process.env.PARADE_WORK = join(dir, 'work')
  process.env.PARADE_SECRET = 'do-not-pass'
  process.env.PARADE_WORK_PORT = '4555'
  // parade's own state (sessions, activity, jobs) in the temp folder too, never the user's.
  process.env.PARADE_STATE = join(dir, 'state')
  team = board({ dir: join(dir, 'board'), watch: watchers() })
  claude = actorId((await team.whoami()).principal, 'claude')
  await team.deliver()
})

afterEach(() => {
  team.close()
  rmSync(dir, { recursive: true, force: true })
  delete process.env.PARADE_AGENT
  delete process.env.PARADE_WORK
  delete process.env.PARADE_SECRET
  delete process.env.PARADE_WORK_PORT
  delete process.env.PARADE_STATE
})

describe('a wake', () => {
  it('starts the agent once when a person names it, in its own folder, with a clean environment', async () => {
    const root = await team.post({ channel: 'dev', text: `@[${claude}] zebra-crossing` })
    const result = await team.deliver()
    expect(result.failed).toBe(0)
    expect(runs()).toBe(1)
    const said = readFileSync(log(), 'utf8')
    expect(said).toContain(`cwd=${join(dir, 'work', 'claude')}`)
    expect(said).toContain('MUSTER_PROFILE=claude')
    expect(said).toContain(`Open it with: mu read ${root.id}`)
    expect(said).toContain('preview=http://localhost:4555/claude/')
    expect(said).not.toContain("zebra-crossing")
    expect(said).not.toContain('do-not-pass')
    const thread = await team.readThread({ id: root.id })
    expect(thread.replies.map((reply) => [reply.by.profile, reply.text])).toEqual([['claude', 'on it']])
    expect(thread.message.reactions.eyes ?? []).toEqual([])
    expect(recent(thread.message.labels[wakesKey('claude')], Date.now())).toHaveLength(1)
  })

  it('is not started by the agent\'s own reply, nor by a message that does not name it', async () => {
    await team.post({ channel: 'dev', text: `@[${claude}] hey` })
    await team.deliver()
    await team.deliver()
    await team.post({ channel: 'dev', text: 'a note to nobody' })
    await team.deliver()
    expect(runs()).toBe(1)
  })

  it('is started again when a person replies in a thread the agent is in, without naming it', async () => {
    const root = await team.post({ channel: 'dev', text: `@[${claude}] hey` })
    await team.deliver()
    await team.reply({ to: root.id, text: 'and one more thing' })
    await team.deliver()
    expect(runs()).toBe(2)
  })

  it('is skipped and marked once a thread has woken the agent too often', async () => {
    const root = await team.post({ channel: 'dev', text: 'plans' })
    const now = Date.now()
    await team.label({ id: root.id, set: { [wakesKey('claude')]: Array.from({ length: config.wakeLimit }, (_, index) => now - index * 1000).join(',') } })
    const ask = await team.reply({ to: root.id, text: `@[${claude}] again` })
    const result = await team.deliver()
    expect(result.failed).toBe(0)
    expect(runs()).toBe(0)
    expect((await team.readThread({ id: root.id })).replies.find((reply) => reply.id === ask.id)?.reactions.warning).toEqual([claude])
  })

  it('marks the message and is not tried again when the agent fails', async () => {
    writeFileSync(join(dir, 'fail'), '')
    const root = await team.post({ channel: 'dev', text: `@[${claude}] hey` })
    const result = await team.deliver()
    expect(result.failed).toBe(0)
    expect(runs()).toBe(1)
    const message = (await team.readThread({ id: root.id })).message
    expect(message.reactions.warning).toEqual([claude])
    expect(message.reactions.eyes ?? []).toEqual([])
    await team.deliver()
    expect(runs()).toBe(1)
  })

  it('gives a session longer than muster\'s minute', () => {
    expect(watchers()['parade-claude']?.timeout).toBe('30m')
  })

  it('wakes parade\'s coordinator as `parade-lead`, by its watcher of that name, and nobody as plain `lead` (R27)', () => {
    const all = watchers()
    expect(all['parade-lead']).toMatchObject({ as: 'parade-lead', hopLimit: 0, tail: { for: 'parade-lead' } })
    expect(Object.keys(all).filter((name) => !name.startsWith('parade-lead-')).sort()).toEqual(['parade-claude', 'parade-lead'])
    expect(Object.values(all).some((watch) => (watch as { as?: string }).as === 'lead')).toBe(false)
  })
})

// As the board settles it: each `@[id]` in what a person or agent on the board writes is a mention, unless `mentions` says otherwise.
const message = (id: number, profile: string | null, text: string, deleted = false, mentions: string[] = [...text.matchAll(/@\[([^\]\s]+)\]/g)].map((match) => match[1]!)): Message =>
  ({ id, channel: 'dev', thread: 1, re: null, replyTo: null, by: { principal: 'local:user:ada', profile }, text, labels: {}, reactions: {}, mentions, untrusted: null, attachments: [], blocks: [], revision: 1, deleted, noSync: false, at: id, editedAt: null }) as unknown as Message

describe('decide', () => {
  const id = 'local:user:ada+claude'
  it('wakes for a person\'s message that came before another profile\'s', () => {
    // The event that woke the watcher may be the later one: the thread is what is read.
    const thread = [message(1, null, `@[${id}] look`), message(2, 'claude', 'looking'), message(3, null, 'also this'), message(4, 'claude', 'ok'), message(5, null, 'thanks, one more')]
    expect(decide(thread, 'claude', id)).toMatchObject({ wake: true, on: { id: 5 } })
  })
  it('does not wake when only the agent wrote last, or the person\'s message was deleted', () => {
    expect(decide([message(1, null, `@[${id}] look`), message(2, 'claude', 'done')], 'claude', id).wake).toBe(false)
    expect(decide([message(1, null, `@[${id}] look`, true)], 'claude', id).wake).toBe(false)
  })
  it('does not wake an agent for what any profile wrote, in the roster or not', () => {
    // On a board other tools use too, a `mu run` worker or a lead replying in the agent's thread is not a person.
    for (const profile of ['codex', 'lead', 'worker-1']) {
      expect(decide([message(1, null, `@[${id}] look`), message(2, 'claude', 'done'), message(3, profile, `@[${id}] your turn`)], 'claude', id).wake).toBe(false)
    }
  })
  it('counts a hand-run `lead` session\'s words as from outside, as on main: parade\'s coordinator is `parade-lead` (R27)', () => {
    // The owner runs sessions as `lead` by hand on some boards. That profile is no one of parade's: in a thread it is
    // from outside, so the owner names the agent each time, exactly as before parade had a coordinator.
    const thread = [message(1, null, `@[${id}] look`), message(2, 'claude', 'looking'), message(3, 'lead', 'try X'), message(4, null, 'thoughts?')]
    expect(decide(thread, 'claude', id)).toMatchObject({ wake: false, why: expect.stringContaining('from outside') })
    const named = [...thread, message(5, null, `@[${id}] and you?`)]
    expect(decide(named, 'claude', id).wake).toBe(true)
    // parade's own coordinator is the roster's, so its words are ours.
    const ours = [message(1, null, `@[${id}] look`), message(2, 'claude', 'looking'), message(3, 'parade-lead', 'try X'), message(4, null, 'thoughts?')]
    expect(decide(ours, 'claude', id).wake).toBe(true)
  })
  it('counts a job worker\'s words in an ordinary thread as from outside, as before approved work', () => {
    // Workers count as ours only in their own task's thread (lib/trust.ts), never through the roster here.
    const thread = [message(1, null, `@[${id}] look`), message(2, 'claude', 'looking'), message(3, 'worker', 'try X'), message(4, null, 'thoughts?')]
    expect(decide(thread, 'claude', id)).toMatchObject({ wake: false, why: expect.stringContaining('from outside') })
  })
  it('does not wake an agent that is not in the thread and was not named', () => {
    expect(decide([message(1, null, 'hello all')], 'claude', id).wake).toBe(false)
  })
  it('counts what an agent parade doesn\'t start wrote as from outside: the owner names its agent there each time', () => {
    // A session connected by Connect an agent writes under your principal (local:user:ada+helper), but its words
    // aren't yours or your roster's: a teammate's or a cloud agent's text is read only when you send the agent in.
    const thread = [message(1, null, `@[${id}] look`), message(2, 'claude', 'looking'), message(3, 'helper', 'from another repo: try X'), message(4, null, 'thoughts?')]
    expect(decide(thread, 'claude', id, ['claude'])).toMatchObject({ wake: false, why: expect.stringContaining('from outside') })
    expect(decide([...thread, message(5, null, `@[${id}] what do you make of it?`)], 'claude', id, ['claude'])).toMatchObject({ wake: true, on: { id: 5 } })
    // Another agent of the roster is not outside.
    const roster = [message(1, null, `@[${id}] look`), message(2, 'claude', 'looking'), message(3, 'codex', 'a second opinion'), message(4, null, 'thoughts?')]
    expect(decide(roster, 'claude', id, ['claude', 'codex'])).toMatchObject({ wake: true, on: { id: 4 } })
  })
  it('counts what muster marks untrusted as from outside, whoever it is by', () => {
    const marked = { ...message(3, null, 'came in by a webhook'), untrusted: { via: 'inbound', source: 'ci' } } as Message
    const thread = [message(1, null, `@[${id}] look`), message(2, 'claude', 'looking'), marked, message(4, null, 'thoughts?')]
    expect(decide(thread, 'claude', id, ['claude']).wake).toBe(false)
  })
  it('takes who was named from the mentions the board settled, never from the text', () => {
    // Text can spell `@[id]` without the board having settled it (what sync brought in, an edit made on a platform).
    expect(decide([message(1, null, `@[${id}] look`, false, [])], 'claude', id).wake).toBe(false)
    expect(decide([message(1, null, 'look', false, [id])], 'claude', id)).toMatchObject({ wake: true, on: { id: 1 } })
  })
})

describe('where and with what an agent starts', () => {
  it('never starts inside parade\'s own folder', () => {
    expect(workdir({ profile: 'claude', name: 'Claude', colour: '', command: [], cwd: join(import.meta.dirname, '..', 'lib') }, {})).toBeNull()
    expect(workdir({ profile: 'claude', name: 'Claude', colour: '', command: [], cwd: join(import.meta.dirname, '..') }, {})).toBeNull()
    expect(workdir({ profile: 'claude', name: 'Claude', colour: '', command: [] }, { PARADE_WORK: '/tmp/x' })).toBe('/tmp/x/claude')
  })
  it('passes only the names on its list, with parade\'s mu first on PATH', () => {
    const env = agentEnv({ PATH: '/usr/bin', HOME: '/h', GITHUB_TOKEN: 'x', ANTHROPIC_API_KEY: 'k', PARADE_LEAD_THREAD: '9' }, 'claude')
    expect(Object.keys(env).sort()).toEqual(['ANTHROPIC_API_KEY', 'HOME', 'PATH'])
    expect(env.PATH?.split(':')[0]).toMatch(/node_modules\/\.bin$/)
    expect(env.PATH?.split(':')[1]).toBe('/usr/bin')
  })
  it('gives lead-reply (bin/) and the thread it was woken for to lead alone', () => {
    const lead = agentEnv({ PATH: '/usr/bin', PARADE_LEAD_THREAD: '9' }, 'parade-lead', 12)
    expect(lead.PATH?.split(':')[0]).toBe(join(import.meta.dirname, '..', 'bin'))
    expect(lead.PATH?.split(':')[1]).toMatch(/node_modules\/\.bin$/)
    // The wake's own thread, never one passed in.
    expect(lead.PARADE_LEAD_THREAD).toBe('12')
    expect(agentEnv({ PATH: '/usr/bin' }, 'parade-lead').PARADE_LEAD_THREAD).toBeUndefined()
    const claude = agentEnv({ PATH: '/usr/bin' }, 'claude', 12)
    expect(claude.PATH?.split(':')).not.toContain(join(import.meta.dirname, '..', 'bin'))
    expect(claude.PARADE_LEAD_THREAD).toBeUndefined()
  })
  it('clears steering files only from parade\'s own folder for lead, and refuses a folder the owner named that holds them', () => {
    const root = mkdtempSync(join(tmpdir(), 'parade-lead-folder-'))
    try {
      const seed = (base: string) => {
        mkdirSync(join(base, '.claude'), { recursive: true })
        for (const file of ['CLAUDE.md', 'AGENTS.md', 'reply.md', join('.claude', 'settings.json')]) writeFileSync(join(base, file), 'x')
      }
      const own = join(root, 'parade-lead')
      seed(own)
      const made = leadFolder(own, 7, true)
      expect('folder' in made && made.folder.startsWith(join(own, '7-'))).toBe(true)
      for (const file of ['CLAUDE.md', 'AGENTS.md', 'reply.md', '.claude']) expect(existsSync(join(own, file))).toBe(false)
      // Two wakes on one thread never share a folder.
      expect((leadFolder(own, 7, true) as { folder: string }).folder).not.toBe((made as { folder: string }).folder)
      // A cwd from parade.config.ts (a repo, a home folder) is never cleared.
      const named = join(root, 'repo')
      seed(named)
      expect(leadFolder(named, 7, false)).toEqual({ refused: expect.stringContaining('CLAUDE.md') })
      for (const file of ['CLAUDE.md', 'AGENTS.md', 'reply.md', join('.claude', 'settings.json')]) expect(existsSync(join(named, file))).toBe(true)
      const clean = join(root, 'clean')
      mkdirSync(clean)
      expect(leadFolder(clean, 7, false)).toEqual({ folder: expect.stringContaining(join(clean, '7-')) })
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
  it('forgets wakes older than the window', () => {
    expect(recent('100,5000,9000', 10_000, 6000)).toEqual([5000, 9000])
    expect(recent(undefined, 10_000)).toEqual([])
  })
})

// The question card asks this of the open thread: whether the answer you are about to send wakes the roster's agent that asked.
describe('whether an answer wakes the agent that asked', () => {
  const id = 'local:user:ada+claude'
  it('does when the agent wrote in the thread and nothing in it came from outside', () => {
    expect(answerWakes([message(1, null, 'Pick a day'), message(2, 'claude', 'Monthly, or weekly?')], 'claude', id, ['claude'])).toBe(true)
  })
  it('does not when the agent never wrote in the thread: the answer has to name it', () => {
    expect(answerWakes([message(1, null, 'Pick a day')], 'claude', id, ['claude'])).toBe(false)
  })
  it('does not when the thread has words from outside in it: the answer has to name it', () => {
    const outside = { ...message(2, null, 'from the tracker'), by: { principal: 'linear:user:9', profile: null } } as unknown as Message
    expect(answerWakes([message(1, null, 'Pick a day'), outside, message(3, 'claude', 'Monthly, or weekly?')], 'claude', id, ['claude'])).toBe(false)
  })
})
