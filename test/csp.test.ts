import { NextRequest } from 'next/server'
import { describe, expect, it } from 'vitest'
import { policy } from '../lib/csp.ts'
import { proxy } from '../proxy.ts'

/** A policy as a map of directive to its sources. */
const parse = (value: string): Map<string, string[]> =>
  new Map(value.split(';').map((part) => part.trim()).filter(Boolean).map((part) => {
    const [name, ...sources] = part.split(/\s+/)
    return [name!, sources]
  }))

describe('the page\'s Content-Security-Policy', () => {
  it('runs only scripts that carry this response\'s nonce, and never eval outside development', () => {
    const shipped = parse(policy({ nonce: 'abc123', dev: false }))
    expect(shipped.get('script-src')).toEqual(["'self'", "'nonce-abc123'", "'strict-dynamic'"])
    expect(parse(policy({ nonce: 'abc123', dev: true })).get('script-src')).toContain("'unsafe-eval'")
    for (const sources of shipped.values()) expect(sources).not.toContain("'unsafe-eval'")
    expect(shipped.get('script-src')).not.toContain("'unsafe-inline'")
  })

  it('locks down what is not the page\'s own', () => {
    const shipped = parse(policy({ nonce: 'n', dev: false }))
    expect(shipped.get('default-src')).toEqual(["'self'"])
    expect(shipped.get('object-src')).toEqual(["'none'"])
    expect(shipped.get('base-uri')).toEqual(["'none'"])
    expect(shipped.get('frame-ancestors')).toEqual(["'none'"])
    expect(shipped.get('form-action')).toEqual(["'self'"])
    expect(shipped.get('connect-src')).toEqual(["'self'"])
    expect(shipped.get('img-src')).toEqual(["'self'", 'data:', 'blob:'])
    // Would send every http preview, and the page itself on another device, to https.
    expect(shipped.has('upgrade-insecure-requests')).toBe(false)
  })

  it('opens any http or https address as a preview, as the README promises', () => {
    expect(parse(policy({ nonce: 'n', dev: false })).get('frame-src')).toEqual(['http:', 'https:'])
  })

  it('keeps inline styles, and so keeps the nonce out of style-src', () => {
    // A nonce beside 'unsafe-inline' makes a browser ignore 'unsafe-inline'.
    const styles = parse(policy({ nonce: 'n', dev: false })).get('style-src')
    expect(styles).toEqual(["'self'", "'unsafe-inline'"])
  })

  it('is one line a header can carry', () => {
    expect(policy({ nonce: 'n', dev: true })).not.toMatch(/[\r\n]/)
  })
})

const visit = (host: string, path = '/') => new NextRequest(`http://${host}${path}`, { headers: { host } })

describe('proxy', () => {
  it('puts a fresh nonce in the policy of each response, and hands the same policy to the render', () => {
    const first = proxy(visit('127.0.0.1:4310'))
    const second = proxy(visit('127.0.0.1:4310'))
    const value = first.headers.get('content-security-policy')
    expect(value).toBeTruthy()
    const nonce = (value: string | null) => value?.match(/'nonce-([^']+)'/)?.[1]
    expect(nonce(value)).toMatch(/^[A-Za-z0-9+/]{16,}={0,2}$/)
    expect(nonce(second.headers.get('content-security-policy'))).not.toBe(nonce(value))
    // Next reads the nonce from the request's own header, and adds it to the scripts it renders.
    expect(first.headers.get('x-middleware-request-content-security-policy')).toBe(value)
  })

  it('still refuses a name it was not told to answer for', () => {
    expect(proxy(visit('evil.test')).status).toBe(403)
  })
})
