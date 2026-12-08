// Serves the agents' folders, read-only, at an address of its own: `http://localhost:<port>/<profile>/...`.
// An agent that may only write files where it starts can still show a page: it writes `index.html` and
// labels a message `preview=http://localhost:<port>/<profile>/`. The address differs from parade's by its
// port, so a page an agent wrote is another site to the browser: it can't read parade or write through it.
import { createReadStream, realpathSync, statSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { extname, join, resolve, sep } from 'node:path'
import { refused } from './guard.ts'

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8', '.woff2': 'font/woff2', '.ico': 'image/x-icon',
}

/** The file a path names under `root`, or null: never one outside it (by `..` or by a link), never a dotfile. */
export function fileFor(root: string, path: string): string | null {
  let decoded: string
  try {
    decoded = decodeURIComponent(path.split('?')[0]!)
  } catch {
    return null
  }
  if (decoded.includes('\0') || decoded.split('/').some((part) => part.startsWith('.'))) return null
  try {
    const base = realpathSync(root)
    let file = realpathSync(resolve(join(base, decoded)))
    if (file !== base && !file.startsWith(base + sep)) return null
    if (statSync(file).isDirectory()) {
      file = realpathSync(join(file, 'index.html'))
      if (!file.startsWith(base + sep)) return null
    }
    return statSync(file).isFile() ? file : null
  } catch {
    return null
  }
}

export function serveWork(options: { root: string; port: number; host: string }): Server {
  const server = createServer((request, response) => {
    const headers = new Headers()
    for (const [name, value] of Object.entries(request.headers)) if (typeof value === 'string') headers.set(name, value)
    // The same question parade's own routes ask: this machine, or a named host with the key.
    const no = refused(new Request('http://work/', { headers }))
    if (no) return void response.writeHead(no.status, { 'content-type': 'text/plain' }).end('Not for you.')
    if (request.method !== 'GET' && request.method !== 'HEAD') return void response.writeHead(405).end()
    const file = fileFor(options.root, request.url ?? '/')
    if (!file) return void response.writeHead(404, { 'content-type': 'text/plain' }).end('Nothing here.')
    response.writeHead(200, { 'content-type': TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream', 'x-content-type-options': 'nosniff', 'cache-control': 'no-store' })
    if (request.method === 'HEAD') return void response.end()
    createReadStream(file).pipe(response)
  })
  server.listen(options.port, options.host)
  return server
}
