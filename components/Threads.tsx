'use client'

import { useEffect, useRef, useState } from 'react'
import { read, write } from '@/lib/client'
import type { ThreadRow } from '@/lib/follow'
import type { Member } from '@/lib/roster'
import { plain } from '@/lib/text'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { Spinner } from '@/components/ui/spinner'
import { toast } from '@/components/ui/toast'
import { ago, Face, whoIsId } from './bits'
import type { Notice } from './Connection'
import { Live } from './Pane'

/**
 * Something parade works out from the board, read again each time the page reads the board (`cursor`), and
 * whenever `again` changes: a mark or a follow is parade's own, and moves no cursor. An answer from an older
 * read of the board never replaces a newer one.
 */
export function useBoardRead<T extends { cursor: number }>(path: string | null, cursor: number, again: unknown = null): { value: T | null; problem: string | null } {
  const [value, setValue] = useState<{ path: string; value: T } | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  useEffect(() => {
    if (path === null) return
    let over = false
    read<T>(path).then(
      (next) => {
        if (over) return
        setProblem(null)
        setValue((now) => (now && now.path === path && now.value.cursor > next.cursor ? now : { path, value: next }))
      },
      (error: Error) => !over && setProblem(error.message),
    )
    return () => {
      over = true
    }
  }, [path, cursor, again])
  return { value: value && value.path === path ? value.value : null, problem }
}

/** A list's bar: its name where a channel's is, and whether the page is following the board (App's notice). */
export function ListBar({ title, live, notice }: { title: string; live: boolean; notice: Notice }) {
  return (
    <div className="flex min-h-[52px] flex-none items-center gap-2 border-b px-3 py-2">
      <span className="min-w-0 flex-1">
        <span className="inline-flex max-w-full items-center rounded-full border bg-raise px-3.5 py-1.5 text-sm font-medium whitespace-nowrap">{title}</span>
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
        {problem ? <EmptyTitle className="text-base font-semibold">This list can't be read</EmptyTitle> : <Spinner className="text-muted-foreground" />}
        <EmptyDescription>{problem ?? 'reading the board…'}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  )
}

const many = (count: number): string => (count > 99 ? '99+' : String(count))

/** The threads you follow that have replies, across channels, the latest reply first. Opening one opens the thread. */
export function Threads({ cursor, members, onOpen }: { cursor: number; members: Member[]; onOpen: (channel: string, thread: number) => void }) {
  const { value, problem } = useBoardRead<{ cursor: number; threads: ThreadRow[] }>('/api/threads', cursor)
  const nameOf = (id: string) => whoIsId(id, members).name
  return (
    <>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 py-3 max-md:px-1 max-md:py-2">
        {!value ? (
          <ListState problem={problem} />
        ) : value.threads.length === 0 ? (
          <Empty>
            <EmptyHeader>
              <EmptyTitle className="text-base font-semibold">No threads to follow yet</EmptyTitle>
              <EmptyDescription>Threads you start, reply in, are named in, or follow gather here once someone answers.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <ul className="m-0 flex list-none flex-col gap-1 p-0" aria-label="Threads you follow">
            {value.threads.map((row) => {
              const who = whoIsId(row.last.by, members)
              return (
                <li key={row.thread}>
                  <button
                    type="button"
                    className="followed grid w-full grid-cols-[var(--avatar)_minmax(0,1fr)] gap-x-3 gap-y-1 rounded-lg p-2.5 text-left hover:bg-raise focus-visible:bg-raise focus-visible:outline-none"
                    data-unread={row.unread > 0 ? '' : undefined}
                    onClick={() => onOpen(row.channel, row.thread)}
                  >
                    <span className="row-span-3"><Face person={who} /></span>
                    <span className="flex items-center gap-2 text-xs text-muted-foreground">
                      <span className="font-mono">#{row.channel}</span>
                      {row.unread > 0 && (
                        <span className={cn('unread rounded-full px-2 py-px font-medium', row.mentions ? 'bg-primary text-primary-foreground' : 'bg-primary/15 text-primary')}>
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
            })}
          </ul>
        )}
      </div>
    </>
  )
}

/** Follow an open thread, or leave it: kept with your read marks, so it holds on every device. */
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
  if (!state || state.thread !== thread) return null
  const toggle = async () => {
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
    <Button variant="outline" size="xs" className="rounded-full text-muted-foreground aria-pressed:text-foreground" aria-pressed={state.following} title={state.following ? 'Leave this thread: it drops out of Threads' : 'Follow this thread: it shows in Threads'} onClick={() => void toggle()}>
      {state.following ? 'Following' : 'Follow'}
    </Button>
  )
}
