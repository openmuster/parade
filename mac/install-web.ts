// Install a fresh, private build as a login service for this user only.
import { randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { hostRunsWork } from '../lib/host-record.ts'

const instance = randomUUID()
const label = 'dev.openmuster.parade.web'
const domain = 'gui/' + process.getuid!()
const support = join(homedir(), 'Library/Application Support/Parade')
const agents = join(homedir(), 'Library/LaunchAgents')
const plist = join(agents, label + '.plist')
const link = join(support, 'Open Parade.webloc')
const log = join(support, 'web-service.log')
const board = process.argv[3] ?? 'parade'
const runtime = resolve(process.argv[2] ?? '')
const web = join(runtime, 'web')
if (process.platform !== 'darwin' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,62}$/.test(board)) throw Error('Expected macOS and a local board name')
if (!runtime.startsWith(support + '/web-') || !existsSync(join(web, '.next/BUILD_ID'))) throw Error('Build a release under Application Support/Parade/web-* first.')
const state = join(support, board)
if (hostRunsWork({ PARADE_STATE: state })) throw Error('Quit the existing Parade service after active work finishes.')
if (existsSync(plist) || existsSync(link)) throw Error('A previous installation exists. Keep its files until it is unloaded.')
process.umask(0o077)
mkdirSync(agents, { recursive: true })
const xml = (value: object) => execFileSync('/usr/bin/plutil', ['-convert', 'xml1', '-o', '-', '-'], { input: JSON.stringify(value) })
writeFileSync(plist, xml({
  Label: label, WorkingDirectory: web,
  ProgramArguments: [join(runtime, 'node'), 'scripts/login-service.ts', board, instance],
  RunAtLoad: true, KeepAlive: { SuccessfulExit: false }, ThrottleInterval: 15,
  StandardOutPath: log, StandardErrorPath: log, Umask: 0o077,
}), { flag: 'wx', mode: 0o600 })
execFileSync('/bin/launchctl', ['bootstrap', domain, plist])
const origin = 'http://127.0.0.1:4310/'
for (let i = 0; i < 60; i++) {
  await sleep(500)
  const ready = await fetch(origin + 'api/ready', { redirect: 'error', signal: AbortSignal.timeout(1500) }).catch(() => null)
  if (!ready?.ok || await ready.text() !== instance) continue
  const file = join(state, 'key')
  if (!existsSync(file) || (statSync(file).mode & 0o077)) continue
  const key = readFileSync(file, 'utf8').trim()
  // Only release the private link after this board's authenticated service answers.
  const response = await fetch(origin + 'api/workspace', {
    headers: { cookie: 'parade_key=' + key }, redirect: 'error', signal: AbortSignal.timeout(1500),
  }).catch(() => null)
  if (!response?.ok) continue
  const { ok } = await response.json()
  if (ok?.service?.board !== board || !ok.managed) continue
  writeFileSync(link, xml({ URL: origin + '#k=' + key }), { flag: 'wx', mode: 0o600 })
  console.log('Parade is ready.', ok.online ? 'Host online.' : 'Check Settings to reconnect.')
  execFileSync('/usr/bin/open', [link])
  process.exit(0)
}
throw Error('Service did not become ready. Check ' + log)
