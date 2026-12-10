'use client'

import { useRef, useState, type PointerEvent } from 'react'

/**
 * Whether a dialog's field is judged yet: once it is left, or a submit is tried, not on every key ("design/" is on
 * the way to "design/posters"). Leaving it for the dialog's close button doesn't count: the error it would bring
 * grows the centred dialog, and the button moves out from under the pointer before the click lands.
 */
export function useJudged() {
  const [judged, setJudged] = useState(false)
  const closing = useRef(false)
  return {
    judged,
    /** Set on open and on a submit: a press on the close button before then is forgotten with it. */
    setJudged: (now: boolean) => {
      closing.current = false
      setJudged(now)
    },
    /** On the dialog: a press on its close button, which comes before the field's blur. */
    onPointerDownCapture: (event: PointerEvent) => {
      closing.current = event.target instanceof Element && !!event.target.closest('[data-slot="modal-close"]')
    },
    /** On the field. */
    onBlur: () => {
      if (!closing.current) setJudged(true)
      closing.current = false
    },
  }
}
