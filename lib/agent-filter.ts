import type { By, Message, Task } from '@openmuster/muster'

/** An actor's whole ID: its principal, and its profile after a `+` when it writes as an agent. */
export const actorOf = (by: By): string => (by.profile ? `${by.principal}+${by.profile}` : by.principal)

/** An agent picked in the rail: its whole ID, and its bare profile, which a task's `for` may name instead. */
export type Picked = { id: string; profile: string | null }

/**
 * Whether a thread is one the picked agents are in: one of them started it, wrote its latest reply, is named in it,
 * holds its task, or has the task waiting for them. No agents picked: every thread is.
 */
export function withAgents(thread: { message: Pick<Message, 'by' | 'mentions'>; last: Pick<Message, 'by'> | null; task: Pick<Task, 'claim' | 'for'> | null }, picked: readonly Picked[]): boolean {
  if (picked.length === 0) return true
  const ids = new Set(picked.map((agent) => agent.id))
  const profiles = new Set(picked.flatMap((agent) => (agent.profile ? [agent.profile] : [])))
  const task = thread.task
  return (
    ids.has(actorOf(thread.message.by)) ||
    (thread.last !== null && ids.has(actorOf(thread.last.by))) ||
    thread.message.mentions.some((id) => ids.has(id)) ||
    (task?.claim != null && ids.has(actorOf(task.claim.by))) ||
    (task?.for != null && (ids.has(task.for) || profiles.has(task.for)))
  )
}

/** What the picker says: "3 agents" with none picked, the one's name, or "2 of 3 agents" (all of them too: the list is still narrowed). */
export function pickedLabel(picked: readonly { name: string }[], total: number): string {
  if (picked.length === 0) return `${total} ${total === 1 ? 'agent' : 'agents'}`
  if (picked.length === 1) return picked[0]!.name
  return `${picked.length} of ${total} agents`
}
