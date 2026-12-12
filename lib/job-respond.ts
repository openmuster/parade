// How the page's Start routes (app/api/jobs/sheet, app/api/jobs/start) answer: a refusal in the CLI's own words but
// where those name a job or pnpm job, which the page says as work, the host down as 503, and anything else as every route answers it (lib/respond.ts).
import { DOWN, JobLeft, OTHER_BOARD_CLI, OTHER_BOARD_PAGE, Refused, TooManyNonces } from './job-start.ts'
import { failed } from './respond.ts'

const STORE = { 'cache-control': 'no-store' }

/** The most a Start's body may be: a card is a few KB. */
export const BODY_MAX = 1024 * 1024

/**
 * parade's folder as the page has it: PARADE_ROOT, which `pnpm dev` sets, as the page is bundled. Undefined without
 * it, for lib/job-start.ts to fall back on its own place.
 */
export const pageRoot = (): string | undefined => process.env.PARADE_ROOT || undefined

export const jobError = (status: number, reason: string, message: string): Response => Response.json({ error: { reason, message } }, { status, headers: STORE })

/** A refusal from lib/job-start.ts: the host not running work is 503, the rest 400, in the page's words. */
export function jobFailed(error: unknown): Response {
  if (error instanceof TooManyNonces) return jobError(429, 'busy', error.message)
  if (error instanceof Refused) {
    if (error.message === DOWN) return jobError(503, 'down', 'The local host isn’t responding. Open Settings to check the connection, then try again.')
    const said = error instanceof JobLeft ? error.page : error.message.endsWith(OTHER_BOARD_CLI) ? `${error.message.slice(0, -OTHER_BOARD_CLI.length)}${OTHER_BOARD_PAGE}` : error.message
    return jobError(400, 'refused', said)
  }
  return failed(error)
}

/** The body of a job write (sheet, start, propose): a JSON object with only `keys`, else why not. `note` is said after an extra field. */
export async function jobBody(request: Request, keys: readonly string[], note?: string): Promise<Record<string, unknown> | Response> {
  if (!(request.headers.get('content-type') ?? '').startsWith('application/json')) return jobError(415, 'invalid', 'A write is JSON.')
  const big = (): Response => jobError(413, 'size', `This write is at most ${BODY_MAX / 1024 / 1024} MB.`)
  if (Number(request.headers.get('content-length') ?? 0) > BODY_MAX) return big()
  // Read a piece at a time, and stopped past the limit: nothing is parsed that is too big to be a card.
  const pieces: Uint8Array[] = []
  let size = 0
  const reader = request.body?.getReader()
  if (reader) {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > BODY_MAX) {
        await reader.cancel().catch(() => undefined)
        return big()
      }
      pieces.push(value)
    }
  }
  let body: unknown
  try {
    body = JSON.parse(Buffer.concat(pieces).toString('utf8'))
  } catch {
    return jobError(400, 'invalid', 'A write is JSON.')
  }
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return jobError(400, 'invalid', `This write is { ${keys.join(', ')} }.`)
  const extra = Object.keys(body).filter((key) => !keys.includes(key))
  if (extra.length) return jobError(400, 'invalid', `This write is { ${keys.join(', ')} }, and takes nothing else: ${extra.join(', ')}.${note ? ` ${note}` : ''}`)
  return body as Record<string, unknown>
}
