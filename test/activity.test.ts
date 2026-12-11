import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { board, type Board } from '@openmuster/muster'
import { activityFile, claudeReader, follow, recorder, show, toolSummary, type Activity, type Working } from '../lib/activity.ts'
import { watchers } from '../lib/board.ts'
import { actorId } from '../lib/roster.ts'
import { brief, extraWords, isSessionId, sessionFile } from '../lib/wake.ts'

// A recording of a real Claude Code run (`--output-format stream-json --verbose --include-partial-messages`),
// with its paths and IDs replaced: it writes one file, then says "done".
const FIXTURE = join(import.meta.dirname, 'fixtures', 'claude-stream.jsonl')
const recorded = readFileSync(FIXTURE, 'utf8').split('\n').filter(Boolean)
const SESSION = '5e551017-0000-4000-8000-000000000001'

describe('reading what Claude Code prints', () => {
  it('finds the session, each tool with what it was run on, the text as it is written, and how it ended', () => {
    const read = claudeReader()
    const all = recorded.map((line) => read(line)!)
    expect(all.find((parsed) => parsed.session)?.session).toBe(SESSION)
    expect(all.at(-1)?.result).toMatchObject({ ok: true })
    expect(all.at(-1)?.result?.cost).toBeGreaterThan(0)
    expect(all.flatMap((parsed) => parsed.happened)).toEqual([
      { kind: 'turn' },
      { kind: 'tool', name: 'Write', what: 'note.txt' },
      { kind: 'tool-done', ok: true },
      { kind: 'turn' },
      { kind: 'text', text: 'done' },
    ])
  })
  it('says a message\'s text once, whether it came in pieces or whole', () => {
    const whole = claudeReader()
    const message = JSON.stringify({ type: 'assistant', message: { id: 'm1', content: [{ type: 'text', text: 'all at once' }] } })
    expect(whole(message)?.happened).toEqual([{ kind: 'turn' }, { kind: 'text', text: 'all at once' }])
    const pieces = claudeReader()
    pieces(JSON.stringify({ type: 'stream_event', event: { type: 'message_start', message: { id: 'm1' } } }))
    pieces(JSON.stringify({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'all at once' } } }))
    expect(pieces(message)?.happened).toEqual([])
  })
  it('leaves out a subagent\'s events, a failed tool is failed, and a line that isn\'t JSON is not its own', () => {
    const read = claudeReader()
    expect(read(JSON.stringify({ type: 'assistant', parent_tool_use_id: 'toolu_1', message: { id: 'm', content: [{ type: 'tool_use', name: 'Bash', input: { command: 'ls' } }] } }))?.happened).toEqual([])
    expect(read(JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', is_error: true }] } }))?.happened).toEqual([{ kind: 'tool-done', ok: false }])
    expect(read(JSON.stringify({ type: 'result', is_error: true }))?.result).toEqual({ ok: false, cost: null })
    expect(read('Warning: something printed in passing')).toBeNull()
    expect(read('"a string"')).toBeNull()
  })
  it('says a tool call in a few words, and never a file\'s contents', () => {
    expect(toolSummary('Bash', { command: 'mu  reply 12\n"on it"' })).toBe('mu reply 12 "on it"')
    expect(toolSummary('Write', { file_path: '/work/claude/site/index.html', content: 'SECRET' })).toBe('index.html')
    expect(toolSummary('Grep', { pattern: 'TODO' })).toBe('TODO')
    expect(toolSummary('Bash', { command: 'x'.repeat(400) })).toHaveLength(160)
    expect(toolSummary('Other', null)).toBe('')
    // Redacted before it is cut short, so a token the cut would split is still found whole.
    expect(toolSummary('Bash', { command: `${'x '.repeat(70)}echo ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ` })).toMatch(/echo \[REDACTED\]$/)
  })
})

describe('what the page shows of it', () => {
  const at = (activity: Record<string, unknown>, when = 1) => ({ ...activity, at: when }) as Activity
  it('builds up steps and text, starts the text over at each new message, and clears when the wake is done', () => {
    let now: Working | null = null
    for (const activity of [
      at({ kind: 'start', resumed: true }, 100),
      at({ kind: 'turn' }),
      at({ kind: 'text', text: 'Reading ' }),
      at({ kind: 'text', text: 'the thread.' }),
      at({ kind: 'tool', name: 'Bash', what: 'mu read 2' }),
      at({ kind: 'tool-done', ok: true }),
      at({ kind: 'tool', name: 'Write', what: 'index.html' }),
    ]) now = show(now, 'claude', activity)
    expect(now).toEqual({ profile: 'claude', since: 100, resumed: true, text: 'Reading the thread.', steps: [{ name: 'Bash', what: 'mu read 2', state: 'ok' }, { name: 'Write', what: 'index.html', state: 'running' }] })
    now = show(now, 'claude', at({ kind: 'turn' }))
    expect(now?.text).toBe('')
    expect(show(now, 'claude', at({ kind: 'done', ok: true }))).toBeNull()
  })
  it('shows nothing for activity with no start: a file read from the middle', () => {
    expect(show(null, 'claude', at({ kind: 'text', text: 'x' }))).toBeNull()
  })
})

describe('following a thread\'s activity', () => {
  let dir: string
  beforeEach(() => void (dir = mkdtempSync(join(tmpdir(), 'parade-activity-'))))
  afterEach(() => rmSync(dir, { recursive: true, force: true }))
  const next = async (reader: ReadableStreamDefaultReader<Uint8Array>): Promise<string> => new TextDecoder().decode((await reader.read()).value)

  it('sends what is there, then what is written, only for that thread, and reads a file that was started over from its start', async () => {
    const record = recorder(activityFile(dir, 7, 'claude'), () => 5)
    record({ kind: 'start', resumed: false })
    recorder(activityFile(dir, 70, 'claude'))({ kind: 'start', resumed: false })
    const reader = follow(dir, 7, { every: 10 }).getReader()
    await next(reader)
    expect(await next(reader)).toBe(`data: ${JSON.stringify({ profile: 'claude', activity: { kind: 'start', resumed: false, at: 5 } })}\n\n`)
    // A word is sent once it is whole: a space ends it (and the rest is in the redaction tests below).
    record({ kind: 'text', text: 'hi ' })
    expect(await next(reader)).toContain('"text":"hi "')
    recorder(activityFile(dir, 7, 'claude'), () => 9)({ kind: 'start', resumed: true })
    expect(await next(reader)).toContain('"resumed":true,"at":9')
    await reader.cancel()
  })
  it('says a wake is over when its process is gone without saying so, once', async () => {
    const record = recorder(activityFile(dir, 7, 'claude'), () => 5)
    record({ kind: 'start', resumed: false, pid: 4242 })
    let running = true
    const reader = follow(dir, 7, { every: 10, alive: () => running }).getReader()
    await next(reader)
    expect(await next(reader)).toContain('"kind":"start"')
    record({ kind: 'text', text: 'still here ' })
    expect(await next(reader)).toContain('still here')
    running = false
    expect(await next(reader)).toContain('"kind":"done","ok":false')
    record({ kind: 'text', text: 'late ' })
    expect(await next(reader)).toContain('late')
    await reader.cancel()
  })
  /** Every event `follow` sends until `enough` holds of them: the raw lines, and what the page's fold makes of them. */
  const followed = async (thread: number, enough: (sent: string, working: Working | null) => boolean): Promise<{ sent: string; working: Working | null }> => {
    const reader = follow(dir, thread, { every: 10 }).getReader()
    let sent = ''
    let working: Working | null = null
    const decode = new TextDecoder()
    const until = Date.now() + 5_000
    try {
      while (Date.now() < until) {
        const chunk = await Promise.race([reader.read(), new Promise<null>((done) => setTimeout(() => done(null), 200))])
        if (chunk?.value) {
          const text = decode.decode(chunk.value)
          sent += text
          for (const [, data] of text.matchAll(/^data: (.*)$/gm)) {
            const { profile, activity } = JSON.parse(data!) as { profile: string; activity: Activity }
            working = show(working, profile, activity)
          }
        }
        if (enough(sent, working)) break
      }
    } finally {
      await reader.cancel()
    }
    return { sent, working }
  }
  it('an activity item with a token shows [REDACTED]', async () => {
    const record = recorder(activityFile(dir, 7, 'claude'))
    record({ kind: 'start', resumed: false })
    record({ kind: 'text', text: 'Using sk-ant-api03-abcdefghijklmnopqrstuvwx to call it. ' })
    const { sent, working } = await followed(7, (_, now) => !!now?.text.includes('call it'))
    expect(working?.text).toBe('Using [REDACTED] to call it. ')
    expect(sent).not.toContain('sk-ant-api03')
  })
  it('redacts a token that comes in pieces, and never sends the start of one before it is whole', async () => {
    const record = recorder(activityFile(dir, 8, 'claude'))
    record({ kind: 'start', resumed: false })
    record({ kind: 'turn' })
    record({ kind: 'text', text: 'The key is ghp_ABCDEF' })
    // A read that ends here, mid-token, shows the words before it and none of the token.
    const early = await followed(8, (_, now) => !!now?.text.includes('key is'))
    expect(early.working?.text).toBe('The key is ')
    expect(early.sent).not.toContain('ghp_')
    record({ kind: 'text', text: 'GHIJKLMNOPQRSTUVWXYZ and GITHUB_TOKEN=' })
    record({ kind: 'text', text: 'abc123def456 ' })
    record({ kind: 'tool', name: 'Bash', what: 'export AWS_SECRET=hunter2hunter2' })
    const { sent, working } = await followed(8, (_, now) => (now?.steps.length ?? 0) > 0)
    expect(working?.text).toBe('The key is [REDACTED] and GITHUB_TOKEN=[REDACTED] ')
    expect(working?.steps).toEqual([{ name: 'Bash', what: 'export AWS_SECRET=[REDACTED]', state: 'running' }])
    for (const leak of ['ghp_', 'GHIJKLMNOP', 'abc123', 'hunter2']) expect(sent).not.toContain(leak)
  })
  it('shows a turn\'s last word once something follows it, and starts the next turn clean', async () => {
    const record = recorder(activityFile(dir, 9, 'claude'))
    record({ kind: 'start', resumed: false })
    record({ kind: 'text', text: 'Reading the thread' })
    record({ kind: 'tool', name: 'Bash', what: 'mu read 9' })
    record({ kind: 'turn' })
    record({ kind: 'text', text: 'Done now. ' })
    const { working } = await followed(9, (_, now) => !!now?.text.includes('Done'))
    expect(working?.text).toBe('Done now. ')
    expect(working?.steps.map((step) => step.what)).toEqual(['mu read 9'])
  })
  it('keeps a word a step released: what follows in the same read takes nothing back', async () => {
    const record = recorder(activityFile(dir, 10, 'claude'))
    record({ kind: 'start', resumed: false })
    record({ kind: 'text', text: 'Let me read the file:' })
    record({ kind: 'tool', name: 'Read', what: 'a.ts' })
    const { sent, working } = await followed(10, (_, now) => (now?.steps.length ?? 0) > 0)
    // Wait a few more looks: a later look must not take the word back either.
    const later = await followed(10, () => false)
    for (const said of [sent, later.sent]) expect(said).not.toContain('"kind":"turn"')
    expect(working?.text).toBe('Let me read the file:')
    expect(later.working?.text).toBe('Let me read the file:')
  })
  it('keeps a file only its owner can read, and stops following a session that writes without end, but still ends it', () => {
    const file = activityFile(dir, 1, 'claude')
    const record = recorder(file)
    expect(existsSync(file)).toBe(true)
    for (let i = 0; i < 700; i++) record({ kind: 'text', text: 'x'.repeat(1000) })
    record({ kind: 'done', ok: true })
    const lines = readFileSync(file, 'utf8').trim().split('\n')
    expect(lines.length).toBeLessThan(600)
    expect(JSON.parse(lines.at(-1)!)).toMatchObject({ kind: 'done' })
  })
})

describe('a wake with an agent whose output parade reads', () => {
  let dir: string
  let team: Board
  let claude: string
  const args = () => readFileSync(join(dir, 'args.log'), 'utf8').trim().split('\n')
  const kept = (thread: number): string | null => {
    const file = sessionFile(process.env, thread, 'claude')
    return existsSync(file) ? readFileSync(file, 'utf8').trim() : null
  }
  const keep = (thread: number, value: string): void => {
    mkdirSync(join(dir, 'state', 'sessions'), { recursive: true })
    writeFileSync(sessionFile(process.env, thread, 'claude'), value)
  }
  const stub = (body: string) => {
    writeFileSync(join(dir, 'agent.sh'), `#!/bin/sh\necho "$*" >> ${join(dir, 'args.log')}\ncat > ${join(dir, 'stdin.log')}\n${body}\n`)
    chmodSync(join(dir, 'agent.sh'), 0o755)
  }
  beforeEach(async () => {
    dir = realpathSync(mkdtempSync(join(tmpdir(), 'parade-stream-')))
    stub(`cat ${FIXTURE}\nmu reply "$MUSTER_THREAD" "on it" > /dev/null`)
    process.env.PARADE_AGENT = join(dir, 'agent.sh')
    process.env.PARADE_WORK = join(dir, 'work')
    process.env.PARADE_STATE = join(dir, 'state')
    team = board({ dir: join(dir, 'board'), watch: watchers() })
    claude = actorId((await team.whoami()).principal, 'claude')
    await team.deliver()
  })
  afterEach(() => {
    team.close()
    rmSync(dir, { recursive: true, force: true })
    for (const name of ['PARADE_AGENT', 'PARADE_WORK', 'PARADE_STATE']) delete process.env[name]
  })

  it('records the work as it happens, keeps the session on the thread, and carries it on at the next wake with the pointer alone', async () => {
    const root = await team.post({ channel: 'dev', text: `@[${claude}] first` })
    await team.deliver()
    const file = activityFile(join(dir, 'state', 'activity'), root.id, 'claude')
    const kinds = readFileSync(file, 'utf8').trim().split('\n').map((line) => (JSON.parse(line) as Activity).kind)
    expect(kinds).toEqual(['start', 'turn', 'tool', 'tool-done', 'turn', 'text', 'done'])
    expect(kept(root.id)).toBe(SESSION)
    // Nothing of it is on the board, where anyone who writes there could change it.
    expect(JSON.stringify((await team.readThread({ id: root.id })).message.labels)).not.toContain(SESSION)
    expect(args()[0]).toContain('--output-format stream-json')
    expect(args()[0]).not.toContain('--resume')
    expect(readFileSync(join(dir, 'stdin.log'), 'utf8')).toContain('How to behave on the board')

    await team.reply({ to: root.id, text: 'and second' })
    await team.deliver()
    expect(args()[1]).toContain(`--resume ${SESSION}`)
    const told = readFileSync(join(dir, 'stdin.log'), 'utf8')
    expect(told).toContain(`mu read ${root.id}`)
    expect(told).not.toContain('How to behave on the board')
    expect((await team.readThread({ id: root.id })).replies.filter((reply) => reply.by.profile === 'claude')).toHaveLength(2)
  })

  it('takes a thread\'s session only from its own file: a label naming another thread\'s session carries nothing over', async () => {
    const first = await team.post({ channel: 'dev', text: `@[${claude}] a private matter` })
    await team.deliver()
    expect(kept(first.id)).toBe(SESSION)
    // Anyone who can write on the board, an agent included, can set a label. It is not where sessions are read from.
    const second = await team.post({ channel: 'dev', text: 'elsewhere' })
    await team.label({ id: second.id, set: { 'parade-session-claude': SESSION } })
    await team.reply({ to: second.id, text: `@[${claude}] go` })
    await team.deliver()
    expect(args()[1]).not.toContain('--resume')
  })

  it('never hands the agent a kept value that could be read as a flag', async () => {
    const root = await team.post({ channel: 'dev', text: 'plans' })
    keep(root.id, '--dangerously-skip-permissions')
    await team.reply({ to: root.id, text: `@[${claude}] go` })
    await team.deliver()
    expect(args()[0]).not.toContain('--resume')
    expect(args()[0]).not.toContain('dangerously')
    for (const value of ['--x', '-r', 'a b', 'a;b', '', 'x'.repeat(200), 7]) expect(isSessionId(value)).toBe(false)
    expect(isSessionId(SESSION)).toBe(true)
  })

  it('starts a new session, once, when the one it was to carry on is gone', async () => {
    // Whatever it says about why: the wording is the agent's, and may change.
    stub(`case "$*" in *--resume*) echo "this session is from a newer version" >&2; exit 1;; esac\ncat ${FIXTURE}\nmu reply "$MUSTER_THREAD" "fresh" > /dev/null`)
    const root = await team.post({ channel: 'dev', text: 'plans' })
    keep(root.id, 'gone-session')
    const ask = await team.reply({ to: root.id, text: `@[${claude}] go` })
    await team.deliver()
    expect(args()).toHaveLength(2)
    expect(args()[0]).toContain('--resume gone-session')
    expect(args()[1]).not.toContain('--resume')
    const thread = await team.readThread({ id: root.id })
    expect(kept(root.id)).toBe(SESSION)
    expect(thread.replies.find((reply) => reply.id === ask.id)?.reactions.warning).toBeUndefined()
    expect(readFileSync(join(dir, 'stdin.log'), 'utf8')).toContain('How to behave on the board')
  })

  it('forgets a session that failed part-way, without doing the work again', async () => {
    const root = await team.post({ channel: 'dev', text: `@[${claude}] first` })
    await team.deliver()
    stub(`echo '{"type":"assistant","message":{"id":"m","content":[{"type":"tool_use","name":"Bash","input":{"command":"mu read 1"}}]}}'\nexit 2`)
    const ask = await team.reply({ to: root.id, text: 'and second' })
    await team.deliver()
    expect(args()).toHaveLength(2)
    const thread = await team.readThread({ id: root.id })
    expect(kept(root.id)).toBeNull()
    expect(thread.replies.find((reply) => reply.id === ask.id)?.reactions.warning).toEqual([claude])
  })

  it('is over when the agent exits, though something it left running still holds its output', async () => {
    stub(`cat ${FIXTURE}\nmu reply "$MUSTER_THREAD" "on it" > /dev/null\n(sleep 20) &`)
    const root = await team.post({ channel: 'dev', text: `@[${claude}] go` })
    const began = Date.now()
    await team.deliver()
    expect(Date.now() - began).toBeLessThan(8000)
    expect(kept(root.id)).toBe(SESSION)
  })

  it('marks the message when the agent reports an error though it exited cleanly, and keeps no session from it', async () => {
    stub(`echo '{"type":"system","subtype":"init","session_id":"bad-run"}'\necho '{"type":"result","is_error":true,"session_id":"bad-run"}'`)
    const root = await team.post({ channel: 'dev', text: `@[${claude}] go` })
    await team.deliver()
    const message = (await team.readThread({ id: root.id })).message
    expect(message.reactions.warning).toEqual([claude])
    expect(kept(root.id)).toBeNull()
  })

  it('tells only an agent whose output it reads how to print', () => {
    expect(extraWords({ profile: 'x', name: 'X', colour: '', command: [] }, 'abc')).toEqual([])
    expect(extraWords({ profile: 'x', name: 'X', colour: '', command: [], stream: 'claude' }, null)).not.toContain('--resume')
    expect(brief(3, 'claude', {}, 'RULES', true)).not.toContain('RULES')
    expect(brief(3, 'claude', {}, 'RULES', true)).toContain('mu reply 3')
    // Lead has no mu reply: its pointer names lead-reply (N2).
    expect(brief(3, 'parade-lead', {}, 'RULES', true)).toContain('lead-reply 3')
    expect(brief(3, 'parade-lead', {}, 'RULES', true)).not.toContain('mu reply')
  })
})
