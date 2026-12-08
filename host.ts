// parade's watchers, in a process of their own beside the page: `pnpm host` (node host.ts). It holds each
// watcher's lease, so of any number of hosts on one board, one wakes an agent at a time. Stopped with
// SIGTERM or SIGINT, it lets the wake in flight finish recording, then exits. (After muster's factory template.)
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { synced, team } from './lib/board.ts'
import { serveHooks } from './lib/hooks.ts'

process.env.PARADE_ROOT ??= dirname(fileURLToPath(import.meta.url))

let host: ReturnType<typeof team.start>
try {
  host = team.start({ log: (line) => process.stderr.write(`parade: ${line}\n`) })
} catch (error) {
  process.stderr.write(`parade: ${(error as Error).message}\n`)
  process.exit(1)
}
// With a sync declared, its webhooks are taken here, on a port of their own: the one thing to point a tunnel at.
const hookPort = Number(process.env.PARADE_HOOK_PORT ?? 4312)
const hooks = synced ? serveHooks(team, { port: hookPort }) : null
if (hooks) process.stderr.write(`parade: webhooks at http://127.0.0.1:${hookPort}/api/board/webhooks/lin\n`)
for (const [signal, code] of [['SIGTERM', 143], ['SIGINT', 130]] as const) {
  process.once(signal, () => {
    hooks?.close()
    host.stop()
    void host.done.finally(() => {
      team.close()
      process.exit(code)
    })
  })
}
process.stderr.write(`parade: ${team.watchers.map((watcher) => watcher.name).join(', ')} on ${(await team.whoami()).where}\n`)
await host.done
