'use client'

import { useEffect, useRef, useState } from 'react'
import { read, write } from '@/lib/client'
import type { ThreadRow } from '@/lib/follow'
import { byAgent } from '@/lib/agent-filter'
import { ToggleGroup, ToggleGroupItem } from '@keystoneui/react/toggle-group'
import type { Member } from '@/lib/roster'
import { plain } from '@/lib/text'
import { cn } from '@/lib/utils'
import { Button } from '@keystoneui/react/button'
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@keystoneui/react/empty'
import { Spinner } from '@keystoneui/react/spinner'
import { toast } from '@/lib/toast'
import { ago, Face, whoIsId } from '@/components/bits'
import { Live } from '@/components/Pane'
import { useBoardRead } from '@/hooks/use-board-read'
import { type Notice } from '@/hooks/use-feed-notice'

/** A list's bar: its name where a channel's is, and whether the page is following the board (App's notice). */
export function ListBar({ title, live, notice }: { title: string; live: boolean; notice: Notice }) {
  return (
    <div className="flex h-14 flex-none items-center gap-2 border-b px-3">
      <span className="min-w-0 flex-1">
        <span className="inline-flex max-w-full items-center px-1 text-sm font-semibold whitespace-nowrap">{title}</span>
      </span>
      <Live live={live} notice={notice} />
    </div>
  )
}

/** What a list says while it is first read, or when it can't be. */
export function ListState({ problem }: { problem: string | null }) {
  return (
    <Empty>
      <EmptyHeader>
        {problem ? <EmptyTitle>This list can't be read</EmptyTitle> : <Spinner className="text-muted-foreground" />}
        <EmptyDescription>{problem ?? 'reading the board…'}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  )
}

const many = (count: number): string => (count > 99 ? '99+' : String(count))

/** The threads you follow that have replies, across channels, the latest reply first. Opening one opens the thread. */
export function Threads({ cursor, members, onOpen }: { cursor: number; members: Member[]; onOpen: (channel: string, thread: number) => void }) {
  const { value, problem } = useBoardRead<{ cursor: number; threads: ThreadRow[] }>('/api/threads', cursor)
  const [order, setOrder] = useState<'latest' | 'agent'>('latest')
  const isAgent = (id: string) => whoIsId(id, members).kind !== 'person'
  return (
    <>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-2 py-3 *:mx-auto *:w-full *:max-w-3xl max-md:px-1 max-md:py-2">
        {!value ? (
          <ListState problem={problem} />
        ) : value.threads.length === 0 ? (
          <Empty>
            <EmptyHeader>
              <EmptyTitle>No threads to follow yet</EmptyTitle>
              <EmptyDescription>Threads you start, reply in, are named in, or follow gather here once someone answers.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <div className="flex flex-col gap-3">
            <ToggleGroup aria-label="Order" className="self-end" size="sm" spacing={1} variant="outline" value={[order]} onValueChange={(next) => next[0] && setOrder(next[0] as 'latest' | 'agent')}>
              <ToggleGroupItem value="latest">Latest</ToggleGroupItem>
              <ToggleGroupItem value="agent">By agent</ToggleGroupItem>
            </ToggleGroup>
            {order === 'latest' ? (
              <ul className="m-0 flex list-none flex-col gap-1 p-0" aria-label="Threads you follow">
                {value.threads.map((row) => <FollowedRow key={row.thread} row={row} members={members} onOpen={onOpen} />)}
              </ul>
            ) : (
              byAgent(value.threads, isAgent).map((group) => {
                const agent = group.agent === null ? null : whoIsId(group.agent, members)
                const name = agent?.name ?? 'No agent'
                return (
                  <section key={group.agent ?? ''} className="flex flex-col gap-1" aria-label={`Threads with ${name}`}>
                    <h3 className="flex items-center gap-2 px-2.5 text-xs font-medium text-muted-foreground [--avatar:--spacing(5)]">
                      {agent && <Face person={agent} />}
                      <span className="text-foreground">{name}</span>
                      <span>{group.rows.length}</span>
                    </h3>
                    <ul className="m-0 flex list-none flex-col gap-1 p-0">
                      {group.rows.map((row) => <FollowedRow key={row.thread} row={row} members={members} onOpen={onOpen} />)}
                    </ul>
                  </section>
                )
              })
            )}
          </div>
        )}
      </div>
    </>
  )
}

/** One followed thread: who answered last, where, its words, and what is new in it. */
function FollowedRow({ row, members, onOpen }: { row: ThreadRow; members: Member[]; onOpen: (channel: string, thread: number) => void }) {
  const who = whoIsId(row.last.by, members)
  const nameOf = (id: string) => whoIsId(id, members).name
  return (
    <li key={row.thread}>
      <button
        type="button"
        className="followed grid w-full grid-cols-[var(--avatar)_minmax(0,1fr)] gap-x-3 gap-y-1 rounded-lg p-2.5 text-left hover:bg-raise active:bg-raise active:delay-75 focus-visible:bg-raise focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring/50"
        data-unread={row.unread > 0 ? '' : undefined}
        onClick={() => onOpen(row.channel, row.thread)}
      >
        <span className="row-span-3"><Face person={who} /></span>
        <span className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
          <span className="min-w-0 truncate font-mono" title={`#${row.channel}`}>#{row.channel}</span>
          {row.unread > 0 && (
            <span className={cn('unread flex-none rounded-full px-2 py-px font-medium', row.mentions ? 'bg-primary text-primary-foreground' : 'bg-primary/15 text-primary')}>
              {row.mentions ? '@ ' : ''}{many(row.unread)} new
            </span>
          )}
        </span>
        {/* The board's words, drawn as text: nothing a message says is markup. */}
        <span className="line-clamp-2 text-base text-foreground">{plain(row.text, nameOf)}</span>
        <span className="text-xs text-muted-foreground">
          <b className="font-medium text-foreground">{who.name}</b> replied · <time dateTime={row.last.at}>{ago(row.last.at)}</time> · {row.replies} {row.replies === 1 ? 'reply' : 'replies'}
        </span>
      </button>
    </li>
  )
}

export function FollowToggle({ thread, cursor }: { thread: number; cursor: number }) {
  const [state, setState] = useState<{ thread: number; following: boolean } | null>(null)
  // A read that set off before a change of yours is older than it: it never undoes it.
  const turn = useRef(0)
  useEffect(() => {
    const at = turn.current
    let over = false
    read<{ thread: number; following: boolean }>(`/api/threads?t=${thread}`).then(
      (next) => !over && turn.current === at && setState({ thread: next.thread, following: next.following }),
      () => {},
    )
    return () => {
      over = true
    }
  }, [thread, cursor])
  // Drawn before it is known, as "Follow" and not yet pressable: it doesn't pop in beside the thread's title.
  const known = state !== null && state.thread === thread
  const following = known && state.following
  const toggle = async () => {
    if (!known) return
    const follow = !state.following
    turn.current++
    setState({ thread, following: follow })
    try {
      await write('/api/reads', { thread, follow })
    } catch (error) {
      setState({ thread, following: !follow })
      toast((error as Error).message, { type: 'error' })
    }
  }
  return (
    <Button variant="outline" size="xs" className="text-muted-foreground aria-pressed:text-foreground" disabled={!known} aria-pressed={known ? following : undefined} title={following ? 'Leave this thread: it drops out of Threads' : 'Follow this thread: it shows in Threads'} onClick={() => void toggle()}>
      {/* Both words in one cell, as wide as "Following", so the button keeps its width when it is pressed. */}
      <span className="inline-grid">
        <span className={cn('[grid-area:1/1]', following && 'invisible')}>Follow</span>
        <span className={cn('[grid-area:1/1]', !following && 'invisible')}>Following</span>
      </span>
    </Button>
  )
}
