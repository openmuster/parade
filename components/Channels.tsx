'use client'

import { useEffect, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { channelTree, FOLDED_KEY, foldedOf, pathsOf, shownIn, type ChannelEntry } from '@/lib/channel-tree'
import { browserStore } from '@/lib/drafts'
import type { ChannelUnread } from '@/lib/reads'
import { cn } from '@/lib/utils'
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem, SidebarMenuSub, SidebarMenuSubItem } from '@/components/kit/sidebar'
import type { WorkSummary } from '@/lib/work-state'
import { unreadLabel, UnreadBadge } from './Unread'
import { STATE_NAMES, StateDot } from './cards/WorkTaskCard'

/** A line in the rail: a channel, or a group's head. On a phone the rail lies along the top, so a line is a chip. */
const line = 'text-muted-foreground data-active:text-foreground pointer-coarse:h-(--tap) max-md:w-auto max-md:max-w-52 max-md:px-2.5'

const sum = (all: (ChannelUnread | undefined)[]): ChannelUnread | undefined => {
  const total = all.reduce<ChannelUnread>((at, one) => ({ threads: at.threads + (one?.threads ?? 0), replies: at.replies + (one?.replies ?? 0), mentions: at.mentions + (one?.mentions ?? 0) }), { threads: 0, replies: 0, mentions: 0 })
  return total.threads + total.replies + total.mentions > 0 ? total : undefined
}
const news = (unread: ChannelUnread | undefined): boolean => !!unread && unread.threads + unread.replies + unread.mentions > 0

/**
 * The board's channels by name, under the group of their first part (`docs` holds `docs/guides`,
 * shown as `guides`), on the sidebar's menu. A group folds; a folded group says what is new in all of it, and
 * never hides the channel on screen: that one stays under it. Which groups are folded is kept in this browser.
 */
export function Channels(props: { paths: string[]; current: string | null; unread: (path: string) => ChannelUnread | undefined; onOpen: (path: string) => void }) {
  const tree = channelTree(props.paths)
  // Read before the first paint: the rail is only ever drawn in the browser (App draws a loading shell until the
  // board is read), so a folded group never paints open and then folds.
  const [folded, setFolded] = useState<Set<string>>(() => foldedOf(browserStore()?.getItem(FOLDED_KEY) ?? null))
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
  const channel = (entry: ChannelEntry) => {
    const unread = props.unread(entry.path)
    return (
      <SidebarMenuButton
        isActive={entry.path === props.current}
        className={cn(line, news(unread) && 'font-semibold text-foreground')}
        aria-current={entry.path === props.current}
        aria-label={`#${entry.path}${unreadLabel(unread)}`}
        title={`#${entry.path}`}
        data-channel={entry.path}
        onClick={() => props.onOpen(entry.path)}
      >
        <span className="font-mono text-xs font-normal text-faint" aria-hidden>#</span>
        <span className="min-w-0 flex-1 truncate">{entry.name}</span>
        <UnreadBadge unread={unread} />
      </SidebarMenuButton>
    )
  }
  return (
    <SidebarMenu className="max-md:flex-row max-md:items-center max-md:gap-1" aria-label="Channels">
      {tree.map((node) => {
        if (node.kind === 'channel') return <SidebarMenuItem key={node.entry.path} className="flex-none">{channel(node.entry)}</SidebarMenuItem>
        const open = !folded.has(node.name)
        const shown = shownIn(node, folded, props.current)
        const paths = pathsOf(node)
        const id = `group-${node.name}`
        // Folded, what it says unread is what its badge counts: the channels hidden, not the one open, which stays shown.
        const hidden = sum(paths.filter((path) => path !== props.current).map(props.unread))
        return (
          <SidebarMenuItem key={`group:${node.name}`} className="flex-none">
            <div className="max-md:flex max-md:items-center max-md:gap-1" role="group" aria-label={node.name}>
              <SidebarMenuButton
                size="sm"
                className={cn(line, 'gap-1 font-medium')}
                aria-expanded={open}
                aria-controls={shown.length > 0 ? id : undefined}
                aria-label={`${node.name}, ${paths.length} ${paths.length === 1 ? 'channel' : 'channels'}${open ? '' : unreadLabel(hidden)}`}
                title={open ? `Fold ${node.name}` : `Show the channels in ${node.name}`}
                onClick={() => toggle(node.name)}
              >
                <ChevronRight className={cn('size-3.5 transition-transform duration-(--duration-fast) ease-(--ease-ks-out)', open && 'rotate-90')} aria-hidden />
                <span className="min-w-0 flex-1 truncate">{node.name}</span>
                {!open && <UnreadBadge unread={hidden} />}
              </SidebarMenuButton>
              {shown.length > 0 && (
                <SidebarMenuSub id={id} className="mr-0 pr-0 max-md:m-0 max-md:flex-row max-md:items-center max-md:gap-1 max-md:border-l-0 max-md:p-0">
                  {shown.map((entry) => <SidebarMenuSubItem key={entry.path} className="flex-none">{channel(entry)}</SidebarMenuSubItem>)}
                </SidebarMenuSub>
              )}
            </div>
          </SidebarMenuItem>
        )
      })}
    </SidebarMenu>
  )
}

/**
 * The rail's Work list (spec section 7): each work of this board, the latest first, with a dot for its most urgent
 * task's state. Shown only to a page with the key, which GET /api/jobs asks for. A work's line opens its view.
 */
export function WorkList(props: { works: Pick<WorkSummary, 'id' | 'title' | 'state' | 'closed'>[]; current: string | null; onOpen: (id: string) => void }) {
  return (
    <SidebarMenu className="max-md:flex-row max-md:items-center max-md:gap-1" aria-label="Work">
      {props.works.map((work) => (
        <SidebarMenuItem key={work.id} className="flex-none">
          <SidebarMenuButton
            isActive={work.id === props.current}
            className={line}
            aria-current={work.id === props.current}
            aria-label={`${work.title}: ${work.closed && work.state !== 'done' ? 'Stopped' : STATE_NAMES[work.state]}`}
            title={work.title}
            data-work={work.id}
            data-state={work.state}
            onClick={() => props.onOpen(work.id)}
          >
            <StateDot state={work.state} className="mx-0.5" />
            <span className="min-w-0 flex-1 truncate">{work.title}</span>
          </SidebarMenuButton>
        </SidebarMenuItem>
      ))}
    </SidebarMenu>
  )
}
