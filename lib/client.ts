// What the page's scripts use to talk to parade's own routes. Browser only.

export class Refused extends Error {
  reason: string
  constructor(reason: string, message: string) {
    super(message)
    this.reason = reason
  }
}

async function answer<T>(response: Response): Promise<T> {
  const body = (await response.json().catch(() => null)) as { ok?: T; error?: { reason: string; message: string } } | null
  if (!response.ok || !body || body.error) throw new Refused(body?.error?.reason ?? 'unreachable', body?.error?.message ?? `parade answered ${response.status}.`)
  return body.ok as T
}

/**
 * A request that never reached parade (it stopped, or the network dropped) is said in parade's words, not the
 * browser's ("Failed to fetch", "Load failed"). One the page cancelled itself stays an AbortError.
 */
async function reach(path: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(path, init)
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error
    throw new Refused('unreachable', 'parade isn\'t answering. Is it still running?')
  }
}

export const read = async <T,>(path: string, signal?: AbortSignal): Promise<T> => answer<T>(await reach(path, { cache: 'no-store', signal }))

export const write = async <T,>(path: string, body: unknown): Promise<T> => answer<T>(await reach(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }))

export const store = async <T,>(file: File): Promise<T> =>
  answer<T>(await reach('/api/files', { method: 'POST', headers: { 'content-type': file.type || 'application/octet-stream', 'x-file-name': encodeURIComponent(file.name) }, body: file }))
