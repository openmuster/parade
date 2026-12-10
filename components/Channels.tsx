'use client'

import { useEffect, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { channelTree, FOLDED_KEY, foldedOf, pathsOf, shownIn, type ChannelEntry } from '@/lib/channel-tree'
import { browserStore } from '@/lib/drafts'
import type { ChannelUnread } from '@/lib/reads'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { unreadLabel, UnreadBadge } from './Unread'

/** A line in the rail: a channel, or a group's head. The one on screen is current. On a phone the rail lies along the top, so a line is a chip. */
const line = 'relative h-8 w-full flex-none justify-start gap-1.5 rounded-lg border border-transparent px-2 text-sm font-normal text-muted-foreground hover:text-foreground aria-[current=true]:border-line-strong aria-[current=true]:bg-raise aria-[current=true]:text-foreground max-md:w-auto max-md:px-2.5'

const sum = (all: (ChannelUnread | undefined)[]): ChannelUnread | undefined => {
  const total = all.reduce<ChannelUnread>((at, one) => ({ threads: at.threads + (one?.threads ?? 0), replies: at.replies + (one?.replies ?? 0), mentions: at.mentions + (one?.mentions ?? 0) }), { threads: 0, replies: 0, mentions: 0 })
  return total.threads + total.replies + total.mentions > 0 ? total : undefined
}
const news = (unread: ChannelUnread | undefined): boolean => !!unread && unread.threads + unread.replies + unread.mentions > 0

/**
 * The board's channels by name, under the group of their first part (`docs` holds `docs/guides`,
 * shown as `guides`). A group folds; a folded group says what is new in all of it, and never hides the
 * channel on screen: that one stays under it. Which groups are folded is kept in this browser.
 */
export function Channels(props: { paths: string[]; current: string | null; unread: (path: string) => ChannelUnread | undefined; onOpen: (path: string) => void }) {
  const tree = channelTree(props.paths)
  const [folded, setFolded] = useState<Set<string>>(new Set())
  // Read after the first paint, as the server drew it: what this browser kept isn't known there.
  useEffect(() => setFolded(foldedOf(browserStore()?.getItem(FOLDED_KEY) ?? null)), [])
  // The channel on screen is in sight in the rail: on a phone the rail scrolls sideways, and a long board scrolls.
  useEffect(() => {
    if (props.current) document.querySelector(`[data-channel="${CSS.escape(props.current)}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [props.current])
  const toggle = (name: string) =>
    setFolded((now) => {
      const next = new Set(now)
      if (!next.delete(name)) next.add(name)
      browserStore()?.setItem(FOLDED_KEY, JSON.stringify([...next]))
      return next
    })
  const channel = (entry: ChannelEntry, child = false) => {
    const unread = props.unread(entry.path)
    return (
      <Button
        key={entry.path}
        variant="ghost"
        className={cn(line, child && 'md:pl-3', news(unread) && 'font-semibold text-foreground')}
        aria-current={entry.path === props.current}
        aria-label={`#${entry.path}${unreadLabel(unread)}`}
        title={`#${entry.path}`}
        data-channel={entry.path}
        onClick={() => props.onOpen(entry.path)}
      >
        <span className="font-mono text-xs font-normal text-faint" aria-hidden>#</span>
        <span className="min-w-0 flex-1 truncate text-left">{entry.name}</span>
        <UnreadBadge unread={unread} />
      </Button>
    )
  }
  return (
    <ul className="m-0 flex list-none flex-col gap-0.5 p-0 max-md:flex-row max-md:items-center max-md:gap-1" aria-label="Channels">
      {tree.map((node) => {
        if (node.kind === 'channel') return <li key={node.entry.path} className="flex-none">{channel(node.entry)}</li>
        const open = !folded.has(node.name)
        const shown = shownIn(node, folded, props.current)
        const paths = pathsOf(node)
        const id = `group-${node.name}`
        // Folded, what it says unread is what its badge counts: the channels hidden, not the one open, which stays shown.
        const hidden = sum(paths.filter((path) => path !== props.current).map(props.unread))
        return (
          <li key={`group:${node.name}`} className="flex-none">
            <div className="max-md:flex max-md:items-center max-md:gap-1" role="group" aria-label={node.name}>
            <Button
              variant="ghost"
              className={cn(line, 'gap-1 text-xs font-medium tracking-wide aria-expanded:bg-transparent')}
              aria-expanded={open}
              aria-controls={shown.length > 0 ? id : undefined}
              aria-label={`${node.name}, ${paths.length} ${paths.length === 1 ? 'channel' : 'channels'}${open ? '' : unreadLabel(hidden)}`}
              title={open ? `Fold ${node.name}` : `Show the channels in ${node.name}`}
              onClick={() => toggle(node.name)}
            >
              <ChevronRight className={cn('size-3.5 transition-transform duration-150 ease-out', open && 'rotate-90')} aria-hidden />
              <span className="min-w-0 flex-1 truncate text-left">{node.name}</span>
              {!open && <UnreadBadge unread={hidden} />}
            </Button>
            {shown.length > 0 && (
              <ul id={id} className="m-0 ml-3 flex list-none flex-col gap-0.5 border-l p-0 pl-1 max-md:m-0 max-md:flex-row max-md:items-center max-md:gap-1 max-md:border-l-0 max-md:p-0">
                {shown.map((entry) => <li key={entry.path} className="flex-none">{channel(entry, true)}</li>)}
              </ul>
            )}
            </div>
          </li>
        )
      })}
    </ul>
  )
}
