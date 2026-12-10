'use client'

import { useEffect, useState } from 'react'
import { AtSign, ChevronDown, Hash } from 'lucide-react'
import { isHere, type AgentRow } from '@/lib/agents'
import { browserStore, draftKey, keepDraft, readDraft } from '@/lib/drafts'
import type { Member } from '@/lib/roster'
import { titleOf } from '@/lib/brief'
import { handle } from '@/lib/text'
import { cn } from '@/lib/utils'
import { Badge, BadgeDot } from '@keystoneui/react/badge'
import { Button } from '@keystoneui/react/button'
import { Item, ItemActions, ItemContent, ItemDescription, ItemMedia, ItemTitle } from '@keystoneui/react/item'
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@keystoneui/react/dropdown-menu'
import { clientOf, MAKERS, type Maker } from '@/lib/maker'
import { ago, Face } from './bits'
import { Connect } from './Connect'
import { ListState } from './Threads'
import { AgentTag } from '@/components/parade/chip'
import { useBoardRead } from '@/hooks/use-board-read'
import { AgentQueue } from '@/components/AgentQueue'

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

/** Whose an agent is, by its ID's principal, when it isn't yours: another principal's agent says so. */
const whose = (row: AgentRow, me: string | undefined): string | null => {
  const at = row.id.indexOf('+')
  const principal = at < 0 ? null : row.id.slice(0, at)
  return principal && principal !== me ? (principal.split(':').at(-1) ?? principal) : null
}

const MAKER_NAMES: Record<Maker, string> = { claude: 'Claude', codex: 'Codex', gemini: 'Gemini', grok: 'Grok' }

/** Where an agent's face comes from, in a few words: what parade runs, what the owner confirmed, or what it says. */
function faceFrom(row: AgentRow): string {
  if (row.source === 'seen') return `${MAKER_NAMES[row.maker!]}: parade runs it`
  if (row.source === 'confirmed') return row.maker ? `${MAKER_NAMES[row.maker]}: confirmed` : 'Confirmed: no glyph for it'
  const claimed = clientOf(row.claim)
  if (row.source === 'claimed') return `Says ${claimed?.name ?? row.claim}: not confirmed`
  return row.claim ? `Says ${row.claim}` : 'No maker'
}

/**
 * Sets or clears an agent's maker in muster, as the board's owner: a menu of the makers the page draws, and None,
 * which clears what was confirmed so the face shows what is seen or claimed again.
 */
function MakerMenu({ row, onMaker }: { row: AgentRow; onMaker: (actor: string, maker: Maker | null) => void }) {
  const confirmed = row.source === 'confirmed' ? row.maker : null
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="outline" size="xs" className="maker-menu text-muted-foreground" aria-label={`Set ${row.name}'s maker`} />}>
        <span className="face-from" data-source={row.source ?? 'none'}>{faceFrom(row)}</span> <ChevronDown data-icon="inline-end" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-44">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Who made it</DropdownMenuLabel>
          {MAKERS.map((maker) => (
            <DropdownMenuItem key={maker} onClick={() => onMaker(row.id, maker)}>
              {MAKER_NAMES[maker]}{confirmed === maker ? ' (confirmed)' : ''}
            </DropdownMenuItem>
          ))}
          <DropdownMenuItem onClick={() => onMaker(row.id, null)}>None</DropdownMenuItem>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/**
 * Everyone on the board, in one list: the agents (the roster's, then any other that has written: one of yours
 * writing under a profile of its own, one joined with `mu connect`, another principal's), then the people, you
 * first. Each ends with "Agent" or "you", and a dot on its face says whether they are here now. When and where
 * each was last heard, whether one of the roster's is working now, and the task each holds. Open the channel
 * where they last wrote, or start a message there naming them.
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
  /** Confirms an agent's maker in muster, or clears it with null. */
  onMaker: (actor: string, maker: Maker | null) => void
}) {
  // Whether someone listens isn't on the board's log, so nothing moves the cursor for it: read again now and then.
  const [tick, setTick] = useState(0)
  useEffect(() => {
    const every = setInterval(() => setTick((now) => now + 1), PRESENCE_EVERY)
    return () => clearInterval(every)
  }, [])
  const { value, problem } = useBoardRead<{ cursor: number; rows: AgentRow[] }>('/api/agents', props.cursor, tick)
  const person = props.members.find((member) => member.kind === 'person')
  const now = Date.now()
  return (
    <>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-2 py-3 *:mx-auto *:w-full *:max-w-3xl max-md:px-1 max-md:py-2">
        {props.channels.length > 0 && <div className="mb-3 px-2.5"><Connect channels={props.channels} here={props.here} /></div>}
        {!value ? (
          <ListState problem={problem} />
        ) : (
          <section aria-label="People and agents">
            <h2 className="mx-2.5 mb-1 flex items-baseline gap-2 text-xs font-medium tracking-[0.06em] text-muted-foreground uppercase">
              Everyone <span className="font-normal tabular-nums">{value.rows.length}</span>
            </h2>
            <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
              {value.rows.map((row) => {
                const member = props.members.find((entry) => entry.id === row.id)
                const name = member && person && row.mention ? handle(member, person) : null
                const where = row.last?.channel ?? props.here
                const agent = row.kind !== 'person'
                const here = isHere(row, now)
                const via = agent ? whose(row, person?.id) : null
                return (
                  <Item key={row.id} render={<li />} size="sm" className="agent-row items-start hover:bg-muted/40" aria-label={row.name} data-kind={agent ? 'agent' : 'person'}>
                    <ItemMedia className="relative self-start">
                      <Face person={{ name: row.name, colour: row.colour, kind: row.kind, maker: row.maker, source: row.source, claim: row.claim }} busy={row.working !== null} />
                      <span
                        className={cn('presence-dot absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full ring-2 ring-panel', here ? 'bg-success' : 'bg-faint')}
                        data-here={here ? '' : undefined}
                        title={here ? 'Here now' : 'Not here now'}
                        aria-hidden
                      />
                    </ItemMedia>
                    <ItemContent className="min-w-0 gap-1">
                      <ItemTitle className="flex-wrap gap-x-2 gap-y-1">
                        <b className="font-semibold" style={row.colour ? { color: row.colour } : undefined}>{row.name}</b>
                        <span className="sr-only">{here ? 'here now' : 'not here now'}</span>
                        {via && <span className="text-xs font-normal text-muted-foreground">via {via}</span>}
                        {row.presence?.listening && (
                          <Badge variant="success" size="sm" className="listening" title="It has a wait open on the board now"><BadgeDot /> listening</Badge>
                        )}
                        {agent && !row.working && !row.presence?.listening && row.presence?.seen && (
                          <span className="presence-seen text-xs font-normal text-muted-foreground" title="When it last called the board">
                            checked in <time dateTime={row.presence.seen}>{ago(row.presence.seen)}</time>{ago(row.presence.seen) === 'now' ? '' : ' ago'}
                          </span>
                        )}
                        {row.working && (
                          <Button variant="outline" size="xs" className="working-now text-success-text" title="Open the thread it is working on" onClick={() => props.onThread(null, row.working!.thread)}>
                            <span className="size-1.5 rounded-full bg-success motion-safe:animate-pulse" aria-hidden /> working now
                          </Button>
                        )}
                      </ItemTitle>
                      <ItemDescription className="text-xs">
                        {row.last ? <>Last heard <time dateTime={row.last.at}>{ago(row.last.at)}</time>{ago(row.last.at) === 'now' ? '' : ' ago'} in <span className="font-mono wrap-anywhere">#{row.last.channel}</span></> : 'Not heard from yet'}
                      </ItemDescription>
                      {/* An agent's held task is the first in its queue, below; a person has no queue. */}
                      {!agent && row.task && (
                        <button type="button" className="task-held min-w-0 truncate text-left text-sm text-foreground hover:underline" onClick={() => props.onThread(row.task!.channel, row.task!.id)}>
                          Holds #{row.task.id}: {titleOf(row.task.text)}
                        </button>
                      )}
                      {agent && <AgentQueue name={row.name} items={row.queue} running={row.working !== null} onThread={props.onThread} />}
                      {(agent || row.last || (name && where)) && (
                        <span className="flex flex-wrap gap-1.5 pt-1">
                          {agent && <MakerMenu row={row} onMaker={props.onMaker} />}
                          {row.last && (
                            <Button variant="outline" size="xs" className="max-w-full min-w-0 text-muted-foreground" title={`Open #${row.last.channel}`} onClick={() => props.onChannel(row.last!.channel)}>
                              <Hash data-icon="inline-start" /> <span className="min-w-0 truncate">Open #{row.last.channel}</span>
                            </Button>
                          )}
                          {name && where && (
                            <Button variant="outline" size="xs" className="max-w-full min-w-0 text-muted-foreground" title={`Mention in #${where}`} onClick={() => props.onMention(where, name)}>
                              <AtSign data-icon="inline-start" /> <span className="min-w-0 truncate">Mention in #{where}</span>
                            </Button>
                          )}
                        </span>
                      )}
                    </ItemContent>
                    <ItemActions className="role self-start pt-0.5">
                      {row.you ? <span className="text-xs text-muted-foreground">you</span> : agent ? <AgentTag /> : null}
                    </ItemActions>
                  </Item>
                )
              })}
            </ul>
          </section>
        )}
      </div>
    </>
  )
}
