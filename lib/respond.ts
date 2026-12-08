import { Failure } from '@openmuster/muster'
import { Refusal } from './act.ts'

const STORE = { 'cache-control': 'no-store' }

export const ok = (value: unknown): Response => Response.json({ ok: value }, { headers: STORE })

/** An error as the page shows it: the board's own words for a refusal of its own, and nothing of anything else. */
export function failed(error: unknown): Response {
  if (error instanceof Failure) return Response.json({ error: { reason: error.reason, message: error.message, hint: (error as { hint?: string }).hint } }, { status: 400, headers: STORE })
  if (error instanceof Refusal) return Response.json({ error: { reason: error.reason, message: error.message } }, { status: 400, headers: STORE })
  process.stderr.write(`parade: ${(error as Error).stack ?? error}\n`)
  return Response.json({ error: { reason: 'internal', message: 'Something went wrong on parade\'s side. Its terminal says what.' } }, { status: 500, headers: STORE })
}
