import { toast as keystone } from '@keystoneui/react/toast'
import { createElement, type ReactNode } from 'react'

export { Toaster } from '@keystoneui/react/toast'

export type ToastType = 'error' | 'success' | 'info' | 'warning'

/**
 * parade's one way to say something in passing: a line, and under it what it means, if anything. An error says
 * so in its icon. On Keystone UI's toasts: their title is the line, their description what follows it. `copy` is a
 * description to copy by hand, such as a link the clipboard refused.
 */
export function toast(message: ReactNode, options: { type?: ToastType; description?: ReactNode; copy?: string } = {}): string {
  const { type } = options
  const description = options.copy === undefined ? options.description : copyable(options.copy)
  const say = type ? keystone[type] : keystone
  return description === undefined ? say(message) : say({ title: message, description })
}

/**
 * Words in a toast to select and copy. Keystone's toast is select-none, and a drag across it swipes it away; this
 * span can be selected, and a drag that starts on it selects instead (Base UI skips a swipe from data-base-ui-swipe-ignore).
 */
function copyable(text: string): ReactNode {
  return createElement('span', { className: 'select-text', 'data-base-ui-swipe-ignore': '' }, text)
}
