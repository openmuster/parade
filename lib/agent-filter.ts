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

/** Threads under one agent, or under none (`agent` null): the ones no agent is in. */
export type AgentGroup<Row> = { agent: string | null; rows: Row[] }

/**
 * A list of threads, the latest first, put under the agents in them: each thread once, under the first agent in
 * its `with` (who wrote its latest reply, else who started it, else who it names first). The groups keep the order
 * their latest thread had; the threads no agent is in come last.
 */
export function byAgent<Row extends { with: readonly string[] }>(rows: readonly Row[], isAgent: (id: string) => boolean): AgentGroup<Row>[] {
  const groups = new Map<string | null, Row[]>()
  for (const row of rows) {
    const agent = row.with.find(isAgent) ?? null
    const group = groups.get(agent)
    if (group) group.push(row)
    else groups.set(agent, [row])
  }
  const none = groups.get(null)
  groups.delete(null)
  return [...[...groups].map(([agent, rows]) => ({ agent, rows })), ...(none ? [{ agent: null, rows: none }] : [])]
}
