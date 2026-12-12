import type { Attachment, Message } from '@openmuster/muster'
import { looksLikePicture } from './files.ts'

/** What the preview pane shows for a thread. */
export type Shown = { kind: 'url'; url: string; from: number } | { kind: 'picture'; message: number; file: Attachment } | { kind: 'none' }

/**
 * Where the page itself is: `window.location`, or the same fields in a test. `work`: where the agents' folders are
 * served, and the capability they are served under (lib/work.ts), from the snapshot.
 */
export type Page = { protocol: string; hostname: string; port: string; work?: { port: number; cap: string } | null }

/** Whether a host name is this machine by any of its spellings. (`new URL` has already turned `127.1` into `127.0.0.1`.) */
export const loopback = (hostname: string): boolean => {
  const name = hostname.toLowerCase().replace(/^\[|\]$/g, '')
  return name === 'localhost' || name.endsWith('.localhost') || name === '::1' || name === '0.0.0.0' || name === '::' || /^127\.\d+\.\d+\.\d+$/.test(name)
}

const portOf = (protocol: string, port: string): string => port || (protocol === 'https:' ? '443' : '80')

/**
 * The address a `preview` label opens, or null when it opens nothing:
 * - only http and https;
 * - `localhost` means the machine parade runs on, so seen from another device it becomes that machine's name;
 * - never parade's own address, by any spelling: a frame of this page inside this page could act as its reader.
 */
export function previewFor(label: string | undefined, page: Page): string | null {
  if (!label || label.length > 256) return null
  let url: URL
  try {
    url = new URL(label)
  } catch {
    return null
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
  if (url.username || url.password) return null
  if (loopback(url.hostname) && !loopback(page.hostname)) url.hostname = page.hostname
  const sameHost = url.hostname.toLowerCase() === page.hostname.toLowerCase() || (loopback(url.hostname) && loopback(page.hostname))
  if (sameHost && portOf(url.protocol, url.port) === portOf(page.protocol, page.port)) return null
  // The agents' folders: this machine's, at their port. The label names a folder; the page adds the capability.
  const work = page.work
  const atWork = work && url.protocol === 'http:' && url.port === String(work.port) && (loopback(url.hostname) || url.hostname.toLowerCase() === page.hostname.toLowerCase())
  // The signed-in browser must send its host-only cookie to this separate port.
  if (atWork) url.hostname = page.hostname
  if (atWork && !url.pathname.startsWith(`/${work.cap}/`)) url.pathname = `/${work.cap}${url.pathname}`
  return url.href
}

/** What a list of messages has to show, newest first: the latest `preview` label that opens something, else the latest picture. */
export function shown(messages: Message[], page: Page): Shown {
  const live = messages.filter((message) => !message.deleted)
  for (const message of [...live].reverse()) {
    const url = previewFor(message.labels.preview, page)
    if (url) return { kind: 'url', url, from: message.id }
  }
  // Never probe ports. A local agent can announce a URL, and only the owner opens it.
  for (const message of [...live].reverse()) {
    if (!message.by?.profile || message.untrusted) continue
    const matches=message.text?.match(/https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\]):\d{2,5}(?:\/[^\s<>"'`)]*)?/gi)
    for (const raw of matches?.reverse()??[]) {
      const url=previewFor(raw.replace(/[.,;]+$/,''),page)
      if(url)return {kind:'url',url,from:message.id}
    }
  }
  for (const message of [...live].reverse()) {
    const file = [...message.attachments].reverse().find((entry) => looksLikePicture(entry.type))
    if (file) return { kind: 'picture', message: message.id, file }
  }
  return { kind: 'none' }
}
