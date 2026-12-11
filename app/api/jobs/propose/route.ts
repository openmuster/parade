// POST /api/jobs/propose { channel, text, type, settings } → { channel, thread }: New work's Enter. Asks every refusal
// Start would that can be asked now, then makes the work's channel under `channel` and posts the description there as
// the root of its work thread, naming lead, who answers with a proposal (lib/job-start.ts proposeWork). Nothing starts
// here: no task, no job, no budget. Always asks for the key, on this machine too, as Start does.
import { team } from '@/lib/board'
import { refused } from '@/lib/guard'
import { jobBody, jobFailed, pageRoot } from '@/lib/job-respond'
import { proposeWork } from '@/lib/job-start'
import { ok } from '@/lib/respond'

export const dynamic = 'force-dynamic'

export async function POST(request: Request): Promise<Response> {
  const no = refused(request, { write: true, keyAlways: true })
  if (no) return no
  const body = await jobBody(request, ['channel', 'text', 'type', 'settings'])
  if (body instanceof Response) return body
  try {
    return ok(await proposeWork(team, { channel: body.channel, text: body.text, type: body.type, settings: body.settings }, process.env, pageRoot()))
  } catch (error) {
    return jobFailed(error)
  }
}
