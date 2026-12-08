'use client'

import { useEffect, useState } from 'react'
import { AtSign, Hash } from 'lucide-react'
import type { AgentRow } from '@/lib/agents'
import { browserStore, draftKey, keepDraft, readDraft } from '@/lib/drafts'
import type { Member } from '@/lib/roster'
import { handle } from '@/lib/text'
import { Button } from '@/components/ui/button'
import { ago, Face } from './bits'
import { Connect } from './Connect'
import { ListState, useBoardRead } from './Threads'

/** Which rows each group lists. */
const KINDS = { Agents: 'agent', Connected: 'connected', People: 'person' } as const satisfies Record<string, AgentRow['kind']>

/** How often the list is read again while open, for who is listening. */
const PRESENCE_EVERY = 15_000

/**
 * Puts a handle at the end of what is typed in a channel's composer, kept as its draft: the composer reads it
 * when the channel opens. What was there already stays.
 */
export function prefillMention(me: string, channel: string, name: string): void {
  const store = browserStore()
  const key = draftKey(me, channel, null)
  const now = readDraft(store, key)
  keepDraft(store, key, `${now}${now && !/\s$/.test(now) ? ' ' : ''}${name} `)
}

/**
 * The roster's agents, the agents parade doesn't start (Connected: one joined with `mu connect`, or another
 * principal's, once it has written), and the board's people: when and where each was last heard, whether one
 * of the roster's is working now, and the task each holds. Open the channel where they last wrote, or start a
 * message there naming them.
 */
export function Agents(props: {
  cursor: number
  members: Member[]
  /** The channel on screen: where to name someone who hasn't written anywhere yet, and to connect an agent to. */
  here: string | null
  /** The board's channels, to connect an agent to one. */
  channels: string[]
  onChannel: (channel: string) => void
  onThread: (channel: string | null, thread: number) => void
  onMention: (channel: string, name: string) => void
}) {
  // Whether an agent listens isn't on the board's log, so nothing moves the cursor for it: read again now and then.
  const [tick, setTick] = useState(0)
  useEffect(() => {
    const every = setInterval(() => setTick((now) => now + 1), PRESENCE_EVERY)
    return () => clearInterval(every)
  }, [])
  const { value, problem } = useBoardRead<{ cursor: number; rows: AgentRow[] }>('/api/agents', props.cursor, tick)
  const person = props.members.find((member) => member.kind === 'person')
  const groups = value ? (['Agents', 'Connected', 'People'] as const).map((title) => [title, value.rows.filter((row) => row.kind === KINDS[title])] as const) : []
  return (
    <>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 py-3 max-md:px-1 max-md:py-2">
        {props.channels.length > 0 && <div className="mx-2.5 mb-3"><Connect channels={props.channels} here={props.here} /></div>}
        {!value ? (
          <ListState problem={problem} />
        ) : (
          groups.map(([title, rows]) => rows.length > 0 && (
            <section key={title} className="mb-4" aria-label={title}>
              <h2 className="mx-2.5 mb-1 flex items-baseline gap-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">
                {title} <span className="font-normal">{rows.length}</span>
              </h2>
              <ul className="m-0 flex list-none flex-col gap-1 p-0">
                {rows.map((row) => {
                  const member = props.members.find((entry) => entry.id === row.id)
                  const name = member && person && row.mention ? handle(member, person) : null
                  const where = row.last?.channel ?? props.here
                  return (
                    <li key={row.id} className="agent-row grid grid-cols-[var(--avatar)_minmax(0,1fr)] gap-x-3 gap-y-1 rounded-lg p-2.5" aria-label={row.name}>
                      <span className="row-span-3"><Face person={{ name: row.name, colour: row.colour, kind: row.kind }} busy={row.working !== null} /></span>
                      <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                        <b className="text-base font-semibold" style={row.colour ? { color: row.colour } : undefined}>{row.name}</b>
                        {row.you && <span className="text-xs text-muted-foreground">you</span>}
                        {row.kind === 'connected' && <span className="text-xs text-muted-foreground">via {row.id.slice(0, row.id.indexOf('+')).split(':').at(-1)}</span>}
                        {/* Parade doesn't run these, so there is no "working now": muster says whether it waits. */}
                        {row.presence?.listening && (
                          <span className="listening inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs text-live" title="It has a wait open on the board now">
                            <span className="size-1.5 rounded-full bg-live" aria-hidden /> listening
                          </span>
                        )}
                        {row.presence && !row.presence.listening && row.presence.seen && (
                          <span className="presence-seen text-xs text-muted-foreground" title="When it last called the board">
                            checked in <time dateTime={row.presence.seen}>{ago(row.presence.seen)}</time>{ago(row.presence.seen) === 'now' ? '' : ' ago'}
                          </span>
                        )}
                        {row.working && (
                          <Button variant="outline" size="xs" className="working-now rounded-full text-live" title="Open the thread it is working on" onClick={() => props.onThread(null, row.working!.thread)}>
                            <span className="size-1.5 animate-pulse rounded-full bg-live" aria-hidden /> working now
                          </Button>
                        )}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {row.last ? <>Last heard <time dateTime={row.last.at}>{ago(row.last.at)}</time>{ago(row.last.at) === 'now' ? '' : ' ago'} in <span className="font-mono">#{row.last.channel}</span></> : 'Not heard from yet'}
                      </span>
                      {row.task && (
                        <button type="button" className="task-held min-w-0 truncate text-left text-sm text-foreground hover:underline" onClick={() => props.onThread(row.task!.channel, row.task!.id)}>
                          Holds #{row.task.id}: {row.task.text}
                        </button>
                      )}
                      <span className="col-start-2 flex flex-wrap gap-1.5 pt-1">
                        {row.last && (
                          <Button variant="outline" size="xs" className="rounded-full text-muted-foreground" onClick={() => props.onChannel(row.last!.channel)}>
                            <Hash data-icon="inline-start" /> Open #{row.last.channel}
                          </Button>
                        )}
                        {name && where && (
                          <Button variant="outline" size="xs" className="rounded-full text-muted-foreground" onClick={() => props.onMention(where, name)}>
                            <AtSign data-icon="inline-start" /> Mention in #{where}
                          </Button>
                        )}
                      </span>
                    </li>
                  )
                })}
              </ul>
            </section>
          ))
        )}
      </div>
    </>
  )
}
