import { describe, expect, it } from 'vitest'
import { refused } from '../lib/guard.ts'
import { hostNames, namedLinks } from '../lib/host.ts'

const request = (headers: Record<string, string>, method = 'GET') => new Request('http://x/api/act', { method, headers })

// A TLS passthrough (tailscale serve --tls-terminated-tcp) hands parade the bytes of the request as the
// browser sent them, on 127.0.0.1: Host is the tailnet name, Origin its https address, and nothing is added.
describe('a tailnet name, through a TLS passthrough', () => {
  const name = 'studio.tail1234.ts.net'
  const env = { ALLOW_HOSTS: name, PARADE_KEY: 'sesame' }
  const own = { host: name, origin: `https://${name}` }

  it('is answered with the key, and writes from its own https page', () => {
    expect(refused(request({ host: name, cookie: 'parade_key=sesame' }), {}, env)).toBeNull()
    expect(refused(request({ ...own, cookie: 'parade_key=sesame' }, 'POST'), { write: true }, env)).toBeNull()
  })

  it('is refused without the key, or with another one', () => {
    expect(refused(request({ host: name }), {}, env)?.status).toBe(401)
    expect(refused(request(own, 'POST'), { write: true }, env)?.status).toBe(401)
    expect(refused(request({ ...own, cookie: 'parade_key=wrong' }, 'POST'), { write: true }, env)?.status).toBe(401)
    expect(refused(request({ host: name, cookie: 'parade_key=sesame' }), {}, { ALLOW_HOSTS: name })?.status).toBe(401)
  })

  it('takes a write only from its own page', () => {
    expect(refused(request({ host: name, origin: 'https://evil.test', cookie: 'parade_key=sesame' }, 'POST'), { write: true }, env)?.status).toBe(403)
  })

  it('makes this machine\'s own name ask for the key too: whoever is on the tailnet can send Host: 127.0.0.1', () => {
    // The passthrough connects to 127.0.0.1 itself, so a request that names 127.0.0.1 may come from any peer.
    expect(refused(request({ host: '127.0.0.1:4310' }), {}, env)?.status).toBe(401)
    expect(refused(request({ host: 'localhost:4310', origin: 'http://localhost:4310' }, 'POST'), { write: true }, env)?.status).toBe(401)
    expect(refused(request({ host: '127.0.0.1:4310', cookie: 'parade_key=sesame' }), {}, env)).toBeNull()
    // With no other name, this machine is still answered without one.
    expect(refused(request({ host: '127.0.0.1:4310' }), {}, { ALLOW_HOSTS: ' , ', PARADE_STATE: process.env.PARADE_STATE })).toBeNull()
  })
})

describe('the links scripts/dev.ts prints', () => {
  it('reads the names given, however they were spelled', () => {
    expect(hostNames(' Studio.tail1234.ts.net, ,other.test ')).toEqual(['studio.tail1234.ts.net', 'other.test'])
    expect(hostNames(undefined)).toEqual([])
  })

  it('gives each an https link with the key after #', () => {
    expect(namedLinks(['studio.tail1234.ts.net'], 'k3y')).toEqual(['https://studio.tail1234.ts.net/#k=k3y'])
    expect(namedLinks([], 'k3y')).toEqual([])
  })
})
