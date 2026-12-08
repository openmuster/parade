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

export const read = async <T,>(path: string): Promise<T> => answer<T>(await fetch(path, { cache: 'no-store' }))

export const write = async <T,>(path: string, body: unknown): Promise<T> => answer<T>(await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }))

export const store = async <T,>(file: File): Promise<T> =>
  answer<T>(await fetch('/api/files', { method: 'POST', headers: { 'content-type': file.type || 'application/octet-stream', 'x-file-name': encodeURIComponent(file.name) }, body: file }))
