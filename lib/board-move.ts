import type { Task } from '@openmuster/muster'
import { canMove, type Column, columnOf, COLUMNS } from './columns'

type Movable = Pick<Task, 'state' | 'hold' | 'for' | 'owner'>

/**
 * Where a card dropped on a column goes: that column, when the person may move it there (lib/columns.ts), or
 * nowhere. A drop back on its own column is no move.
 */
export function dropTo(task: Movable, to: string | null | undefined, me: string): Column | null {
  const column = COLUMNS.find((name) => name === to)
  return column && canMove(task, column, me) ? column : null
}

/** Whether a card can go anywhere at all: one that can't still opens, but isn't picked up. */
export const movable = (task: Movable, me: string): boolean => COLUMNS.some((to) => canMove(task, to, me))

/**
 * A card lifted with the keyboard, one arrow press on: the nearest column that way it may go to, counting its own
 * as a place to come back to. Where there is none, it stays where it is.
 */
export function stepColumn(task: Movable, at: Column, direction: -1 | 1, me: string): Column {
  const home = columnOf(task)
  for (let index = COLUMNS.indexOf(at) + direction; index >= 0 && index < COLUMNS.length; index += direction) {
    const column = COLUMNS[index]!
    if (column === home || canMove(task, column, me)) return column
  }
  return at
}
