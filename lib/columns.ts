import type { Task } from '@openmuster/muster'

// The board's columns are muster's own task states, read the way a person reads a board. Parked work (a
// hold of kind `backlog`, muster's convention) and work waiting on other tasks share the backlog. A
// canceled task is called off for good, and has no column. Nothing here is stored on the board: a card's
// place in its column follows the order the board lists tasks in.
export const COLUMNS = ['backlog', 'ready', 'doing', 'blocked', 'done', 'failed'] as const
export type Column = (typeof COLUMNS)[number]

export const COLUMN_NAMES: Record<Column, string> = { backlog: 'Backlog', ready: 'Ready', doing: 'In progress', blocked: 'Blocked', done: 'Done', failed: 'Failed' }

export const PARKED = 'backlog'

export const columnOf = (task: Pick<Task, 'state' | 'hold'>): Column | null => {
  switch (task.state) {
    case 'waiting':
      return 'backlog'
    case 'blocked':
      return task.hold?.kind === PARKED ? 'backlog' : 'blocked'
    case 'ready':
      return 'ready'
    case 'claimed':
      return 'doing'
    case 'completed':
      return 'done'
    case 'failed':
      return 'failed'
    case 'canceled':
      return null
  }
}

/** Whether the person may claim it to settle it: it is for no one, or for them. */
const forMe = (task: Pick<Task, 'for'>, me: string): boolean => task.for === null || task.for === me

/**
 * Whether the person (`me`, the board owner's principal, writing with no profile) may move a task to a
 * column. These are the moves muster allows them: a task someone holds is acted on through its claim, so
 * it stays where it is; a task they don't own is its owner's to move; and no one is put to work by a drag,
 * so nothing goes to In progress. Backlog and Blocked don't trade places: muster has no way to change a hold's
 * kind, and taking one hold off to put another on leaves the task ready in between, for any worker to claim.
 */
export function canMove(task: Pick<Task, 'state' | 'hold' | 'for' | 'owner'>, to: Column, me: string): boolean {
  if (task.owner.principal !== me) return false
  const from = columnOf(task)
  if (from === null || from === to) return false
  if (task.state === 'waiting') return false
  switch (from) {
    case 'ready':
      return to === 'backlog' || to === 'blocked' || ((to === 'done' || to === 'failed') && forMe(task, me))
    case 'backlog':
    case 'blocked':
      return to === 'ready'
    case 'done':
    case 'failed':
      return to === 'ready'
    case 'doing':
      return false
  }
}

export const isColumn = (value: unknown): value is Column => typeof value === 'string' && (COLUMNS as readonly string[]).includes(value)
