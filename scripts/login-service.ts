// A user LaunchAgent runs this from the installed web directory. Keep the
// environment as small as the optional launcher does, including on respawn.
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { homedir, tmpdir, userInfo } from 'node:os'
import { dirname, join } from 'node:path'
import { hostRunsWork } from '../lib/host-record.ts'

const resources = dirname(process.cwd())
const board = process.argv[2] ?? 'parade'
if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,62}$/.test(board)) throw Error('Invalid board name')
const state = join(homedir(), 'Library/Application Support/Parade', board)
const paths = readFileSync(join(resources, 'paths'), 'utf8').trim().split('\n')
const env = {
  HOME: homedir(), USER: userInfo().username, TMPDIR: tmpdir(), LANG: 'en_US.UTF-8',
  PATH: [resources, ...paths, '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin'].join(':'),
  MUSTER_BOARD: board, PARADE_SERVICE: 'login', PARADE_DESKTOP: process.argv[3] ?? randomUUID(),
  PARADE_STATE: state, PARADE_WORK: join(state, 'work'), PARADE_WORKTREES: join(state, 'trees'),
}
if (hostRunsWork(env)) throw Error('A host is already running on this board.')
process.umask(0o077)
for (const name of Object.keys(process.env)) delete process.env[name]
Object.assign(process.env, env)
process.argv.push('--prod')
await import('./dev.ts')
