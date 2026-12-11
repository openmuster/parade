// POST /api/jobs/sheet { card }: the Start sheet for a card, as `pnpm job start` prints it, and a one-time nonce
// bound to the card as shown, for POST /api/jobs/start. Refused, in the CLI's words, before any nonce is issued.
import { team } from '@/lib/board'
import { refused } from '@/lib/guard'
import { jobBody, jobFailed, pageRoot } from '@/lib/job-respond'
import { issueNonce, pageCard, refuse, sheetLines, startRefusals } from '@/lib/job-start'
import { ok } from '@/lib/respond'

export const dynamic = 'force-dynamic'

export async function POST(request: Request): Promise<Response> {
  const no = refused(request, { write: true, keyAlways: true })
  if (no) return no
  const body = await jobBody(request, ['card'], 'What runs is the card the sheet showed.')
  if (body instanceof Response) return body
  try {
    const { card, sha, hash } = pageCard(body.card)
    const why = await startRefusals(team, card, sha, process.env, pageRoot())
    if (why) refuse(why)
    return ok({ lines: sheetLines(card, sha), full: card.access === 'full', nonce: issueNonce(card, sha), hash })
  } catch (error) {
    return jobFailed(error)
  }
}
