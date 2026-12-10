'use client'

import { useEffect, useState } from 'react'
import { AtSign, ChevronDown, Hash } from 'lucide-react'
import { isHere, type AgentRow } from '@/lib/agents'
import { browserStore, draftKey, keepDraft, readDraft } from '@/lib/drafts'
import type { Member } from '@/lib/roster'
import { titleOf } from '@/lib/brief'
import { handle } from '@/lib/text'
import { cn } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { clientOf, MAKERS, type Maker } from '@/lib/maker'
import { ago, Face } from './bits'
import { Connect } from './Connect'
import { ListState, useBoardRead } from './Threads'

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
      <DropdownMenuTrigger render={<Button variant="outline" size="xs" className="maker-menu rounded-full text-muted-foreground" aria-label={`Set ${row.name}'s maker`} />}>
        <span className="face-from" data-source={row.source ?? 'none'}>{faceFrom(row)}</span> <ChevronDown data-icon="inline-end" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-44">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Who made it</DropdownMenuLabel>
          {MAKERS.map((maker) => (
            <DropdownMenuItem key={maker} value={maker} onSelect={() => onMaker(row.id, maker)} aria-checked={confirmed === maker}>
              {MAKER_NAMES[maker]}{confirmed === maker ? ' (confirmed)' : ''}
            </DropdownMenuItem>
          ))}
          <DropdownMenuItem value="none" onSelect={() => onMaker(row.id, null)}>None</DropdownMenuItem>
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
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 py-3 max-md:px-1 max-md:py-2">
        {props.channels.length > 0 && <div className="mx-2.5 mb-3"><Connect channels={props.channels} here={props.here} /></div>}
        {!value ? (
          <ListState problem={problem} />
        ) : (
          <section aria-label="People and agents">
            <h2 className="mx-2.5 mb-1 flex items-baseline gap-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">
              People and agents <span className="font-normal">{value.rows.length}</span>
            </h2>
            <ul className="m-0 flex list-none flex-col gap-1 p-0">
              {value.rows.map((row) => {
                const member = props.members.find((entry) => entry.id === row.id)
                const name = member && person && row.mention ? handle(member, person) : null
                const where = row.last?.channel ?? props.here
                const agent = row.kind !== 'person'
                const here = isHere(row, now)
                const via = agent ? whose(row, person?.id) : null
                return (
                  <li key={row.id} className="agent-row grid grid-cols-[var(--avatar)_minmax(0,1fr)_auto] gap-x-3 gap-y-1 rounded-lg p-2.5" aria-label={row.name} data-kind={agent ? 'agent' : 'person'}>
                    <span className="relative row-span-3 self-start">
                      <Face person={{ name: row.name, colour: row.colour, kind: row.kind, maker: row.maker, source: row.source, claim: row.claim }} busy={row.working !== null} />
                      <span
                        className={cn('presence-dot absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full border-2 border-card', here ? 'bg-live' : 'bg-faint')}
                        data-here={here ? '' : undefined}
                        title={here ? 'Here now' : 'Not here now'}
                        aria-hidden
                      />
                    </span>
                    <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                      <b className="text-base font-semibold" style={row.colour ? { color: row.colour } : undefined}>{row.name}</b>
                      <span className="sr-only">{here ? 'here now' : 'not here now'}</span>
                      {via && <span className="text-xs text-muted-foreground">via {via}</span>}
                      {row.presence?.listening && (
                        <span className="listening inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs text-live" title="It has a wait open on the board now">
                          <span className="size-1.5 rounded-full bg-live" aria-hidden /> listening
                        </span>
                      )}
                      {agent && !row.working && !row.presence?.listening && row.presence?.seen && (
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
                    <span className="role col-start-3 row-start-1 self-center">
                      {row.you ? <span className="text-xs text-muted-foreground">you</span> : agent ? <Badge variant="agent">Agent</Badge> : null}
                    </span>
                    <span className="col-span-2 col-start-2 text-xs text-muted-foreground">
                      {row.last ? <>Last heard <time dateTime={row.last.at}>{ago(row.last.at)}</time>{ago(row.last.at) === 'now' ? '' : ' ago'} in <span className="font-mono">#{row.last.channel}</span></> : 'Not heard from yet'}
                    </span>
                    {row.task && (
                      <button type="button" className="task-held col-span-2 col-start-2 min-w-0 truncate text-left text-sm text-foreground hover:underline" onClick={() => props.onThread(row.task!.channel, row.task!.id)}>
                        Holds #{row.task.id}: {titleOf(row.task.text)}
                      </button>
                    )}
                    <span className="col-span-2 col-start-2 flex flex-wrap gap-1.5 pt-1">
                      {agent && <MakerMenu row={row} onMaker={props.onMaker} />}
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
        )}
      </div>
    </>
  )
}
