// POST /api/jobs/start { nonce, card, fullAccepted } → { id, tasks, channel }: starts approved work, as `pnpm job
// start` does on yes, in a channel of its own made under the card's (newWorkChannel). Always
// asks for the key, on this machine too. The nonce is the sheet's, single use: the card posted must hash to the card
// it was issued for, and what is made (access, hosts, budget, timeout, tasks, the base commit) is read from the card
// bound to the nonce, never from the request.
import { team } from '@/lib/board'
import { refused } from '@/lib/guard'
import { jobBody, jobError, jobFailed, pageRoot } from '@/lib/job-respond'
import { channelRefusal } from '@/lib/start-refusals'
import { claimNonce, createJob, newWorkChannel, pageCard, refuse, startRefusals, workTitle } from '@/lib/job-start'
import { ok } from '@/lib/respond'

export const dynamic = 'force-dynamic'

const FULL = 'Full access: no sandbox. It needs its own box ticked on the sheet, every time: not started.'
const SPENT = 'This Start sheet was used already, has run out, or the work changed since it was shown: not started. Open the sheet again.'

export async function POST(request: Request): Promise<Response> {
  const no = refused(request, { write: true, keyAlways: true })
  if (no) return no
  const body = await jobBody(request, ['nonce', 'card', 'fullAccepted'])
  if (body instanceof Response) return body
  try {
    const { card: posted, hash } = pageCard(body.card)
    // Before the nonce is taken, so a box left unticked costs no new sheet. The hash binds the posted card's access.
    if (posted.access === 'full' && body.fullAccepted !== true) return jobError(400, 'full', FULL)
    const bound = claimNonce(body.nonce, hash)
    if (!bound) return jobError(409, 'nonce', SPENT)
    const { card, sha } = bound
    if (card.access === 'full' && body.fullAccepted !== true) return jobError(400, 'full', FULL)
    const why = await startRefusals(team, card, sha, process.env, pageRoot())
    if (why) refuse(why)
    // A channel of its own, under the one the sheet was opened in, with muster's budget for the whole work: the card's
    // budget is each run's, so the channel's is that times the tasks.
    const channel = await newWorkChannel(team, card.channel, workTitle(card), card.budget * card.tasks.length)
    const reached = await channelRefusal(team, channel)
    if (reached) refuse(reached)
    return ok({ ...(await createJob(team, { ...card, channel }, sha, process.env, pageRoot())), channel })
  } catch (error) {
    return jobFailed(error)
  }
}
