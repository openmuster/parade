'use client'

import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react'
import { ChevronLeft, Share2 } from 'lucide-react'
import type { Attachment, Message } from '@openmuster/muster'
import { read, Refused, write } from '@/lib/client'
import { COLUMN_NAMES, type Column } from '@/lib/columns'
import { draftKey } from '@/lib/drafts'
import { LIST_NAMES, listOf, type List } from '@/lib/follow'
import { shown as whatToShow, type Page, type Shown } from '@/lib/preview'
import type { Snapshot } from '@/lib/snapshot'
import { landing, presetDay, sayLanding, type Preset } from '@/lib/jump'
import { initial, MAX_PAGES, pagesOf, reduce, sendKey, sendRequest, THREAD_PAGE, viewKey, type Pending } from '@/lib/store'
import { toBoard } from '@/lib/text'
import { channelTree, railOrder } from '@/lib/channel-tree'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { Spinner } from '@/components/ui/spinner'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { toast, Toaster } from '@/components/ui/toast'
import { Face, whoIsId } from './bits'
import { QuestionBanner } from './Question'
import { Board, type Moved } from './Board'
import { DayDivider, dayStarts, zone, type DayJump } from './DayDivider'
import { JumpToDate } from './JumpToDate'
import { Mark } from './Mark'
import { Composer } from './Composer'
import { MessageView } from './Message'
import { NewChannel } from './NewChannel'
import { LoadOlder } from './LoadOlder'
import { Canvas, itemsOf, Live, PaneBar, Preview } from './Pane'
import { Resizer, splitStyle, useSplit } from './Resizer'
import { useFeedNotice } from './Connection'
import { TaskActions } from './TaskActions'
import { Activity, useForMe } from './Activity'
import { Agents, prefillMention } from './Agents'
import { FollowToggle, ListBar, Threads } from './Threads'
import { Files } from './Files'
import { ViewLinks } from './ViewLinks'
import { Unsent } from './Unsent'
import { UnreadBell, UnreadCount, UnreadDivider, useUnread } from './Unread'
import { Channels } from './Channels'
import { useWorking, WorkingCard } from './Working'
import { KeySheet, useKeys } from './Keys'
import { Palette } from './Palette'

/** `pages`: how far back a channel's threads go, kept in the address so a reload, and each re-read, goes as far. `list`: a list beside the channels (`v=threads`). `files`: the channel's files (`v=files`). */
type View = { channel: string | null; thread: number | null; board: boolean; pages?: number; list?: List | null; files?: boolean }
type Tab = 'chat' | 'preview' | 'canvas'

const fromUrl = (): View => {
  const query = new URLSearchParams(location.search)
  const thread = Number(query.get('t'))
  return { channel: query.get('c'), thread: Number.isInteger(thread) && thread > 0 ? thread : null, board: query.get('v') === 'board', pages: pagesOf(query.get('p') ?? 1), list: listOf(query.get('v')), files: query.get('v') === 'files' }
}
const toUrl = (view: View): string => {
  const query = new URLSearchParams()
  if (view.channel) query.set('c', view.channel)
  if (view.thread) query.set('t', String(view.thread))
  if (view.board) query.set('v', 'board')
  else if (view.files) query.set('v', 'files')
  else if (view.list) query.set('v', view.list)
  if ((view.pages ?? 1) > 1) query.set('p', String(view.pages))
  const text = query.toString()
  return text ? `?${text}` : location.pathname
}
/** A thread opened from the board keeps `board`, so going back goes to the board. Only the board itself reads tasks. */
const showsBoard = (view: View): boolean => view.board && view.thread === null
/** Whether a view is a channel's list of threads, where a jump to a date lands. */
const listsThreads = (view: View): boolean => view.thread === null && !view.board && !view.list && !view.files
/** Whether two views are of the same place, however far back they read: going further back is not going elsewhere. */
const samePlace = (a: View | null, b: View): boolean => !!a && a.channel === b.channel && a.thread === b.thread && a.board === b.board && (a.list ?? null) === (b.list ?? null) && !!a.files === !!b.files

// The key in the link is traded for a cookie once per page load, and everything that reads the board waits
// for that trade: React runs an effect twice in development, and the second run must not read ahead of it.
let keyed: Promise<void> | null = null
const tradeKey = (): Promise<void> =>
  (keyed ??= (async () => {
    const key = new URLSearchParams(location.hash.slice(1)).get('k')
    if (!key) return
    history.replaceState(null, '', location.pathname + location.search)
    await write('/api/key', { key }).catch(() => {})
  })())

/** Why a read is refused that trying again won't change: the key, the address, or where the request came from. */
const UNFIXABLE = new Set(['key', 'host', 'origin'])

const panel = 'panel flex min-h-0 min-w-0 flex-col overflow-hidden rounded-[22px] border bg-card'
const iconButton = 'rounded-full text-muted-foreground'

export function App() {
  const [state, dispatch] = useReducer(reduce, initial)
  const [view, setView] = useState<View | null>(null)
  const [tab, setTab] = useState<Tab>('chat')
  const [pinned, setPinned] = useState<Shown | null>(null)
  const [reload, setReload] = useState(0)
  const [page, setPage] = useState<Page | null>(null)
  const [moving, setMoving] = useState<Moved | null>(null)
  const [split, setSplit] = useSplit()
  const notice = useFeedNotice(state.live)
  const current = useRef<View | null>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const stuck = useRef(true)
  // A jump to a day in a channel, until it lands: the page reads further back until it can say where.
  const [jump, setJump] = useState<{ channel: string; day: number } | null>(null)
  // The thread a jump landed on, marked for a moment.
  const [lit, setLit] = useState<number | null>(null)
  // The date box, open from this moment's day when not null.
  const [choosing, setChoosing] = useState<string | null>(null)

  const load = useCallback(async (which: View) => {
    const board = showsBoard(which)
    const key = viewKey(which.channel, which.thread, board, which.pages)
    const query = new URLSearchParams()
    if (which.channel) query.set('c', which.channel)
    if (which.thread) query.set('t', String(which.thread))
    if (board) query.set('v', 'board')
    if ((which.pages ?? 1) > 1) query.set('p', String(which.pages))
    try {
      dispatch({ type: 'snapshot', view: key, snapshot: await read<Snapshot>(`/api/snapshot?${query}`) })
    } catch (error) {
      dispatch({ type: 'blocked', reason: error instanceof Refused ? error.reason : 'unreachable', message: (error as Error).message })
    }
  }, [])

  // Once, in the browser: trade the key in the link for a cookie and take it out of the address, then read the view from the address.
  useEffect(() => {
    let over = false
    void (async () => {
      await tradeKey()
      if (over) return
      setPage({ protocol: location.protocol, hostname: location.hostname, port: location.port })
      setView(fromUrl())
    })()
    const back = () => setView(fromUrl())
    addEventListener('popstate', back)
    return () => {
      over = true
      removeEventListener('popstate', back)
    }
  }, [])

  useEffect(() => {
    if (!view) return
    const moved = !samePlace(current.current, view)
    current.current = view
    if (moved) {
      stuck.current = true
      setPinned(null)
      setMoving(null)
      // A jump lands only in its channel's list: going anywhere else leaves it.
      setJump((now) => (now && listsThreads(view) && view.channel === now.channel ? now : null))
    }
    dispatch({ type: 'view', view: viewKey(view.channel, view.thread, showsBoard(view), view.pages) })
    void load(view)
  }, [view, load])

  // A read that failed is tried again, at once and then less often, until one lands: the feed can be up while
  // the reads are not, and it says nothing more when they come back. Not when the key or the address is wrong.
  const misses = useRef(0)
  useEffect(() => {
    if (!state.blocked) {
      misses.current = 0
      return
    }
    if (UNFIXABLE.has(state.blocked.reason)) return
    const again = setTimeout(() => current.current && void load(current.current), Math.min(1000 * 2 ** misses.current++, 15_000))
    return () => clearTimeout(again)
  }, [state.blocked, load])

  // The feed says only that something landed; the page then reads the view again. A browser connects again by
  // itself after a drop, but gives up on an answer that isn't a stream (a refusal, a proxy's error page): then
  // the page opens a new one, after a second and then less often, and its `hello` reads what was missed.
  useEffect(() => {
    if (!view) return
    let feed: EventSource
    let wait = 1000
    let reopen: ReturnType<typeof setTimeout> | undefined
    const again = () => current.current && void load(current.current)
    const connect = () => {
      const opened = (feed = new EventSource('/api/feed'))
      opened.addEventListener('hello', () => {
        wait = 1000
        dispatch({ type: 'live', live: true })
        again()
      })
      opened.addEventListener('news', again)
      opened.onerror = () => {
        dispatch({ type: 'live', live: false })
        if (opened !== feed || opened.readyState !== EventSource.CLOSED) return
        reopen = setTimeout(connect, wait)
        wait = Math.min(wait * 2, 15_000)
      }
    }
    connect()
    return () => {
      clearTimeout(reopen)
      feed.close()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view === null, load])

  const snapshot = state.snapshot
  const open = snapshot?.open ?? null
  const working = useWorking(open?.message.id ?? null)
  const channel = snapshot?.channel ?? view?.channel ?? null
  const members = snapshot?.members ?? []
  const me = snapshot?.me.id ?? ''
  // What is drawn follows the snapshot on screen, not the address: until the next view's read lands, the
  // last one stays as it was, rather than drawing a board's read as a thread list or the other way round.
  const board = snapshot?.tasks != null

  const go = (next: View) => {
    history.pushState(null, '', toUrl(next))
    setView(next)
  }
  /** Goes to a thread, at one of its replies when given one (`#m<id>`). */
  const goTo = (next: View, reply: number | null) => {
    history.pushState(null, '', toUrl(next) + (reply ? `#m${reply}` : ''))
    setView(next)
    // A reply in the thread already open is drawn already: it won't scroll itself there on mount.
    if (reply) requestAnimationFrame(() => document.getElementById(`m${reply}`)?.scrollIntoView({ block: 'center' }))
  }
  // A list covers the channel: what is under it isn't being looked at, so it isn't marked read. A thread opened from one keeps it, so going back goes to the list.
  const listing = view && view.thread === null ? (view.list ?? null) : null
  // The channel's files cover its list the same way. A thread opened from them keeps `files`, so going back goes to them.
  const filing = !!view?.files && view.thread === null && !listing
  const looked = useMemo(() => ((listing || filing) && snapshot ? { ...snapshot, threads: [] } : snapshot), [listing, filing, snapshot])
  const unread = useUnread(looked, { open: (to, thread) => go({ channel: to, thread, board: false }) })
  // The channels in the rail's order, grouped by their first part: the order the keys step through and the palette lists.
  const railChannels = useMemo(() => railOrder(channelTree(snapshot?.channels.map((entry) => entry.path) ?? [])), [snapshot?.channels])
  const keys = useKeys({
    channels: railChannels,
    // The address's channel, not the snapshot's: that one lags until the next read lands, so a second ⌥↓ would step from the old place.
    channel: view?.channel ?? channel,
    thread: open !== null,
    openChannel: (path) => go({ channel: path, thread: null, board, files: filing }),
    closeThread: () => go({ channel, thread: null, board: view?.board ?? false, list: view?.list ?? null, files: view?.files ?? false }),
    closePane: () => setTab('chat'),
    news: unread.news,
    markRead: () => !listing && !filing && channel && unread.markChannel(channel, snapshot?.threads.map((thread) => thread.message.id) ?? []),
  })
  // Read again when a mark is taken, and when a list opens: a follow is written from the thread, past the read marks the page holds.
  const forMe = useForMe(snapshot?.cursor ?? null, `${unread.reads?.rev ?? 0}:${listing ?? ''}`)

  // What is on screen to look at: the open thread, or each thread's first and latest message.
  const messages = useMemo<Message[]>(() => {
    if (!snapshot) return []
    if (snapshot.open) return [snapshot.open.message, ...snapshot.open.replies]
    return snapshot.threads.flatMap((thread) => (thread.last && thread.last.id !== thread.message.id ? [thread.message, thread.last] : [thread.message]))
  }, [snapshot])
  const showing: Shown = pinned ?? (page ? whatToShow(messages, page) : { kind: 'none' })
  const items = useMemo(() => (page ? itemsOf(messages, page) : []), [messages, page])
  const busy = (id: string): boolean => messages.some((message) => message.reactions.eyes?.includes(id))
  const pending = state.pending.filter((entry) => (open ? entry.thread === open.message.id : entry.thread === null && entry.channel === channel))

  // New messages keep the reader at the bottom only if that is where they were: nothing moves what someone is reading.
  const count = (open ? open.replies.length : snapshot?.threads.length ?? 0) + pending.length
  const written = working.reduce((sum, entry) => sum + entry.steps.length + entry.text.length, 0)
  useLayoutEffect(() => {
    const el = scroller.current
    if (el && stuck.current) el.scrollTop = el.scrollHeight
  }, [count, written, open?.message.id, channel])
  // Older threads land above the one being read: keep that one where it was on screen.
  const anchor = useRef<{ pages: number; fromBottom: number } | null>(null)
  useLayoutEffect(() => {
    const el = scroller.current
    if (!el || !anchor.current || snapshot?.pages !== anchor.current.pages) return
    el.scrollTop = el.scrollHeight - anchor.current.fromBottom
    anchor.current = null
  }, [snapshot?.pages, snapshot?.threads.length])

  const loadOlder = () => {
    if (!view) return
    const next = { ...view, pages: (view.pages ?? 1) + 1 }
    const el = scroller.current
    anchor.current = el ? { pages: next.pages, fromBottom: el.scrollHeight - el.scrollTop } : null
    // Not a step to go back over: the same place, read further back.
    history.replaceState(null, '', toUrl(next))
    setView(next)
  }

  /** Goes to the first thread in the channel on a day or after it, in its list of threads. */
  const jumpTo = (day: number) => {
    if (!view || !channel) return
    setJump({ channel, day })
    setLit(null)
    stuck.current = false
    if (!listsThreads(view)) go({ channel, thread: null, board: false, pages: view.channel === channel ? view.pages : 1 })
    else if (view.channel !== channel) {
      // The channel was the board's first, not named in the address: name it, so the jump can tell it is still there.
      const named = { ...view, channel }
      history.replaceState(null, '', toUrl(named))
      setView(named)
    }
  }
  const dayJump: DayJump = { preset: (preset: Preset) => jumpTo(presetDay(preset, Date.now(), zone())), choose: (at) => setChoosing(at) }

  // Once the list is read as far back as the address asks, a jump either lands or reads a page further back.
  useEffect(() => {
    if (!jump || !view || !snapshot || !listsThreads(view) || view.channel !== jump.channel) return
    if (snapshot.channel !== jump.channel || snapshot.open || snapshot.tasks || snapshot.pages !== pagesOf(view.pages ?? 1)) return
    const reader = { now: Date.now(), timeZone: zone() }
    const where = landing(snapshot, jump.day, reader.timeZone, MAX_PAGES)
    stuck.current = false
    if (where.kind === 'more') {
      const next = { ...view, pages: snapshot.pages + 1 }
      // Not a step to go back over: the same place, read further back.
      history.replaceState(null, '', toUrl(next))
      setView(next)
      return
    }
    setJump(null)
    const said = sayLanding(where, jump.day, jump.channel, MAX_PAGES * THREAD_PAGE, reader)
    if (said) toast(said)
    if (where.kind === 'empty') return
    setLit(where.id)
    // The focus goes with it, so the keys go on from there.
    requestAnimationFrame(() => {
      const row = document.querySelector<HTMLElement>(`[data-thread="${where.id}"]`)
      row?.scrollIntoView({ block: 'center' })
      row?.focus({ preventScroll: true })
    })
  }, [jump, view, snapshot])
  useEffect(() => {
    if (lit === null) return
    const off = setTimeout(() => setLit(null), 1600)
    return () => clearTimeout(off)
  }, [lit])

  const act = async <T,>(body: unknown): Promise<T | null> => {
    try {
      const answer = await write<T>('/api/act', body)
      if (current.current) await load(current.current)
      return answer
    } catch (error) {
      toast((error as Error).message, { type: 'error' })
      return null
    }
  }

  const moveTask = async (id: number, to: Column) => {
    setMoving({ id, to })
    const answer = await act<{ readied?: number[] }>({ do: 'task', id, to })
    setMoving((now) => (now?.id === id ? null : now))
    if (answer?.readied?.length) toast(`#${id} is done`, { description: `That readied ${answer.readied.map((next) => `#${next}`).join(', ')} for whoever takes ready work.` })
    else if (answer) toast(`#${id} moved to ${COLUMN_NAMES[to]}`)
  }

  // One send, first or again: the same request under the same key each time, so the board writes it once.
  const deliver = async (entry: Pending) => {
    try {
      await write('/api/act', sendRequest(entry))
      if (current.current) await load(current.current)
      dispatch({ type: 'sent', key: entry.key })
    } catch (error) {
      dispatch({ type: 'refused', key: entry.key, error: (error as Error).message })
    }
  }

  /** `answer`: it answers the open thread's task and unblocks it, in one write. */
  const send = async (text: string, attachments: Attachment[], answer = false) => {
    const entry: Pending = { key: sendKey(), thread: open?.message.id ?? null, channel: channel ?? 'lobby', text, body: toBoard(text, members), attachments, ...(answer && open ? { answer: true } : {}) }
    stuck.current = true
    dispatch({ type: 'sending', pending: entry })
    await deliver(entry)
  }

  const retry = async (entry: Pending) => {
    dispatch({ type: 'retry', key: entry.key })
    await deliver(entry)
  }

  // A channel made, or one already there by that name: either way, open it.
  const createChannel = async (path: string): Promise<boolean> => {
    const answer = await act<{ path: string; created: boolean }>({ do: 'channel-create', path })
    if (!answer) return false
    if (!answer.created) toast(`#${answer.path} is already here`)
    go({ channel: answer.path, thread: null, board })
    return true
  }

  const share = async () => {
    try {
      const { url } = await read<{ url: string | null }>('/api/share')
      if (!url) return void toast('To open parade from another device, start it with PARADE_LAN=1 pnpm dev')
      await navigator.clipboard.writeText(url)
      toast('Link copied', { description: 'Anyone on your network with it can write here.' })
    } catch {
      toast('The link couldn\'t be copied.', { type: 'error' })
    }
  }

  const show = (message: number, file: Attachment) => {
    setPinned({ kind: 'picture', message, file })
    setTab('preview')
  }

  const shell = 'app grid h-dvh gap-2.5 p-2.5 pb-[max(10px,env(safe-area-inset-bottom))] max-md:grid-cols-[minmax(0,1fr)] max-md:grid-rows-[auto_minmax(0,1fr)] max-md:gap-2 max-md:p-2 max-md:pt-[max(8px,env(safe-area-inset-top))]'

  if (!snapshot) {
    return (
      <main className={cn(shell, 'grid-cols-1')} data-tab="chat">
        <Empty>
          {state.blocked ? (
            <EmptyHeader>
              <EmptyTitle className="text-base font-semibold">{state.blocked.reason === 'key' ? 'This parade needs its key' : 'parade can\'t read the board'}</EmptyTitle>
              <EmptyDescription>{state.blocked.message}{UNFIXABLE.has(state.blocked.reason) ? '' : ' Trying again…'}</EmptyDescription>
            </EmptyHeader>
          ) : (
            <EmptyHeader>
              <Spinner className="text-muted-foreground" />
              <EmptyDescription>opening the board…</EmptyDescription>
            </EmptyHeader>
          )}
        </Empty>
        <Toaster />
      </main>
    )
  }

  // What is listed, in the order it is drawn, and where its days begin: an open thread, or a channel's threads oldest first.
  const rows = [...snapshot.threads].sort((a, b) => a.message.id - b.message.id)
  const days = dayStarts(open ? [open.message, ...open.replies] : rows.map((thread) => thread.message))
  const title = open ? open.message.text.split('\n')[0]!.replace(/@\[[^\]]+\]\s*/g, '').slice(0, 80) || `thread ${open.message.id}` : channel ?? 'lobby'
  const last = open ? [open.message, ...open.replies].filter((message) => !message.deleted).at(-1) : undefined
  const paneTab = tab === 'canvas' ? 'canvas' : 'preview'
  const firstAgent = snapshot.members.find((member) => member.kind === 'agent')
  // The open thread's task, when it asks you something, and who asked.
  const asked = open ? (snapshot.questions.find((question) => question.id === open.message.id) ?? null) : null
  const asks = (id: number): boolean => snapshot.questions.some((question) => question.id === id)
  const where = channel ?? 'lobby'
  // Only the thread, or what covers it: no pane beside.
  const wide = board || !!listing || filing

  return (
    <main className={cn(shell, 'relative', wide ? 'grid-cols-[var(--rail)_minmax(0,1fr)]' : 'grid-cols-[var(--rail)_minmax(0,var(--thread,1fr))_minmax(0,1.15fr)]')} style={splitStyle(split)} data-tab={wide ? 'chat' : tab}>
      <nav className="flex min-h-0 flex-col gap-2 rounded-[22px] border bg-card p-2 max-md:flex-row max-md:flex-wrap max-md:items-center max-md:gap-1.5 max-md:rounded-[18px] max-md:px-2.5 max-md:py-1.5" aria-label="Channels and who is here">
        <span className="flex h-9 flex-none items-center gap-2 px-1.5 max-md:px-0" title="parade"><Mark size={24} /><span className="text-sm font-semibold max-md:hidden">parade</span></span>
        <div className="max-md:order-2"><ViewLinks current={listing} counts={{ activity: forMe.value?.unread ?? 0 }} asking={forMe.value?.questions.length ?? 0} onGo={(list) => go({ channel, thread: null, board: false, list })} /></div>
        <div className="flex min-h-0 w-full flex-1 flex-col gap-1 overflow-y-auto [scrollbar-width:none] max-md:order-3 max-md:w-full max-md:flex-none max-md:flex-row max-md:items-center max-md:overflow-x-auto max-md:overflow-y-hidden">
          <div className="flex h-7 flex-none items-center justify-between pr-0.5 pl-2 max-md:hidden">
            <span className="text-xs font-medium text-muted-foreground">Channels</span>
            <NewChannel onCreate={createChannel} className="size-6 rounded-md" />
          </div>
          <Channels paths={railChannels} current={listing ? null : channel} unread={unread.channel} onOpen={(path) => go({ channel: path, thread: null, board, files: filing })} />
          <NewChannel onCreate={createChannel} className="md:hidden" />
        </div>
        {!wide && (
          <Tabs value={tab} onValueChange={(next) => next && setTab(next as Tab)} className="order-4 w-full md:hidden">
            <TabsList variant="pill" className="w-full" aria-label="Pane">
              {(['chat', 'preview', 'canvas'] as const).map((name) => (
                <TabsTrigger key={name} value={name}>{name[0]!.toUpperCase() + name.slice(1)}</TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        )}
        <div className="flex flex-none flex-wrap items-center gap-2 border-t px-1 pt-2 max-md:order-2 max-md:flex-nowrap max-md:border-t-0 max-md:p-0">
          <UnreadBell {...unread.bell} />
          {snapshot.members.filter((member) => member.kind !== 'person').map((member) => (
            <Face key={member.id} person={member} busy={busy(member.id)} title={`${member.name}${busy(member.id) ? ' is working' : ''}`} />
          ))}
          <Face person={snapshot.me} title={`You: ${snapshot.me.name}`} />
        </div>
      </nav>

      {listing && (
        <section className={cn(panel, 'stream')} aria-label={LIST_NAMES[listing]}>
          <ListBar title={LIST_NAMES[listing]} live={state.live} notice={notice} />
          {listing === 'threads' && <Threads cursor={snapshot.cursor} members={members} onOpen={(to, thread) => go({ channel: to, thread, board: false, list: 'threads' })} />}
          {listing === 'activity' && <Activity forMe={forMe} members={members} onOpen={(to, thread) => go({ channel: to, thread, board: false, list: 'activity' })} />}
          {listing === 'agents' && (
            <Agents
              cursor={snapshot.cursor}
              members={members}
              here={channel}
              channels={snapshot.channels.map((entry) => entry.path)}
              onChannel={(to) => go({ channel: to, thread: null, board: false })}
              onThread={(to, thread) => go({ channel: to, thread, board: false, list: 'agents' })}
              onMention={(to, name) => { prefillMention(me, to, name); go({ channel: to, thread: null, board: false }) }}
            />
          )}
        </section>
      )}
      <section className={cn(panel, 'stream', listing && 'hidden')} aria-label={filing ? 'Files' : board ? 'Board' : 'Thread'}>
        <div className="flex min-h-[52px] flex-none items-center gap-2 border-b px-3 py-2">
          {open && <Button variant="ghost" size="icon" className={iconButton} aria-label={view?.list ? `Back to ${LIST_NAMES[view.list]}` : view?.board ? `Back to the board of #${where}` : view?.files ? `Back to the files in #${where}` : `Back to #${where}`} onClick={() => go({ channel, thread: null, board: view?.board ?? false, list: view?.list ?? null, files: view?.files ?? false })}><ChevronLeft /></Button>}
          <div className="min-w-0 flex-1">
            <span className="inline-flex max-w-full items-center rounded-full border bg-raise px-3.5 py-1.5 text-sm font-medium whitespace-nowrap">
              {!open && <span className="mr-1 font-normal text-muted-foreground">#</span>}
              <span className="truncate">{title}</span>
            </span>
          </div>
          {!open && (
            <Tabs value={view && showsBoard(view) ? 'board' : filing ? 'files' : 'threads'} onValueChange={(next) => go({ channel, thread: null, board: next === 'board', files: next === 'files' })}>
              <TabsList variant="pill" aria-label="How to see the channel">
                <TabsTrigger value="threads">Threads</TabsTrigger>
                <TabsTrigger value="board">Board</TabsTrigger>
                <TabsTrigger value="files">Files</TabsTrigger>
              </TabsList>
            </Tabs>
          )}
          {open && <FollowToggle thread={open.message.id} cursor={snapshot.cursor} />}
          {open?.task && <TaskActions task={open.task} me={me} onMove={(to) => void moveTask(open.message.id, to)} onCancel={() => void act({ do: 'task-cancel', id: open.message.id })} />}
          <Live live={state.live} notice={notice} className={cn(!board && !filing && 'md:hidden')} />
        </div>
        {asked && open?.task && <QuestionBanner task={open.task} by={asked.by} members={members} />}
        {filing ? (
          <Files channel={where} cursor={snapshot.cursor} members={members} onOpen={(thread, message) => goTo({ channel, thread, board: false, files: true }, message === thread ? null : message)} />
        ) : snapshot.tasks ? (
          <Board
            channel={where}
            tasks={snapshot.tasks.list}
            more={snapshot.tasks.more}
            me={me}
            members={members}
            moving={moving}
            questions={snapshot.questions.map((question) => question.id)}
            onMove={(move) => void moveTask(move.id, move.to)}
            onOpen={(id) => go({ channel, thread: id, board: true })}
            onCreate={async (text, backlog) => (await act({ do: 'task-create', channel: where, text: toBoard(text, members), backlog })) !== null}
          />
        ) : (
          <>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 py-3 max-md:px-1 max-md:py-2" ref={scroller} onScroll={(event) => { const el = event.currentTarget; stuck.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80 }}>
              {open ? (
                <>
                  {days.has(0) && <DayDivider at={open.message.at} />}
                  <MessageView root message={open.message} task={open.task} asks={!!asked} members={members} me={me} show={show} react={(emoji, remove) => void act({ do: 'react', id: open.message.id, emoji, remove })} change={act} unread={unread.markUnread} />
                  {open.replies.map((reply, index) => (
                    <Fragment key={reply.id}>
                      {days.has(index + 1) && <DayDivider at={reply.at} />}
                      <UnreadDivider show={reply.id === unread.divider}>
                        <MessageView message={reply} members={members} me={me} show={show} react={(emoji, remove) => void act({ do: 'react', id: reply.id, emoji, remove })} change={act} unread={unread.markUnread} />
                      </UnreadDivider>
                    </Fragment>
                  ))}
                </>
              ) : snapshot.threads.length === 0 ? (
                <Empty>
                  <EmptyHeader>
                    <EmptyTitle className="text-base font-semibold">Nothing here yet</EmptyTitle>
                    <EmptyDescription>Say something below.{firstAgent ? ` Type @ to bring ${firstAgent.name} in.` : ''}</EmptyDescription>
                  </EmptyHeader>
                </Empty>
              ) : (
                <>
                  {snapshot.older && snapshot.pages < MAX_PAGES && <LoadOlder loading={(view?.pages ?? 1) > snapshot.pages} onLoad={loadOlder} />}
                  {rows.map((thread, index) => (
                    <Fragment key={thread.message.id}>
                      {days.has(index) && <DayDivider at={thread.message.at} jump={dayJump} />}
                      <UnreadCount unread={unread.thread(thread.message.id)}>
                        <MessageView message={thread.message} members={members} me={me} show={show} unread={unread.markUnread} row={{ replies: thread.replies, last: thread.last, task: thread.task, asks: asks(thread.message.id), open: () => go({ channel, thread: thread.message.id, board: false }), lit: lit === thread.message.id }} />
                      </UnreadCount>
                    </Fragment>
                  ))}
                </>
              )}
              {open && working.map((entry) => <WorkingCard key={entry.profile} working={entry} members={members} />)}
              {pending.map((entry) =>
                entry.error ? (
                  <Unsent key={entry.key} entry={entry} onRetry={() => void retry(entry)} onDiscard={() => dispatch({ type: 'dismiss', key: entry.key })} />
                ) : (
                  <div key={entry.key} className="msg grid grid-cols-[var(--avatar)_minmax(0,1fr)] gap-3 p-2.5 opacity-50">
                    <Face person={snapshot.me} />
                    <div className="body prose-message">{entry.text}</div>
                  </div>
                ),
              )}
            </div>
            <Composer key={open ? `t${open.message.id}` : `c${channel}${listing ? '-list' : ''}`} draft={draftKey(me, channel, open?.message.id ?? null)} placeholder={asked ? `Answer ${whoIsId(asked.by, members).name}…` : open ? 'Reply…' : `Message #${where}`} members={members} onSend={(text, attachments) => void send(text, attachments)} answer={asked ? { onAnswer: (text) => void send(text, [], true) } : undefined} />
          </>
        )}
      </section>

      {!wide && <Resizer onChange={setSplit} />}
      {!wide && (
        <section className={cn(panel, 'pane')} aria-label="Preview and canvas">
          <Tabs value={paneTab} onValueChange={(next) => next && setTab(next as Tab)} className="min-h-0 flex-1 gap-0">
            <PaneBar tab={paneTab} live={state.live} notice={notice} shown={showing} onReload={() => setReload((count) => count + 1)}>
              <Button variant="outline" size="xs" className="rounded-full text-muted-foreground" onClick={() => void share()}><Share2 data-icon="inline-start" /> Share</Button>
            </PaneBar>
            <TabsContent value="preview" className="flex min-h-0 flex-col">
              <Preview
                shown={showing}
                reload={reload}
                canSet={!!last}
                hint={snapshot.work && firstAgent ? `http://localhost:${snapshot.work.port}/${firstAgent.profile}/` : null}
                onSet={(url) => { setPinned(null); if (last) void act({ do: 'preview', id: last.id, url }) }}
              />
            </TabsContent>
            <TabsContent value="canvas" className="flex min-h-0 flex-col">
              <Canvas items={items} name={open ? `t${open.message.id}` : `c${channel}`} />
            </TabsContent>
          </Tabs>
        </section>
      )}
      <Palette
        open={keys.palette}
        onOpenChange={keys.setPalette}
        channels={railChannels}
        members={members}
        me={me}
        channel={channel}
        onList={(list) => (list === 'date' ? setChoosing(new Date().toISOString()) : go(list === 'files' ? { channel, thread: null, board: false, files: true } : { channel, thread: null, board: false, list }))}
        onGo={(to) => goTo({ channel: to.channel, thread: to.thread, board: false }, to.reply)}
      />
      <KeySheet open={keys.sheet} onOpenChange={keys.setSheet} />
      {channel && <JumpToDate channel={channel} from={choosing} onOpenChange={(open) => { if (!open) setChoosing(null) }} onJump={jumpTo} />}
      {/* What is on screen stays as it was read; this says it may be behind, until a read lands again. */}
      {state.blocked && (
        <div role="alert" className="pointer-events-none absolute inset-x-0 top-3 z-20 flex justify-center px-4">
          <span className="max-w-full truncate rounded-full border border-warn/40 bg-card px-3 py-1 text-sm text-warn shadow-lg">
            parade can&apos;t read the board: {state.blocked.message}{UNFIXABLE.has(state.blocked.reason) ? '' : ' Trying again…'}
          </span>
        </div>
      )}
      <Toaster />
    </main>
  )
}
