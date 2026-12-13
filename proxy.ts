import {mobileHost} from './lib/mobile'
import { NextResponse, type NextRequest } from 'next/server'
import { policy } from './lib/csp'
import { answersFor } from './lib/host'

/**
 * Every request, before any page or route: one that came for another name is refused. What passes gets the
 * page's Content-Security-Policy with a nonce of its own, on the response for the browser and on the request
 * for the render, which reads the nonce from it and puts it on its scripts.
 */
export function proxy(request: NextRequest) {
  if (!answersFor(request.headers.get('host'), process.env.ALLOW_HOSTS) && !mobileHost(request.headers.get('host')) && !(request.nextUrl.pathname==='/api/fleet' && request.method==='POST' && request.headers.get('host')?.endsWith('.ts.net'))) {
    return new NextResponse('parade answers only for this machine. Name another host in ALLOW_HOSTS and set PARADE_KEY.', { status: 403 })
  }
  const value = policy({ nonce: Buffer.from(crypto.getRandomValues(new Uint8Array(18))).toString('base64'), dev: process.env.NODE_ENV !== 'production' })
  const headers = new Headers(request.headers)
  headers.set('content-security-policy', value)
  const response = NextResponse.next({ request: { headers } })
  response.headers.set('content-security-policy', value)
  return response
}

// Uploads are left out: Next reads a body that passes through here into memory and cuts it at 10 MB, under
// the board's 25 MB for a file. `/api/files` checks the Host itself, and answers with a file or JSON, never
// a page (a file that isn't a picture goes as a download, under a sandbox policy of its own: lib/files.ts).
export const config = { matcher: ['/((?!api/files).*)'] }
