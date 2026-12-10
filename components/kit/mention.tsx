/**
 * Where the caret sits inside a textarea, from the top-left corner of the `.composer` around it: a hidden copy of
 * the textarea, laid out the same, with a mark at the caret. From Keystone's Combobox "Mentions" example
 * (apps/docs/demos/combobox/mentions.tsx), which opens its list at the `@` this way; a Keystone kit could carry
 * it one day.
 */
export function caretPoint(textarea: HTMLTextAreaElement, index: number): { height: number; left: number; top: number } {
  const style = getComputedStyle(textarea)
  const mirror = document.createElement('div')
  for (const name of ['boxSizing', 'width', 'padding', 'border', 'font', 'letterSpacing', 'lineHeight', 'textTransform', 'wordSpacing', 'tabSize'] as const) mirror.style[name] = style[name]
  mirror.style.position = 'absolute'
  mirror.style.visibility = 'hidden'
  mirror.style.whiteSpace = 'pre-wrap'
  mirror.style.overflowWrap = 'break-word'
  mirror.textContent = textarea.value.slice(0, index)
  const mark = document.createElement('span')
  mark.textContent = '​'
  mirror.append(mark)
  document.body.append(mirror)
  // The textarea sits in Keystone's input group; the mark is placed in the composer around it.
  const box = textarea.closest('.composer')?.getBoundingClientRect()
  const own = textarea.getBoundingClientRect()
  const point = {
    height: mark.offsetHeight,
    left: (box ? own.left - box.left : textarea.offsetLeft) + mark.offsetLeft - textarea.scrollLeft,
    top: (box ? own.top - box.top : textarea.offsetTop) + mark.offsetTop - textarea.scrollTop,
  }
  mirror.remove()
  return point
}
