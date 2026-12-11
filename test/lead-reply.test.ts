import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { board, type Board } from '@openmuster/muster'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { leadReply } from '../scripts/lead-reply.ts'
import { agentEnv } from '../lib/wake.ts'

const BIN = join(import.meta.dirname, '..', 'bin', 'lead-reply')
let root: string
let folder: string
let team: Board
let env: Record<string, string>
let said: string[]

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'parade-lead-reply-')))
  folder = join(root, 'parade-lead')
  mkdirSync(folder)
  mkdirSync(join(root, 'config'))
  team = board({ dir: join(root, 'board') })
  // Lead's environment as a wake gives it: its profile, the board's folder, parade's bin and mu first on PATH.
  env = agentEnv({ PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', MUSTER_DIR: join(root, 'board'), MUSTER_CONFIG: join(root, 'config'), MUSTER_PROFILE: 'parade-lead' }) as Record<string, string>
  said = []
})
afterEach(() => {
  team.close()
  rmSync(root, { recursive: true, force: true })
})

const run = (args: string[]) => leadReply(args, { cwd: folder, env, err: (line) => said.push(line) })
const replies = async (id: number) => (await team.readThread({ id })).replies

describe('lead-reply: lead\'s only way to post', () => {
  it('posts reply.md from its folder to the thread, as lead, by the command on an agent\'s PATH', async () => {
    const id = (await team.post({ channel: 'work', text: 'a question' })).id
    writeFileSync(join(folder, 'reply.md'), 'lead says\n\n```parade-lead\n{"answer":"A"}\n```\n')
    const ran = spawnSync('lead-reply', [String(id)], { cwd: folder, env: env as NodeJS.ProcessEnv, encoding: 'utf8' })
    expect(ran.status).toBe(0)
    const [reply] = await replies(id)
    expect(reply?.text).toContain('{"answer":"A"}')
    expect(reply?.by.profile).toBe('parade-lead')
    expect(execFileSync('sh', ['-c', 'command -v lead-reply'], { env: env as NodeJS.ProcessEnv, encoding: 'utf8' }).trim()).toBe(realpathSync(BIN))
  })

  it('takes a thread number and nothing else', async () => {
    const id = (await team.post({ channel: 'work', text: 'a question' })).id
    writeFileSync(join(folder, 'reply.md'), 'hi')
    for (const args of [[], ['x'], ['-1'], ['1e3'], [`${id} `], ['--file', '/etc/passwd'], [String(id), '--file', join(root, 'secret')], [String(id), 'extra'], [String(id), '--as', 'claude']]) {
      expect(run(args)).toBe(2)
    }
    expect(said.every((line) => line.startsWith('usage: lead-reply <thread>'))).toBe(true)
    expect(await replies(id)).toEqual([])
  })

  it('refuses a reply.md that is a link, to a secret or anywhere, or a folder, and posts nothing', async () => {
    const id = (await team.post({ channel: 'work', text: 'a question' })).id
    const secret = join(root, 'id_rsa')
    writeFileSync(secret, 'PRIVATE KEY')
    symlinkSync(secret, join(folder, 'reply.md'))
    expect(run([String(id)])).toBe(1)
    expect(said.at(-1)).toContain('is a link')
    rmSync(join(folder, 'reply.md'))
    mkdirSync(join(folder, 'reply.md'))
    expect(run([String(id)])).toBe(1)
    rmSync(join(folder, 'reply.md'), { recursive: true })
    expect(run([String(id)])).toBe(1)
    expect(said.at(-1)).toContain('no reply.md')
    expect(await replies(id)).toEqual([])
  })
})
