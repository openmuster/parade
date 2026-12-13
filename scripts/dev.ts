// `pnpm dev`: the page, the host that wakes agents, and the server for their folders, as one command.
// `pnpm start` is the same over the production build (`pnpm build` first): `next start` in place of `next dev`.
//
//   pnpm dev                  the default board on this machine (~/.muster), for this machine only
//   pnpm start                the same, from the production build: no 'unsafe-eval' in the page's policy
//   pnpm demo                 a scratch board with a few threads on it (scripts/seed.ts)
//   PARADE_LAN=1 pnpm dev     also for other devices on your network, with a key in the link it prints
//   ALLOW_HOSTS=<name> pnpm dev   also by that name over HTTPS, through a TLS passthrough (tailscale serve)
//   PARADE_WAKE=0 pnpm dev    the page only: no agent is started
import { spawn, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, unlinkSync } from 'node:fs'
import { homedir, networkInterfaces } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { hostRunsWork } from '../lib/host-record.ts'
import { hostNames, namedLinks } from '../lib/host.ts'
import { engineRuns, ownerKey, pageEnv } from '../lib/key.ts'
import { serveWork, workCap } from '../lib/work.ts'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const env = process.env
const demo = process.argv.includes('--demo')
const prod = process.argv.includes('--prod')
if (prod && !existsSync(join(ROOT, '.next', 'BUILD_ID'))) {
  process.stderr.write('parade: no production build here. Run `pnpm build` first, then `pnpm start`.\n')
  process.exit(1)
}
if (demo) {
  const dir = env.PARADE_DEMO ?? join(homedir(), 'scratch', 'parade-demo')
  env.MUSTER_DIR = join(dir, 'board')
  env.PARADE_WORK = join(dir, 'work')
  env.PARADE_STATE = join(dir, 'state')
}
env.PARADE_ROOT = ROOT
env.PARADE_WORK ??= join(homedir(), 'scratch', 'parade', 'work')
env.PARADE_STATE ??= join(homedir(), 'scratch', 'parade', 'state')
env.NEXT_TELEMETRY_DISABLED = '1'
const port = Number(env.PARADE_PORT ?? 4310)
const workPort = Number(env.PARADE_WORK_PORT ?? port + 1)
env.PARADE_WORK_PORT = String(workPort)
mkdirSync(env.PARADE_WORK, { recursive: true })

// Names given in ALLOW_HOSTS mean something else answers under them and hands requests on to parade (a TLS
// passthrough on a tailnet). It connects from this machine, so this machine's own name proves nothing either:
// every request needs the key (lib/guard.ts).
const named = hostNames(env.ALLOW_HOSTS)
if (named.length) {
  env.PARADE_OPEN = '1'
  env.PARADE_KEY ??= randomBytes(18).toString('base64url')
}

let bind = '127.0.0.1'
if (env.PARADE_LAN === '1') {
  const address = Object.values(networkInterfaces()).flat().find((entry) => entry && entry.family === 'IPv4' && !entry.internal)?.address
  if (!address) {
    process.stderr.write('parade: PARADE_LAN=1, but this machine has no address on a network.\n')
    process.exit(1)
  }
  bind = '0.0.0.0'
  // Listening on the network: from here on a request's Host proves nothing, so every request needs the key.
  env.PARADE_OPEN = '1'
  env.ALLOW_HOSTS = [env.ALLOW_HOSTS, address].filter(Boolean).join(',')
  env.PARADE_KEY ??= randomBytes(18).toString('base64url')
  env.PARADE_SHARE = `http://${address}:${port}/#k=${env.PARADE_KEY}`
}

// The host runs approved work, and a sandboxed worker can reach 127.0.0.1: then the page asks for the key on this
// machine too, the key kept in the state folder so the link's cookie lasts (lib/key.ts). The agents' folders are
// served under a capability made from the key, which the page adds to a preview's address (lib/work.ts).
// Only then: a page that asks for the key while nothing runs work would lock its owner out for nothing.
const waking = engineRuns(env)
const childEnv = waking ? pageEnv(env) : env
childEnv.PARADE_WORK_CAP = workCap(childEnv.PARADE_KEY ?? ownerKey(env))

if (env.PARADE_DESKTOP && !env.MUSTER_URL) {
  const { board } = await import('@openmuster/muster')
  const local = board({})
  try {
    if (!(await local.channels()).channels.length) await local.createChannel({ path: 'lobby' })
  } finally { local.close() }
}
const controller = randomBytes(16).toString('hex')
if (waking) childEnv.PARADE_CONTROLLER = controller
const children = new Set<ChildProcess>()
let page: ChildProcess | undefined
let host: ChildProcess | undefined
const startHost = () => start('the host', [process.execPath, join(ROOT, 'host.ts')])
const start = (name: string, words: string[]): void => {
  const child = spawn(words[0]!, words.slice(1), { cwd: ROOT, env: childEnv as NodeJS.ProcessEnv, stdio: 'inherit' })
  children.add(child)
  if (name === 'the host') host = child
  else page = child
  child.on('exit', (code) => {
    children.delete(child)
    if (host === child) {
      host = undefined
      if (!stopping) process.stderr.write('parade: host offline. Reconnect in Settings.\n')
      return
    }
    if (stopping) return
    process.stderr.write(`parade: ${name} stopped (${code ?? 'signal'}).\n`)
    stop(1)
  })
}
let stopping = false
const stop = (code: number): void => {
  if (stopping) return
  stopping = true
  work.close()
  for (const child of children) child.kill('SIGTERM')
  // A draining Next server can retain browser sockets indefinitely. Reap only
  // this launcher's own web child before the launcher exits. Never kill agents.
  const web = page
  if (web && children.has(web)) {
    const deadline = setTimeout(() => {
      if (children.has(web)) web.kill('SIGKILL')
    }, 3000)
    web.once('exit', () => clearTimeout(deadline))
  }
  setTimeout(() => process.exit(code), 6000).unref()
  Promise.all([...children].map((child) => new Promise((done) => (child.exitCode !== null ? done(null) : child.once('exit', done))))).then(() => process.exit(code))
}
process.once('SIGINT', () => stop(130))
process.once('SIGTERM', () => stop(143))

const work = serveWork({ root: env.PARADE_WORK, port: workPort, host: bind, cap: childEnv.PARADE_WORK_CAP, env: childEnv })
start('the page', [join(ROOT, 'node_modules', '.bin', 'next'), prod ? 'start' : 'dev', '-H', bind, '-p', String(port)])
if (waking) {
  startHost()
  // Each controller consumes only its own request and only signals its own child.
  const reconnect = join(env.PARADE_STATE, 'reconnect-' + controller)
  setInterval(() => {
    if (stopping || !existsSync(reconnect)) return
    try { unlinkSync(reconnect) } catch { return }
    if (hostRunsWork(env)) return
    if (!host) return startHost()
    if (host.killed) return
    host.once('exit', () => { if (!stopping) startHost() })
    host.kill('SIGTERM')
  }, 500).unref()
}

if (!env.PARADE_DESKTOP) process.stderr.write(
  [
    '',
    `parade   http://127.0.0.1:${port}${env.PARADE_OPEN === '1' || childEnv.PARADE_KEY_LOCAL === '1' ? `/#k=${childEnv.PARADE_KEY}` : ''}`,
    env.PARADE_SHARE ? `         ${env.PARADE_SHARE}   (other devices: the link carries the key, and whoever has it can write here)` : null,
    ...namedLinks(named, childEnv.PARADE_KEY ?? '').map((link) => `         ${link}   (by its name, over HTTPS: a TLS passthrough on 443 to port ${port}, such as tailscale serve)`),
    `board    ${env.MUSTER_URL ?? join(env.MUSTER_DIR ?? join(homedir(), '.muster'), `${env.MUSTER_BOARD ?? 'main'}.db`)}`,
    `agents   ${waking ? 'woken when a person writes to them' : 'not started (PARADE_WAKE=0, or a board at a URL)'}; their folders: ${env.PARADE_WORK} at http://127.0.0.1:${workPort}/<agent>/`,
    '',
  ].filter((line) => line !== null).join('\n') + '\n',
)
