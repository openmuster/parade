import type { Board, Task } from '@openmuster/muster'
import { Refusal } from './act.ts'
import { canMove, type Column, COLUMN_NAMES, columnOf, PARKED } from './columns.ts'

export { canMove, type Column, COLUMN_NAMES, COLUMNS, columnOf, isColumn } from './columns.ts'

const HELD = 'needs_input'
/** How long the claim a person takes to settle a task lasts, in seconds: it is settled straight after. */
const SETTLE_LEASE = 60


async function taskOf(team: Board, id: number): Promise<Task> {
  const task = await team.readThread({ id }).then((read) => read.task, () => null)
  if (!task) throw new Refusal('not_a_task', `Message ${id} isn't a task.`)
  return task
}


/** Claims a task as the person and settles it at once. A settle that fails gives the claim back. */
async function settle(team: Board, id: number, how: 'complete' | 'fail') {
  const { token } = await team.taskClaim({ id, lease: SETTLE_LEASE })
  try {
    return how === 'complete' ? await team.taskComplete({ id, token }) : await team.taskFail({ id, token })
  } catch (error) {
    await team.taskRelease({ id, token }).catch(() => {})
    throw error
  }
}

/** Moves a task to a column, as the person, by the board's own operations. Returns what the board answered. */
export async function moveTask(team: Board, id: number, to: Column): Promise<{ task: Task; readied?: number[] }> {
  const task = await taskOf(team, id)
  const { principal } = await team.whoami()
  const from = columnOf(task)
  if (!canMove(task, to, principal)) {
    throw new Refusal('task_move', from === null ? 'This task was called off.' : `This task is in ${COLUMN_NAMES[from]}, so it can't go to ${COLUMN_NAMES[to]} from here.`)
  }
  switch (to) {
    case 'backlog':
      return team.taskBlock({ id, kind: PARKED })
    case 'blocked':
      return team.taskBlock({ id, kind: HELD })
    case 'ready':
      return task.state === 'blocked' ? team.taskUnblock({ id }) : team.taskReopen({ id, round: task.state === 'completed' })
    case 'done':
      return settle(team, id, 'complete')
    case 'failed':
      return settle(team, id, 'fail')
    case 'doing':
      throw new Refusal('task_move', 'Nothing is put to work by a drag.')
  }
}
