// Where a synced platform's webhooks arrive: a small server of its own, on its own port, that answers one
// kind of request and nothing else. It is the only part of parade meant to be reached from outside, through
// a tunnel or a proxy, and that is why it is apart: the page, the board's routes and the agents' folders are
// on other ports, and pointing a tunnel at this one opens none of them. muster checks each webhook's
// signature against the secret before anything in it lands on the board.
import { createServer, type Server } from 'node:http'
import type { Board } from '@openmuster/muster'

const PATH = /^\/api\/board\/webhooks\/[a-z0-9_-]+$/i
// A webhook is a few kilobytes of JSON. Anything much larger is not one.
const MOST = 2 * 1024 * 1024
// A Host is a name and perhaps a port. Anything else in it (a slash, a `#`, an `@`) is someone trying to say
// where the request goes.
const HOST = /^[a-z0-9.-]+(:\d{1,5})?$/i

export function serveHooks(team: Pick<Board, 'fetch'>, options: { port: number; host?: string }): Server {
  const server = createServer((request, response) => {
    const path = (request.url ?? '').split('?')[0] ?? ''
    const nothing = (): void => void response.writeHead(404, { 'content-type': 'text/plain' }).end('Nothing here.')
    if (request.method !== 'POST' || !PATH.test(path)) return nothing()
    // Where the request is handed on to is built from a fixed address and the path that was just checked,
    // never from the Host it came with: `Host: x/api/board/post#` would otherwise name another route. The
    // Host is passed on only as a header, for muster to check against the names it answers for.
    const host = request.headers.host ?? ''
    if (!HOST.test(host)) return nothing()
    const target = new URL(path, 'http://127.0.0.1')
    if (target.pathname !== path || !PATH.test(target.pathname)) return nothing()
    const parts: Buffer[] = []
    let size = 0
    let refused = false
    request.on('data', (part: Buffer) => {
      if (refused) return
      size += part.length
      if (size > MOST) {
        refused = true
        response.writeHead(413, { 'content-type': 'text/plain' }).end('Too large for a webhook.')
        request.destroy()
        return
      }
      parts.push(part)
    })
    request.on('end', () => {
      if (refused) return
      const headers = new Headers()
      for (const [name, value] of Object.entries(request.headers)) if (typeof value === 'string') headers.set(name, value)
      headers.set('host', host)
      void team
        .fetch(new Request(target, { method: 'POST', headers, body: Buffer.concat(parts) }))
        .then(async (answer) => response.writeHead(answer.status, { 'content-type': answer.headers.get('content-type') ?? 'text/plain' }).end(Buffer.from(await answer.arrayBuffer())))
        .catch(() => response.writeHead(500).end())
    })
  })
  server.listen(options.port, options.host ?? '127.0.0.1')
  return server
}
