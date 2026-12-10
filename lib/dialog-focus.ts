/**
 * Where a dialog with a text field puts the focus when it opens: in the field, to type, or on the dialog itself when
 * a finger (or a pen) opened it, where a focused field brings the keyboard (or the date wheel) up over it. A dialog
 * opened from code (`open` set by a click handler, a menu or the palette) is told no interaction (''): then the
 * screen's own pointer decides, as it does for the drawer.
 */
export const dialogFocus = (type: string, coarse: boolean): 'field' | 'dialog' =>
  type === 'touch' || type === 'pen' || (type === '' && coarse) ? 'dialog' : 'field'

/** A dialog's `initialFocus`: the first of these fields there is, or the dialog itself on a touch screen. */
export const focusField = (...ids: string[]) => (type: string): HTMLElement | true => {
  const field = ids.map((id) => document.getElementById(id)).find((element) => element !== null) ?? null
  if (!field) return true
  if (dialogFocus(type, matchMedia('(pointer: coarse)').matches) === 'field') return field
  return field.closest<HTMLElement>('[role="dialog"]') ?? true
}
