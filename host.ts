import {instances,manage} from './lib/cloud.ts'
import {boardOf} from './lib/jobs.ts'
import {gateway} from './lib/fleet-gateway.ts'
import {availability} from './lib/availability.ts'
// parade's watchers, in a process of their own beside the page: `pnpm host` (node host.ts). It holds each
// watcher's lease, so of any number of hosts on one board, one wakes an agent at a time. Beside them it runs
// approved work (lib/engine.ts): a local `mu serve` for the workers, and the supervisor, fed every board event.
// Stopped with SIGTERM or SIGINT, it stops starting runs (those going finish on their own), stops the serve, lets
// the wake in flight finish recording, then exits. (After muster's factory template.)
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { synced, team } from './lib/board.ts'
import { startEngine, type Engine } from './lib/engine.ts'
import { serveHooks } from './lib/hooks.ts'
import { startDelivery } from './lib/conversation.ts'
import { eventHost } from './lib/event-host.ts'
import { ownerKey } from './lib/key.ts'

process.env.PARADE_ROOT ??= dirname(fileURLToPath(import.meta.url))
const log = (line: string): void => void process.stderr.write(`parade: ${line}\n`)

let host: ReturnType<typeof team.start>
try {
  host = team.start({ log })
  if (!process.env.MUSTER_URL) startDelivery(team)
} catch (error) {
  log((error as Error).message)
  process.exit(1)
}
// With a sync declared, its webhooks are taken here, on a port of their own: the one thing to point a tunnel at.
async function sweep(){
  try{
    const list=instances()
    if(list.length){
      const board=await boardOf(team)
      await Promise.allSettled(list.map(vm=>manage(vm.id,'sweep',board)))
    }
  }catch{log('Cloud cleanup needs attention in Settings → Machines.')}
}
const cleaner=process.env.MUSTER_URL?undefined:setInterval(sweep,30000)
const stopGateway=process.env.MUSTER_URL?undefined:gateway()
const stopAwake=process.env.MUSTER_URL?undefined:availability()
const stopEvents = process.env.MUSTER_URL ? undefined : eventHost(team,log)
const hookPort = Number(process.env.PARADE_HOOK_PORT ?? 4312)
const hooks = synced ? serveHooks(team, { port: hookPort }) : null
if (hooks) log(`webhooks at http://127.0.0.1:${hookPort}/api/board/webhooks/lin`)
// A host started on its own, asked to keep the page keyed, has no key from `pnpm dev`: it takes the owner's, made once.
if (process.env.PARADE_KEY_LOCAL === '1' && !process.env.PARADE_KEY) {
  process.env.PARADE_KEY = ownerKey()
  log(`the page's key, for a page started with PARADE_KEY_LOCAL=1 and this PARADE_KEY: http://127.0.0.1:${process.env.PARADE_PORT ?? 4310}/#k=${process.env.PARADE_KEY}`)
}
// A board at a URL runs no watchers here, and no work either.
const engine: Promise<Engine | null> = process.env.MUSTER_URL
  ? Promise.resolve(null)
  : startEngine({
      team,
      port: process.env.PARADE_JOB_TEST === '1' && process.env.PARADE_TEST_PORT ? Number(process.env.PARADE_TEST_PORT) : undefined,
      dir: process.env.MUSTER_DIR ?? join(homedir(), '.muster'), log,
    }).catch((error: unknown) => {
      log(`approved work isn't run: ${(error as Error).message}`)
      return null
    })
/** How long a stop may take before the host exits regardless: dev.ts gives its children 6 s, so a bit beyond that. */
const STOP_DEADLINE_MS = 10_000
for (const [signal, code] of [['SIGTERM', 143], ['SIGINT', 130]] as const) {
  process.once(signal, () => {
    // A stop that hangs must not leave a host behind: a second one would find this one's watchers and serve still up.
    setTimeout(() => {
      log(`still stopping after ${STOP_DEADLINE_MS / 1000}s: exiting anyway`)
      process.exit(code)
    }, STOP_DEADLINE_MS).unref()
    clearInterval(cleaner)
    stopGateway?.()
    stopAwake?.()
    stopEvents?.()
    hooks?.close()
    host.stop()
    void engine
      .then((running) => running?.stop())
      .catch((error: unknown) => log(`stopping approved work: ${(error as Error).message}`))
      .finally(() =>
        host.done.finally(() => {
          team.close()
          process.exit(code)
        }),
      )
  })
}
log(`${team.watchers.map((watcher) => watcher.name).join(', ')} on ${(await team.whoami()).where}`)
await host.done
