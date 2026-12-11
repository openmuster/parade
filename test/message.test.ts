import { chmodSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { board, type Board, type By, type Message } from '@openmuster/muster'
import { act } from '../lib/act.ts'
import { watchers } from '../lib/board.ts'
import { byPerson, linkedReply, linkTo } from '../lib/message.ts'
import { members } from '../lib/roster.ts'
import { fromBoard, toBoard } from '../lib/text.ts'
import { decide } from '../lib/wake.ts'

// What the page may do with one message. A real board in a temporary folder; for the wake, the real watcher
// and wake script with the agent's CLI stood in for, as in wake.test.ts.
let dir: string
let team: Board
let me: string
beforeEach(async () => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'parade-message-')))
  team = board({ dir: join(dir, 'board') })
  me = (await team.whoami()).principal
})
afterEach(() => {
  team.close()
  rmSync(dir, { recursive: true, force: true })
})

/** The same board, written to by someone else: what a sync writes as. */
const stranger = () => board({ dir: join(dir, 'board'), principal: 'lin:user:u-nico' })

describe('a person\'s message', () => {
  it('is the one that wakes an agent: the same rule as lib/wake.ts', () => {
    const id = `${me}+claude`
    const authors: By[] = [
      { principal: me, profile: null },
      { principal: me, profile: 'claude' },
      { principal: me, profile: 'worker' },
      { principal: 'lin:user:u-nico', profile: null },
      { principal: 'board', profile: null },
    ]
    for (const by of authors) {
      const message = { id: 1, channel: 'dev', thread: 1, re: null, by, text: `@[${id}] look`, mentions: [id], deleted: false } as unknown as Message
      expect(decide([message], 'claude', id).wake).toBe(byPerson(by, me))
    }
  })
})

describe('a message as a draft again', () => {
  const people = members('local:user:ada')
  it('gives back the handles a person types, and toBoard takes them back to the same text', () => {
    const text = '@[local:user:ada+claude] look, and @[local:user:ada] too, not @[lin:user:u-nico]'
    expect(fromBoard(text, people)).toBe('@ada/claude look, and @ada too, not @[lin:user:u-nico]')
    expect(toBoard(fromBoard(text, people), people)).toBe(text)
  })
})

describe('editing and deleting', () => {
  it('changes the person\'s own message, at the revision the page drew', async () => {
    const root = (await act(team, { do: 'post', channel: 'dev', text: 'helo' })) as Message
    const edited = (await act(team, { do: 'edit', id: root.id, text: 'hello', revision: root.revision })) as Message
    expect(edited).toMatchObject({ text: 'hello', revision: root.revision + 1 })
    expect(edited.editedAt).not.toBeNull()
    await expect(act(team, { do: 'edit', id: root.id, text: 'stale', revision: root.revision })).rejects.toMatchObject({ reason: 'revision_conflict' })
    const reply = (await act(team, { do: 'reply', to: root.id, text: 'oops' })) as Message
    await act(team, { do: 'delete', id: reply.id })
    expect((await team.readThread({ id: root.id })).replies).toEqual([])
  })

  it('refuses an agent\'s message, though muster would let the board\'s owner change it', async () => {
    const root = await team.post({ channel: 'dev', text: 'hi' })
    const said = await team.as('claude').reply({ to: root.id, text: 'the agent said this' })
    await expect(act(team, { do: 'edit', id: said.id, text: 'words put in its mouth' })).rejects.toMatchObject({ reason: 'not_yours' })
    await expect(act(team, { do: 'delete', id: said.id })).rejects.toMatchObject({ reason: 'not_yours' })
    const thread = await team.readThread({ id: root.id })
    expect(thread.replies.map((reply) => [reply.text, reply.revision])).toEqual([['the agent said this', said.revision]])
  })

  it('refuses a message someone else wrote, one that came in by sync among them', async () => {
    const other = stranger()
    const theirs = await other.post({ channel: 'dev', text: 'from Linear' })
    other.close()
    await expect(act(team, { do: 'edit', id: theirs.id, text: 'mine now' })).rejects.toMatchObject({ reason: 'not_yours' })
    await expect(act(team, { do: 'delete', id: theirs.id })).rejects.toMatchObject({ reason: 'not_yours' })
    expect((await team.readThread({ id: theirs.id })).message).toMatchObject({ text: 'from Linear', deleted: false })
  })

  it('refuses what isn\'t there, what is gone, and a revision of the wrong kind', async () => {
    const root = await team.post({ channel: 'dev', text: 'hi' })
    await expect(act(team, { do: 'edit', id: 999, text: 'x' })).rejects.toMatchObject({ reason: 'not_found' })
    await expect(act(team, { do: 'edit', id: root.id, text: '  ' })).rejects.toMatchObject({ reason: 'invalid' })
    await expect(act(team, { do: 'edit', id: root.id, text: 'x', revision: '1' })).rejects.toMatchObject({ reason: 'invalid' })
    await act(team, { do: 'delete', id: root.id })
    await expect(act(team, { do: 'edit', id: root.id, text: 'back' })).rejects.toMatchObject({ reason: 'not_found' })
    await expect(act(team, { do: 'delete', id: root.id })).rejects.toMatchObject({ reason: 'not_found' })
  })

  it('calls a task off with its first message', async () => {
    const { task } = await team.taskCreate({ channel: 'dev', text: 'do the thing' })
    await act(team, { do: 'delete', id: task.id })
    expect((await team.task(task.id))?.state).toBe('canceled')
  })
})

describe('an edit', () => {
  let claude: string
  const log = () => join(dir, 'agent.log')
  const runs = () => (existsSync(log()) ? readFileSync(log(), 'utf8').split('--run--').length - 1 : 0)
  beforeEach(async () => {
    team.close()
    const stub = join(dir, 'agent.sh')
    writeFileSync(stub, `#!/bin/sh\necho "--run--" >> ${log()}\n`)
    chmodSync(stub, 0o755)
    process.env.PARADE_AGENT = stub
    process.env.PARADE_WORK = join(dir, 'work')
    process.env.PARADE_STATE = join(dir, 'state')
    team = board({ dir: join(dir, 'board'), watch: watchers() })
    claude = `${me}+claude`
    await team.deliver()
  })
  afterEach(() => {
    delete process.env.PARADE_AGENT
    delete process.env.PARADE_WORK
    delete process.env.PARADE_STATE
  })

  it('wakes no agent, even when it names one', async () => {
    const root = (await act(team, { do: 'post', channel: 'dev', text: 'a note' })) as Message
    await team.deliver()
    await act(team, { do: 'edit', id: root.id, text: `a note for @[${claude}]` })
    expect((await team.deliver()).failed).toBe(0)
    expect(runs()).toBe(0)
  })
})

describe('a link to a message', () => {
  const at = { channel: 'dev/web', thread: 4, re: null }
  it('opens its thread, and for a reply scrolls to the reply', () => {
    expect(linkTo('http://127.0.0.1:4310/', { ...at, id: 4 })).toBe('http://127.0.0.1:4310/?c=dev%2Fweb&t=4')
    expect(linkTo('http://127.0.0.1:4310/', { ...at, id: 9, re: 4 })).toBe('http://127.0.0.1:4310/?c=dev%2Fweb&t=4#m9')
  })
  it('reads back only the reply it names', () => {
    expect(linkedReply('#m9')).toBe(9)
    for (const hash of ['', '#m', '#m0', '#m9x', '#k=sesame', '#m-1']) expect(linkedReply(hash)).toBeNull()
  })
})
