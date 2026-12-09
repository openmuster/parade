'use client'

import { AtSign, MessageSquareReply } from 'lucide-react'
import type { ActivityItem } from '@/lib/follow'
import type { Member } from '@/lib/roster'
import { plain } from '@/lib/text'
import { cn } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { ago, Face, whoIsId } from './bits'
import { ListState, useBoardRead } from './Threads'

export type ForMe = { cursor: number; items: ActivityItem[]; unread: number }

/**
 * What is for you on the whole board, for the list and the rail's count: read again each time the page reads
 * the board, and when `again` changes (the read marks' revision, so opening a thread clears its item).
 */
export const useForMe = (cursor: number | null, again: unknown) => useBoardRead<ForMe>(cursor === null ? null : '/api/for-me', cursor ?? 0, again)

const many = (count: number): string => (count > 99 ? '99+' : String(count))

/** Mentions of you, and the answers in threads you follow, the newest first. Opening one opens its thread. */
export function Activity({ forMe, members, onOpen }: { forMe: ReturnType<typeof useForMe>; members: Member[]; onOpen: (channel: string, thread: number) => void }) {
  const { value, problem } = forMe
  const nameOf = (id: string) => whoIsId(id, members).name
  return (
    <>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 py-3 max-md:px-1 max-md:py-2">
        {!value ? (
          <ListState problem={problem} />
        ) : value.items.length === 0 ? (
          <Empty>
            <EmptyHeader>
              <EmptyTitle className="text-base font-semibold">Nothing for you yet</EmptyTitle>
              <EmptyDescription>When someone names you, or answers in a thread you follow, it shows here, whatever the channel.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <ul className="m-0 flex list-none flex-col gap-1 p-0" aria-label="What is for you">
            {value.items.map((item) => {
              const who = whoIsId(item.by, members)
              const Icon = item.kind === 'mention' ? AtSign : MessageSquareReply
              return (
                <li key={`${item.kind}-${item.id}`}>
                  <button
                    type="button"
                    className="activity-item grid w-full grid-cols-[var(--avatar)_minmax(0,1fr)] gap-x-3 gap-y-1 rounded-lg p-2.5 text-left hover:bg-raise focus-visible:bg-raise focus-visible:outline-none"
                    data-unread={item.unread ? '' : undefined}
                    data-kind={item.kind}
                    onClick={() => onOpen(item.channel, item.thread)}
                  >
                    <span className="row-span-3"><Face person={who} /></span>
                    <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                      <Icon className="size-3.5 flex-none" aria-hidden />
                      <span className="truncate">
                        {item.kind === 'mention' ? 'Mention' : 'Reply'} in <span className="font-mono">#{item.channel}</span>
                        {item.root !== null && <> · {plain(item.root, nameOf)}</>}
                      </span>
                      <time className="ml-auto flex-none" dateTime={item.at}>{ago(item.at)}</time>
                      {item.unread && (
                        <span className={cn('unread flex-none rounded-full px-2 py-px font-medium', item.kind === 'mention' ? 'bg-primary text-primary-foreground' : 'bg-primary/15 text-primary')}>
                          {item.kind === 'reply' && item.replies > 1 ? `${many(item.replies)} new` : 'new'}
                        </span>
                      )}
                    </span>
                    <span className="flex items-center gap-1.5 text-sm"><b className={cn('font-semibold', !item.unread && 'font-medium')}>{who.name}</b>{who.kind === 'agent' && <Badge variant="agent">Agent</Badge>}</span>
                    {/* The board's words, drawn as text: nothing a message says is markup. */}
                    <span className={cn('line-clamp-2 text-base', item.unread ? 'text-foreground' : 'text-muted-foreground')}>{plain(item.text, nameOf)}</span>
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
