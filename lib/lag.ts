/**
 * A busy flag as it should show: only once it has been busy for `delay`, so a quick answer shows nothing,
 * and then for at least `min`, so what does show doesn't blink. `show` hears each change once.
 */
export function lagged(show: (on: boolean) => void, { delay, min }: { delay: number; min: number }): { set: (busy: boolean) => void; stop: () => void } {
  let shownAt: number | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  return {
    set(busy) {
      clearTimeout(timer)
      timer = undefined
      if (busy) {
        if (shownAt === null) timer = setTimeout(() => { shownAt = Date.now(); show(true) }, delay)
        return
      }
      if (shownAt === null) return
      const hide = () => { shownAt = null; show(false) }
      const left = min - (Date.now() - shownAt)
      if (left > 0) timer = setTimeout(hide, left)
      else hide()
    },
    stop() {
      clearTimeout(timer)
    },
  }
}
