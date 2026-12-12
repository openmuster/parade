import { createHmac } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { serveWork, workCap } from '../lib/work.ts'

let root: string
let server: Server
let base: string
const KEY = 'k'.repeat(24)

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'parade-work-'))
  mkdirSync(join(root, 'claude'))
  writeFileSync(join(root, 'claude', 'index.html'), '<p>hello</p>')
  server = serveWork({ root, port: 0, host: '127.0.0.1', cap: workCap(KEY) })
  await new Promise<void>((resolve) => server.once('listening', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()))
  rmSync(root, { recursive: true, force: true })
})

describe('the agents\' folders (R23)', () => {
  it('the capability is the key\'s HMAC of a fixed label, cut to 32 characters', () => {
    expect(workCap(KEY)).toBe(createHmac('sha256', KEY).update('parade-work-preview').digest('base64url').slice(0, 32))
    expect(workCap(KEY)).toHaveLength(32)
    expect(workCap('another-key-another-key!')).not.toBe(workCap(KEY))
  })

  it('answers 404 to any method without the capability, and never sends a referrer (fix round 2)', async () => {
    for (const method of ['POST', 'PUT', 'DELETE']) expect((await fetch(`${base}/claude/`, { method })).status).toBe(404)
    expect((await fetch(`${base}/${workCap(KEY)}/claude/`, { method: 'POST' })).status).toBe(405)
    for (const path of ['/claude/', `/${workCap(KEY)}/claude/`, `/${workCap(KEY)}/nothing`]) {
      expect((await fetch(`${base}${path}`)).headers.get('referrer-policy')).toBe('no-referrer')
    }
  })

  it('serves a folder only under the capability: without it, or with another, nothing is there', async () => {
    expect((await fetch(`${base}/claude/`)).status).toBe(404)
    expect((await fetch(`${base}/${workCap('another-key-another-key!')}/claude/`)).status).toBe(404)
    expect((await fetch(`${base}/${workCap(KEY)}`)).status).toBe(404)
    const page = await fetch(`${base}/${workCap(KEY)}/claude/`)
    expect(page.status).toBe(200)
    expect(await page.text()).toBe('<p>hello</p>')
  })
})

it('uses the signed-in page environment when the launcher itself has no key',async()=>{
 const preview=serveWork({root,port:0,host:'127.0.0.1',cap:workCap(KEY),env:{PARADE_KEY_LOCAL:'1',PARADE_KEY:KEY}})
 await new Promise<void>(resolve=>preview.once('listening',resolve))
 try{
  const path='http://127.0.0.1:'+(preview.address() as AddressInfo).port+'/'+workCap(KEY)+'/claude/'
  expect((await fetch(path)).status).toBe(401)
  const response=await fetch(path,{headers:{cookie:'parade_key='+KEY}})
  expect(response.status).toBe(200)
  expect(await response.text()).toContain('hello')
 }finally{preview.close()}
})
