'use client'

import { useEffect, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { channelTree, FOLDED_KEY, foldedOf, pathsOf, shownIn, type ChannelEntry } from '@/lib/channel-tree'
import { browserStore } from '@/lib/drafts'
import type { ChannelUnread } from '@/lib/reads'
import { cn } from '@/lib/utils'
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem, SidebarMenuSub, SidebarMenuSubItem } from '@/components/kit/sidebar'
import type { WorkBrief } from '@/lib/work-state'
import { unreadLabel, UnreadBadge } from './Unread'


/** A line in the rail: a channel, or a group's head. On a phone the rail lies along the top, so a line is a chip. */
const line = 'text-muted-foreground hover:bg-hover data-active:hover:bg-sidebar-accent data-active:text-foreground pointer-coarse:h-(--tap) max-md:w-auto max-md:max-w-52 max-md:px-2.5'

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
export function Channels(props: { works:WorkBrief[]; onReview:(id:string)=>void; paths: string[]; current: string | null; unread: (path: string) => ChannelUnread | undefined; onOpen: (path: string) => void }) {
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
  const channel = (entry: ChannelEntry, nested = false) => {
    const unread = props.unread(entry.path)
    const runs=props.works.filter(w=>w.channel===entry.path)
    const attention=runs.reduce((n,w)=>n+(w.attention??0),0)
    const target=runs.find(w=>w.attention)||runs.find(w=>w.active)||runs.find(w=>w.state==='checkFailed'||w.state==='stopped')
    const mark=attention?attention+' pending':target?.active?'Running':'Stopped'
    return (
      <div className="flex min-w-0 items-center gap-0.5">
      <SidebarMenuButton
        isActive={entry.path === props.current}
        className={cn(line, 'min-w-0', nested && 'md:pl-7', news(unread) && 'font-semibold text-foreground')}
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
      {target&&<button type="button" className="grid h-8 min-w-7 pointer-coarse:size-(--tap) shrink-0 place-items-center rounded-md text-xs tabular-nums hover:bg-hover" aria-label={mark+' in #'+entry.path} title={mark+' · Open changes'} onClick={()=>props.onReview(target.id)}>
      {attention?<span className="rounded-full bg-warning/15 px-1.5 text-warn">{attention}</span>:<span className={cn('size-2 rounded-full',target.active?'bg-success':'bg-destructive')}/>}
      </button>}
      </div>
    )
  }
  return (
    <SidebarMenu className="max-md:w-max max-md:shrink-0 max-md:flex-row max-md:items-center max-md:gap-1" aria-label="Channels">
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
                <SidebarMenuSub id={id} className="mx-0 translate-x-0 border-l-0 px-0 max-md:flex-row max-md:items-center max-md:py-0">
                  {shown.map((entry) => <SidebarMenuSubItem key={entry.path} className="flex-none">{channel(entry, true)}</SidebarMenuSubItem>)}
                </SidebarMenuSub>
              )}
            </div>
          </SidebarMenuItem>
        )
      })}
    </SidebarMenu>
  )
}
