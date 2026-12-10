import { describe, expect, it } from 'vitest'
import { dialogFocus } from '../lib/dialog-focus.ts'

describe('the focus in a dialog with a text field', () => {
  it('goes in the field for a mouse or the keyboard, whatever the screen', () => {
    expect(dialogFocus('mouse', false)).toBe('field')
    expect(dialogFocus('keyboard', false)).toBe('field')
    expect(dialogFocus('mouse', true)).toBe('field')
    expect(dialogFocus('keyboard', true)).toBe('field')
  })

  it('stays on the dialog for a finger or a pen, so no keyboard comes up', () => {
    expect(dialogFocus('touch', false)).toBe('dialog')
    expect(dialogFocus('touch', true)).toBe('dialog')
    expect(dialogFocus('pen', true)).toBe('dialog')
  })

  it('asks the screen when the dialog was opened from code', () => {
    expect(dialogFocus('', true)).toBe('dialog')
    expect(dialogFocus('', false)).toBe('field')
  })
})
