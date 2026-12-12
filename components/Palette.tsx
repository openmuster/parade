'use client'

import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { CalendarDays, Hash, List as ListIcon, MessageSquare, Plus, Search } from 'lucide-react'
import type { Message } from '@openmuster/muster'
import { read } from '@/lib/client'
import { composing } from '@/lib/keys'
import { LIST_NAMES, LISTS, type List } from '@/lib/follow'
import { browserStore } from '@/lib/drafts'
import type { Member } from '@/lib/roster'
import { jumps, keepRecent, latestOnly, narrowed, parseSearch, readRecent, recentKey, snippet, type Found, type Jump } from '@/lib/search'
import { plain, settled } from '@/lib/text'
import { Modal, ModalContent, ModalDescription, ModalTitle } from '@keystoneui/react/modal'
import { Spinner } from '@keystoneui/react/spinner'
import { toast } from '@/lib/toast'
import { useLagged } from '@/hooks/use-lagged'
import { Face, whoIs, whoIsId } from './bits'

/** Where a choice leads: a channel, or a thread, at one of its replies when `reply` is set. */
export type Destination = { channel: string; thread: number | null; reply: number | null }

/** How long typing has to pause before the board is asked. */
const PAUSE = 200

type Choice = { id: string; jump?: Jump; message?: Message }

const toMessage = (message: Message): Destination => ({ channel: message.channel, thread: message.thread, reply: message.re === null ? null : message.id })

/**
 * Search or jump to: a channel, a person or an agent (to where they last wrote), or a message. Jumps are
 * worked out here, from what the page already has; messages are asked of the board as typing pauses, and an
 * answer to anything but the latest question is dropped. Everything a result shows is drawn as text.
 */
export function Palette(props: { open: boolean; onOpenChange: (open: boolean) => void; channels: string[]; members: Member[]; me: string; channel: string | null; onGo: (to: Destination) => void; onList: (list: List | 'files' | 'date' | 'new-work') => void; newWork?: boolean }) {
  const { open, members, me, channel } = props
  const [typed, setTyped] = useState('')
  const [at, setAt] = useState(0)
  const [found, setFound] = useState<(Found & { words: string[] }) | null>(null)
  // Searching from the first key (so "Nothing found" waits for an answer); fetching once the board is asked.
  const [searching, setSearching] = useState(false)
  const [fetching, setFetching] = useState(false)
  const spinning = useLagged(fetching)
  const [recent, setRecent] = useState<string[]>([])
  const asks = useRef(latestOnly())
  const list = useId()

  // The channel on screen is the latest opened, however it was opened.
  useEffect(() => {
    if (!me) return
    setRecent(channel ? keepRecent(browserStore(), recentKey(me), channel) : readRecent(browserStore(), recentKey(me)))
  }, [me, channel])

  useEffect(() => {
    if (!open) return
    setTyped('')
    setFound(null)
    setAt(0)
  }, [open])

  const query = useMemo(() => parseSearch(typed), [typed])
  const asking = typed.trim() !== '' && query.words.length > 0
  useEffect(() => {
    const ask = asks.current.ask()
    if (!asking) {
      setSearching(false)
      setFetching(false)
      setFound(null)
      return
    }
    setSearching(true)
    const wait = setTimeout(() => {
      setFetching(true)
      read<Found>(`/api/search?${new URLSearchParams({ q: typed })}`).then(
        (answer) => {
          if (!asks.current.isLatest(ask)) return
          setFound({ ...answer, words: query.words })
          setSearching(false)
          setFetching(false)
        },
        (error: Error) => {
          if (!asks.current.isLatest(ask)) return
          setSearching(false)
          setFetching(false)
          setFound(null)
          toast(error.message, { type: 'error' })
        },
      )
    }, PAUSE)
    return () => clearTimeout(wait)
  }, [typed, asking, query])

  const choices = useMemo<Choice[]>(() => {
    const offered = narrowed(query) ? [] : jumps(typed, props.channels, members, recent, channel, { views: [...LISTS.map((list) => ({ list, name: LIST_NAMES[list] })), ...(channel ? [{ list: 'files', name: `Files in #${channel}` }, { list: 'date', name: 'Go to date…' }] : []), ...(channel && props.newWork ? [{ list: 'new-work', name: 'New work…' }] : [])] })
    return [
      ...offered.map((jump): Choice => ({ id: jump.kind === 'channel' ? `c:${jump.path}` : jump.kind === 'view' ? `v:${jump.list}` : `a:${jump.member.id}`, jump })),
      ...(found?.messages ?? []).map((message): Choice => ({ id: `m:${message.id}`, message })),
    ]
  }, [query, typed, props.channels, members, recent, channel, found, props.newWork])
  useEffect(() => setAt(0), [typed])
  const active = Math.min(at, Math.max(0, choices.length - 1))
  useEffect(() => {
    if (open) document.getElementById(`${list}-${active}`)?.scrollIntoView({ block: 'nearest' })
  }, [open, list, active])

  // A choice that opens a box of its own (the date) waits until the palette has closed and given the focus back,
  // then opens: two dialogs at once fight over the focus, and the one leaving would win.
  const after = useRef<(() => void) | null>(null)
  const choose = async (choice: Choice | undefined) => {
    if (!choice) return
    props.onOpenChange(false)
    if (choice.jump?.kind === 'view' && (choice.jump.list === 'date' || choice.jump.list === 'new-work')) {
      const list = choice.jump.list
      return void (after.current = () => props.onList(list))
    }
    if (choice.message) return props.onGo(toMessage(choice.message))
    if (choice.jump?.kind === 'channel') return props.onGo({ channel: choice.jump.path, thread: null, reply: null })
    if (choice.jump?.kind === 'view') return props.onList(choice.jump.list as List | 'files' | 'date')
    if (choice.jump?.kind === 'member') {
      const member = choice.jump.member
      try {
        const { messages } = await read<Found>(`/api/search?${new URLSearchParams({ who: member.id })}`)
        if (messages[0]) props.onGo(toMessage(messages[0]))
        else toast(`${member.name} hasn’t written on this board lately`)
      } catch (error) {
        toast((error as Error).message, { type: 'error' })
      }
    }
  }

  const nameOf = (id: string) => whoIsId(id, members).name
  const empty = typed.trim() !== '' && !searching && choices.length === 0
  return (
    <Modal open={open} onOpenChange={props.onOpenChange} onOpenChangeComplete={(now) => { if (!now) { after.current?.(); after.current = null } }}>
      <ModalContent showCloseButton={false} overlayClassName="palette-overlay" className="palette top-[12%] max-h-[70dvh] translate-y-0 grid-rows-[auto_minmax(0,1fr)_auto] gap-0 overflow-hidden p-0 sm:max-w-xl">
        <ModalTitle className="sr-only">Search or jump to</ModalTitle>
        <label className="flex items-center gap-2.5 border-b px-3.5 py-3 focus-within:ring-2 focus-within:ring-inset focus-within:ring-ring">
          {spinning ? <Spinner className="size-4 text-muted-foreground" /> : <Search className="size-4 text-muted-foreground" aria-hidden />}
          <input
            autoFocus
            role="combobox"
            aria-label="Search or jump to"
            aria-expanded={choices.length > 0}
            aria-controls={list}
            aria-activedescendant={choices.length ? `${list}-${active}` : undefined}
            aria-autocomplete="list"
            className="min-w-0 flex-1 bg-transparent text-field outline-none placeholder:text-faint pointer-fine:text-base"
            placeholder="Channels, people and agents, or words in a message"
            autoComplete="off"
            enterKeyHint="search"
            spellCheck={false}
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault()
                if (choices.length) setAt((active + (event.key === 'ArrowDown' ? 1 : choices.length - 1)) % choices.length)
              } else if (event.key === 'Enter' && !composing(event.nativeEvent)) {
                event.preventDefault()
                void choose(choices[active])
              }
            }}
          />
        </label>
        <ul id={list} role="listbox" aria-label="Results" className="min-h-0 overflow-y-auto p-1.5 empty:hidden">
          {choices.map((choice, index) => (
            <li
              key={choice.id}
              id={`${list}-${index}`}
              role="option"
              aria-selected={index === active}
              className="flex cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2 aria-selected:bg-accent"
              onMouseMove={() => setAt(index)}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => void choose(choice)}
            >
              {choice.jump?.kind === 'channel' && (
                <>
                  <Hash className="size-4 flex-none text-muted-foreground" aria-hidden />
                  <span className="truncate font-medium">{choice.jump.path}</span>
                  {recent.includes(choice.jump.path) && <span className="ml-auto shrink-0 text-xs whitespace-nowrap text-muted-foreground">recent</span>}
                </>
              )}
              {choice.jump?.kind === 'view' && (
                <>
                  {choice.jump.list === 'date' ? <CalendarDays className="size-4 flex-none text-muted-foreground" aria-hidden /> : choice.jump.list === 'new-work' ? <Plus className="size-4 flex-none text-muted-foreground" aria-hidden /> : <ListIcon className="size-4 flex-none text-muted-foreground" aria-hidden />}
                  <span className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap font-medium">{choice.jump.name}</span>
                  <span className="ml-auto shrink-0 text-xs whitespace-nowrap text-muted-foreground">{choice.jump.list === 'date' || choice.jump.list === 'new-work' ? `in #${channel}` : 'list'}</span>
                </>
              )}
              {choice.jump?.kind === 'member' && (
                <>
                  <Face person={choice.jump.member} />
                  <span className="truncate font-medium">{choice.jump.member.name}</span>
                  <span className="ml-auto shrink-0 text-xs whitespace-nowrap text-muted-foreground">{choice.jump.member.kind === 'person' ? 'person' : 'agent'} · where they last wrote</span>
                </>
              )}
              {choice.message && (
                <>
                  <MessageSquare className="size-4 flex-none self-start mt-0.5 text-muted-foreground" aria-hidden />
                  <span className="grid min-w-0 gap-0.5">
                    <span className="flex min-w-0 gap-1.5 text-xs text-muted-foreground">
                      <span className="truncate">#{choice.message.channel}</span>
                      <span aria-hidden>·</span>
                      <span className="truncate">{whoIs(choice.message.by, members).name}</span>
                      {choice.message.re !== null && <span>· reply</span>}
                    </span>
                    <span className="line-clamp-2 text-sm">{snippet(plain(settled(choice.message.text, choice.message.mentions), nameOf), found?.words ?? [])}</span>
                  </span>
                </>
              )}
            </li>
          ))}
        </ul>
        <ModalDescription className="border-t px-3.5 py-2 text-xs">
          {empty
            ? query.words.length === 0
              ? 'Add a word to search for. Operators narrow a search but don’t make one.'
              : 'Nothing found. Search matches whole words.'
            : found?.ignored.length
              ? `Not used: ${found.ignored.join(' ')}. Narrow with from: in: has:file is:thread.`
              : <>Narrow with <code>from:</code> <code>in:</code> <code>has:file</code> <code>is:thread</code>. ↑↓ to move, Enter to open, Esc to close.</>}
        </ModalDescription>
      </ModalContent>
    </Modal>
  )
}
