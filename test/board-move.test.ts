import { describe, expect, it } from 'vitest'
import type { Task } from '@openmuster/muster'
import { dropTo, movable, stepColumn } from '../lib/board-move.ts'

const me = 'lin:user:me'
const task = (state: Task['state'], extra: Partial<Pick<Task, 'hold' | 'for' | 'owner'>> = {}) => ({ state, hold: null, for: null, owner: { principal: me, profile: null }, ...extra }) as Pick<Task, 'state' | 'hold' | 'for' | 'owner'>

describe('a card dropped on a column', () => {
  it('goes there when the board lets the person move it there', () => {
    expect(dropTo(task('ready'), 'done', me)).toBe('done')
    expect(dropTo(task('ready'), 'backlog', me)).toBe('backlog')
    expect(dropTo(task('completed'), 'ready', me)).toBe('ready')
  })

  it('stays where it is when dropped on its own column, nowhere, or anything that isn\'t a column', () => {
    expect(dropTo(task('ready'), 'ready', me)).toBeNull()
    expect(dropTo(task('ready'), null, me)).toBeNull()
    expect(dropTo(task('ready'), '42', me)).toBeNull()
  })

  it('never goes to In progress, and one someone holds or another owns goes nowhere', () => {
    expect(dropTo(task('ready'), 'doing', me)).toBeNull()
    expect(dropTo(task('claimed'), 'done', me)).toBeNull()
    expect(dropTo(task('ready', { owner: { principal: 'lin:user:other', profile: null } as Task['owner'] }), 'done', me)).toBeNull()
    expect(movable(task('claimed'), me)).toBe(false)
    expect(movable(task('ready'), me)).toBe(true)
  })
})

describe('a card lifted with the keyboard', () => {
  it('steps to the nearest column it may go to, over the ones it may not', () => {
    // Ready → right skips In progress, which no one is put into by a move.
    expect(stepColumn(task('ready'), 'ready', 1, me)).toBe('blocked')
    expect(stepColumn(task('ready'), 'ready', -1, me)).toBe('backlog')
    // Back from where it was carried, its own column is a place to come back to.
    expect(stepColumn(task('ready'), 'blocked', -1, me)).toBe('ready')
  })

  it('stays put at the end of the board, and when it can go nowhere that way', () => {
    expect(stepColumn(task('ready'), 'backlog', -1, me)).toBe('backlog')
    expect(stepColumn(task('ready', { for: 'claude' }), 'blocked', 1, me)).toBe('blocked')
  })
})
