// How the page's Start routes (app/api/jobs/sheet, app/api/jobs/start) answer: a refusal in the CLI's own words, the
// host down as 503, and anything else as every route answers it (lib/respond.ts).
import { DOWN, Refused } from './job-start.ts'
import { failed } from './respond.ts'

const STORE = { 'cache-control': 'no-store' }

export const jobError = (status: number, reason: string, message: string): Response => Response.json({ error: { reason, message } }, { status, headers: STORE })

/** A refusal from lib/job-start.ts: the host not running work is 503, the rest 400. */
export function jobFailed(error: unknown): Response {
  if (error instanceof Refused) return error.message === DOWN ? jobError(503, 'down', DOWN) : jobError(400, 'refused', error.message)
  return failed(error)
}

/** The body of a Start write: a JSON object with only `keys`, else why not. */
export async function jobBody(request: Request, keys: readonly string[]): Promise<Record<string, unknown> | Response> {
  if (!(request.headers.get('content-type') ?? '').startsWith('application/json')) return jobError(415, 'invalid', 'A write is JSON.')
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return jobError(400, 'invalid', 'A write is JSON.')
  }
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return jobError(400, 'invalid', `A Start is { ${keys.join(', ')} }.`)
  const extra = Object.keys(body).filter((key) => !keys.includes(key))
  if (extra.length) return jobError(400, 'invalid', `A Start is { ${keys.join(', ')} }, and takes nothing else: ${extra.join(', ')}. What runs is the card the sheet showed.`)
  return body as Record<string, unknown>
}
