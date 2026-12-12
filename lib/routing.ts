// Who a question is for. Inside a job the owner approved, a worker's question or an approval hold goes to the
// coordinator agent `lead` first, so the owner is asked only what lead couldn't settle. It reaches the owner when
// lead sends it up (`job.escalated`), when lead has gone quiet for ESCALATE_AFTER, or when the job says the owner
// answers everything. Outside a job nothing is routed: the owner is who is asked, as before.
import type { Job } from './jobs.ts'

/** The hold kind of a task waiting for the owner's go-ahead. */
export const APPROVAL = 'awaiting_approval'
/** How long lead has to answer before the owner is asked: a worker must not wait on a lead that is stuck. */
export const ESCALATE_AFTER = 10 * 60_000

export type Route = 'lead' | 'owner'

/**
 * Who a held task's question is for. `askedAt` is when the board recorded the hold; one that is missing or can't
 * be read as a time routes to the owner, because a question nobody can see is worse than one asked early.
 */
export function routeOf(input: { kind: string; job: Job | null; taskId: number; askedAt: string; now: number }): Route {
  const { kind, job, taskId, askedAt, now } = input
  if (kind !== 'needs_input' && kind !== APPROVAL) return 'owner'
  if (kind === APPROVAL && job?.ownerApproval) return 'owner'
  if (!job || job.questions !== 'lead' || job.escalated.includes(taskId)) return 'owner'
  const since = Date.parse(askedAt)
  if (Number.isNaN(since)) return 'owner'
  return now - since < ESCALATE_AFTER ? 'lead' : 'owner'
}
