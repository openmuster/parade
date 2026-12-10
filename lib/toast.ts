import { toast as keystone } from '@keystoneui/react/toast'
import type { ReactNode } from 'react'

export { Toaster } from '@keystoneui/react/toast'

export type ToastType = 'error' | 'success' | 'info' | 'warning'

/**
 * parade's one way to say something in passing: a line, and under it what it means, if anything. An error says
 * so in its icon. On Keystone UI's toasts: their title is the line, their description what follows it.
 */
export function toast(message: ReactNode, options: { type?: ToastType; description?: ReactNode } = {}): string {
  const { type, description } = options
  const say = type ? keystone[type] : keystone
  return description === undefined ? say(message) : say({ title: message, description })
}
