import { afterEach, describe, expect, it, vi } from 'vitest'
import { read, Refused, write } from '../lib/client.ts'

// The page's calls to parade's routes. The network is the one boundary stood in for.
describe('a call to parade', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('says parade is not answering when the request never reaches it, not the browser\'s "Failed to fetch"', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch') }))
    const failed = await read('/api/snapshot').catch((error: unknown) => error)
    expect(failed).toBeInstanceOf(Refused)
    expect((failed as Refused).reason).toBe('unreachable')
    expect((failed as Refused).message).toBe('parade isn\'t answering. Is it still running?')
    await expect(write('/api/act', {})).rejects.toMatchObject({ reason: 'unreachable' })
  })

  it('still passes on what parade answered', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ error: { reason: 'refused', message: 'No.' } }, { status: 403 })))
    await expect(read('/api/snapshot')).rejects.toMatchObject({ reason: 'refused', message: 'No.' })
  })

  it('leaves a call the page itself cancelled as it was', async () => {
    const aborted = new DOMException('The operation was aborted.', 'AbortError')
    vi.stubGlobal('fetch', vi.fn(async () => { throw aborted }))
    await expect(read('/api/snapshot')).rejects.toBe(aborted)
  })
})
