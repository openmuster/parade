'use client'
import { NativeSelect, NativeSelectOption } from '@keystoneui/react/native-select'

import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react'
import { AppWindow, Plus, Search, Settings, Share2, X } from 'lucide-react'
import type { Attachment, Message } from '@openmuster/muster'
import { read, Refused, write } from '@/lib/client'
import { COLUMN_NAMES, type Column } from '@/lib/columns'
import { draftKey } from '@/lib/drafts'
import { sameUnder, tabTitle, withoutThread, withThread, type View } from '@/lib/drawer'
import { LIST_NAMES, listOf } from '@/lib/follow'
import { shown as whatToShow, type Page, type Shown } from '@/lib/preview'
import type { Snapshot } from '@/lib/snapshot'
import { landing, presetDay, sayLanding, type Preset } from '@/lib/jump'
import { answering, asReply, initial, keyOf, MAX_PAGES, pagesOf, reduce, sendKey, sendRequest, THREAD_PAGE, viewKey, type Pending } from '@/lib/store'
import { toBoard } from '@/lib/text'
import { channelTree, railOrder } from '@/lib/channel-tree'
import { cn } from '@/lib/utils'
import { MAKER_NAMES } from '@/lib/maker'
import { Button } from '@/components/parade/button'
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@keystoneui/react/empty'
import { Spinner } from '@keystoneui/react/spinner'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@keystoneui/react/tabs'
import { toast, Toaster } from '@/lib/toast'
import { Sidebar, SidebarContent, SidebarFooter, SidebarGroup, SidebarGroupLabel, SidebarHeader, SidebarProvider } from '@/components/kit/sidebar'
import { Face } from '@/components/bits'
import { PendingList, ThreadDrawer, ThreadDrawerOpening } from '@/components/Drawer'
import { Board, type Moved } from '@/components/Board'
import { DayDivider, dayStarts, zone, type DayJump } from '@/components/DayDivider'
import { JumpToDate } from '@/components/JumpToDate'
import { Mark } from '@/components/Mark'
import { Composer } from '@/components/Composer'
import { MessageView } from '@/components/Message'
import { NewChannel } from '@/components/NewChannel'
import { NewWork } from '@/components/NewWork'
import { StartSheet, type Started } from '@/components/StartSheet'
import { runHere, type WorkCard } from '@/lib/work-type'
import { LEAD } from '@/lib/lead-profile'
import { LoadOlder } from '@/components/LoadOlder'
import { Canvas, itemsOf, Live, PaneBar, Preview } from '@/components/Pane'
import { Resizer } from '@/components/Resizer'
import { Activity, useForMe } from '@/components/Activity'
import { Agents, prefillMention } from '@/components/Agents'
import { ListBar, Threads } from '@/components/Threads'
import { Files } from '@/components/Files'
import { ViewLinks } from '@/components/ViewLinks'
import { AgentsAtHand } from '@/components/AgentsAtHand'
import { usePickedAgents } from '@/hooks/use-picked-agents'
import { useAgents } from '@/hooks/use-agents'
import { pickedLabel, withAgents } from '@/lib/agent-filter'
import { UnreadBell, UnreadCount } from '@/components/Unread'
import { Repository } from './Repository'
import { Channels } from '@/components/Channels'
import { NoWorkThread, WorkView } from '@/components/WorkView'
import type { WorkActions } from '@/components/cards/WorkTaskCard'
import { KEY_TRADED, useJobs } from '@/hooks/use-jobs'
import { KeySheet } from '@/components/Keys'
import { Palette } from '@/components/Palette'
import { useNarrow } from '@/hooks/use-narrow'
import { splitStyle, useSplit } from '@/hooks/use-split'
import { useFeedNotice } from '@/hooks/use-feed-notice'
import { useUnread } from '@/hooks/use-unread'
import { useKeys } from '@/hooks/use-keys'

type Tab = 'chat' | 'preview'

const fromUrl = (): View => {
  const query = new URLSearchParams(location.search)
  const thread = Number(query.get('t'))
  const work = query.get('v') === 'work' ? query.get('w') : null
  return { channel: query.get('c'), thread: Number.isInteger(thread) && thread > 0 ? thread : null, board: query.get('v') === 'board', pages: pagesOf(query.get('p') ?? 1), list: listOf(query.get('v')), files: query.get('v') === 'files', work: work || null }
}
const toUrl = (view: View): string => {
  const query = new URLSearchParams()
  if (view.channel) query.set('c', view.channel)
  if (view.thread) query.set('t', String(view.thread))
  if (view.work) {
    query.set('v', 'work')
    query.set('w', view.work)
  } else if (view.board) query.set('v', 'board')
  else if (view.files) query.set('v', 'files')
  else if (view.list) query.set('v', view.list)
  if ((view.pages ?? 1) > 1) query.set('p', String(view.pages))
  const text = query.toString()
  return text ? `?${text}` : location.pathname
}
/** The board stays under a thread opened from it, in the drawer: it is read with the thread. */
const showsBoard = (view: View): boolean => view.board
/** Whether a view is a channel's list of threads, where a jump to a date lands. */
const listsThreads = (view: View): boolean => view.thread === null && !view.board && !view.list && !view.files && !view.work
/** Whether two views are of the same place, however far back they read: going further back is not going elsewhere. */
const samePlace = (a: View | null, b: View): boolean => !!a && a.channel === b.channel && a.thread === b.thread && a.board === b.board && (a.list ?? null) === (b.list ?? null) && !!a.files === !!b.files && (a.work ?? null) === (b.work ?? null)

// Share the pending trade across React mounts. A shortcut can also arrive later as a hash-only navigation.
let keyed: Promise<void> | null = null
function tradeKey(): Promise<void> {
  const key = new URLSearchParams(location.hash.slice(1)).get('k')
  if (!key) return keyed ?? Promise.resolve()
  history.replaceState(history.state, '', location.pathname + location.search)
  keyed = (keyed ?? Promise.resolve()).then(async () => {
    try {
      await write('/api/key', { key })
      localStorage.setItem(KEY_TRADED, String(Date.now()))
    } catch { /* The board read below reports any refusal, even if storage is unavailable. */ }
  })
  return keyed
}

/** Why a read is refused that trying again won't change: the key, the address, or where the request came from. */
const UNFIXABLE = new Set(['key', 'host', 'origin'])

const panel = 'panel flex min-h-0 min-w-0 flex-col overflow-hidden rounded-xl border bg-panel'


export function App() {
  const [state, dispatch] = useReducer(reduce, initial)
  const [view, setView] = useState<View | null>(null)
  const [layout,setLayout]=useState(false)
  const [tab, setTab] = useState<Tab>('chat')
  // Open preview beside a thread on wide screens and above it on a phone.
  const [side, setSide] = useState<'thread' | 'pane'>('thread')
  const narrow = useNarrow()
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

  const [slow, setSlow] = useState(false)
  useEffect(() => {
    if (state.snapshot) return
    const timer = setTimeout(() => setSlow(true), 8000)
    return () => clearTimeout(timer)
  }, [!!state.snapshot])
  const load = useCallback(async (which: View) => {
    const board = showsBoard(which)
    const key = viewKey(which.channel, which.thread, board, which.pages)
    const query = new URLSearchParams()
    if (which.channel) query.set('c', which.channel)
    if (which.thread) query.set('t', String(which.thread))
    if (board) query.set('v', 'board')
    if ((which.pages ?? 1) > 1) query.set('p', String(which.pages))
    try {
      dispatch({ type: 'snapshot', view: key, snapshot: await read<Snapshot>(`/api/snapshot?${query}`, AbortSignal.timeout(30000)) })
    } catch (error) {
      if (current.current !== which) return
      dispatch({ type: 'blocked', reason: error instanceof Refused ? error.reason : 'unreachable', message: (error as Error).message })
    }
  }, [])

  // Once, in the browser: trade the key in the link for a cookie and take it out of the address, then read the view from the address.
  useEffect(() => {
    let over = false
    void (async () => {
      await tradeKey()
      if (over) return
      if (new URLSearchParams(location.search).has('setup')) {
        location.replace('/settings')
        return
      }
      setPage({ protocol: location.protocol, hostname: location.hostname, port: location.port })
      setView(fromUrl())
    })()
    const shortcut = async () => {
      if (!new URLSearchParams(location.hash.slice(1)).has('k')) return
      await tradeKey()
      if (!over && current.current) void load(current.current)
    }
    addEventListener('hashchange', shortcut)
    const back = () => setView(fromUrl())
    addEventListener('popstate', back)
    return () => {
      over = true
      removeEventListener('popstate', back)
      removeEventListener('hashchange', shortcut)
    }
  }, [load])

  useEffect(() => {
    if (state.blocked?.reason !== 'key') return
    const signedIn = (event: StorageEvent) => {
      if (event.key === KEY_TRADED && current.current) void load(current.current)
    }
    addEventListener('storage', signedIn)
    return () => removeEventListener('storage', signedIn)
  }, [state.blocked?.reason, load])

  useEffect(() => {
    if (!view) return
    const was = current.current
    const moved = !samePlace(was, view)
    current.current = view
    if (moved) {
      setPinned(null)
      setLayout(false)
      setSide("thread")
      setTab("chat")
      if (!sameUnder(was, view)) {
        // Another channel, or another way of seeing it: start at its latest. Opening a thread over it, or
        // closing one, leaves it where it was.
        stuck.current = true
        setMoving(null)
        // A jump lands only in its channel's list: going anywhere else leaves it.
        setJump((now) => (now && listsThreads(view) && view.channel === now.channel ? now : null))
      }

      // A thread closed (×, Escape, Back): the focus goes back to its row in the channel, when it was lost with the drawer.
      const closed = was?.thread ?? null
      if (closed !== null && view.thread === null)
        requestAnimationFrame(() => {
          const now = document.activeElement
          if (now && now !== document.body && now.isConnected) return
          const back = opener.current?.isConnected ? opener.current : document.querySelector<HTMLElement>(`[data-thread="${closed}"]`)
          opener.current = null
          back?.focus({ preventScroll: true })
        })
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
    if (!view || !state.snapshot) return
    const initialCursor = state.snapshot.cursor
    let firstHello = true
    let feed: EventSource | undefined
    let wait = 1000
    let reopen: ReturnType<typeof setTimeout> | undefined
    const again = () => current.current && void load(current.current)
    const connect = () => {
      if (document.hidden) return
      const opened = (feed = new EventSource('/api/feed'))
      opened.addEventListener('hello', (event) => {
        wait = 1000
        dispatch({ type: 'live', live: true })
        if (!firstHello || event.lastEventId !== String(initialCursor)) again()
        firstHello = false
      })
      opened.addEventListener('news', again)
      opened.onerror = () => {
        dispatch({ type: 'live', live: false })
        if (opened !== feed || opened.readyState !== EventSource.CLOSED) return
        reopen = setTimeout(connect, wait)
        wait = Math.min(wait * 2, 15_000)
      }
    }
    const visibility = () => {
      clearTimeout(reopen)
      feed?.close()
      feed = undefined
      connect()
    }
    document.addEventListener('visibilitychange', visibility)
    connect()
    return () => {
      document.removeEventListener('visibilitychange', visibility)
      clearTimeout(reopen)
      feed?.close()
    }
    // Opens the feed again only when whether there is a view, or `load`, changes; not on every new view.
  }, [view === null, !!state.snapshot, load])

  const snapshot = state.snapshot
  // The thread in the drawer: closed at once with the address, not when the next read lands.
  const open = view?.thread ? (snapshot?.open ?? null) : null
  const channel = snapshot?.channel ?? view?.channel ?? null
  const members = snapshot?.members ?? []
  const agents = useMemo(() => members.filter((member) => member.kind !== 'person'), [members])
  const pick = usePickedAgents(agents)
  const me = snapshot?.me.id ?? ''
  // What is drawn follows the snapshot on screen, not the address: until the next view's read lands, the
  // last one stays as it was, rather than drawing a board's read as a thread list or the other way round.
  const board = snapshot?.tasks != null
  // New work, while parade's host runs work (the snapshot then carries the channel's defaults): from the Board, N and the palette.
  const [newWork, setNewWork] = useState(false)
  const runsWork = !!snapshot?.channel && !!snapshot.newWork
  // A question's Run it here: the Start sheet for its task, or New work with its text while the channel has no repo.
  const [runCard, setRunCard] = useState<WorkCard | null>(null)
  const [handed, setHanded] = useState<{ text: string; outside?: { body: string }; repo?: string; base?: string } | null>(null)
  // Never carry a pending work request into a different channel or view.
  useEffect(() => {
    setNewWork(false)
    setHanded(null)
  }, [channel, board, view?.list, view?.files, view?.work])
  const runTask = runsWork
    ? (text: string) => {
        const next = runHere(text, snapshot.channel!, snapshot.newWork!)
        if ('sheet' in next) return setRunCard(next.sheet)
        setHanded({ text: next.compose, outside: { body: next.body } })
        setNewWork(true)
      }
    : null
  /** Work started, from New work or lead's proposal: said, and its channel's Board shown. */
  const started = (work: Started) => {
    toast('Work started', { description: `${work.tasks.length === 1 ? 'Its task is' : `Its ${work.tasks.length} tasks are`} in #${work.channel}.` })
    go({ channel: work.channel, thread: null, board: false, work: work.id })
  }

  const go = (next: View) => {
    history.pushState(null, '', toUrl(next))
    setView(next)
  }
  // A work's view (spec section 7): its work thread beside its tasks. The work list is read only by a page with the key.
  const working = view?.work ?? null
  const [workThread, setWorkThread] = useState(false)
  useEffect(() => setWorkThread(false), [working, narrow])
  const jobs = useJobs(snapshot?.cursor ?? null, working)
  const previousHost = useRef<boolean | undefined>(undefined)
  useEffect(() => {
    if (!jobs.list) return
    if (previousHost.current !== undefined && previousHost.current !== jobs.list.hostDown && current.current) void load(current.current)
    previousHost.current = jobs.list.hostDown
  }, [jobs.list, load])
  const works = jobs.list?.jobs ?? []
  const previousAlerts=useRef<Set<string>|null>(null)
  useEffect(()=>{
    if(!jobs.list) return
    const next=new Set<string>()
    for(const job of jobs.list.jobs){
      for(const alert of [...(job.alerts??[]),...(job.pendingDiffs??[]).map(id=>'Review #'+id)]){
        const key=job.id+alert
        next.add(key)
        if(previousAlerts.current && !previousAlerts.current.has(key)) toast(alert,{description:job.title})
      }
    }
    previousAlerts.current=next
  },[jobs.list])
  const work = working && jobs.detail?.job?.id === working ? jobs.detail.job : null
  // The rail knows a work by its id alone: its channel and thread come with its detail, and the address takes them then.
  const openWork = (id: string) => {
    const run=works.find(j=>j.id===id)
    go({ channel: run?.channel ?? view?.channel ?? null, thread: run?.thread??null, board: false, work: id })
  }
  useEffect(() => {
    if (!view?.work || !work || (view.channel === work.channel && view.thread === work.thread)) return
    const next = { ...view, channel: work.channel, thread: work.thread }
    history.replaceState(null, '', toUrl(next))
    setView(next)
  }, [view, work])
  /** Goes to a thread, at one of its replies when given one (`#m<id>`). */
  const goTo = (next: View, reply: number | null) => {
    history.pushState(null, '', toUrl(next) + (reply ? `#m${reply}` : ''))
    setView(next)
    // A reply in the thread already open is drawn already: it won't scroll itself there on mount.
    if (reply) requestAnimationFrame(() => document.getElementById(`m${reply}`)?.scrollIntoView({ block: 'center' }))
  }
  // What had the focus when a thread was opened (its row, a card, a file), to give it back when it closes.
  // From the palette, the focus is in it: what had it before the palette opened is what gets it back.
  const opener = useRef<HTMLElement | null>(null)
  const lastFocus = useRef<HTMLElement | null>(null)
  useEffect(() => {
    const note = (event: FocusEvent) => {
      const el = event.target
      if (el instanceof HTMLElement && !el.closest('[role=dialog], aside.drawer')) lastFocus.current = el
    }
    addEventListener('focusin', note)
    return () => removeEventListener('focusin', note)
  }, [])
  const opening = () => {
    const now = document.activeElement
    const el = now instanceof HTMLElement && now.closest('[role=dialog]') ? lastFocus.current : now
    opener.current = el instanceof HTMLElement && el !== document.body && !el.closest('aside.drawer') ? el : null
  }
  /** Opens a thread in the drawer, over its channel: lib/drawer.ts. */
  const openThread = (to: string, thread: number) => {
    opening()
    go(withThread(view, channel, to, thread))
  }
  /** Closes the drawer, back to what was under it. A work's thread closes the work's view, to its channel. */
  const closeThread = () => narrow && working && workThread ? setWorkThread(false) : view && go(view.work ? { channel, thread: null, board: false } : withoutThread(view, channel))
  // A list covers the channel: what is under it isn't being looked at, so it isn't marked read. A thread opens over its channel instead.
  const listing = view && view.thread === null ? (view.list ?? null) : null
  // The channel's files cover its list the same way; a thread opened from them opens beside them.
  const filing = !!view?.files && !listing
  const looked = useMemo(() => ((listing || filing) && snapshot ? { ...snapshot, threads: [] } : snapshot), [listing, filing, snapshot])
  const unread = useUnread(looked, { open: (to, thread) => openThread(to, thread), title: tabTitle({ channel, list: listing, files: filing, board }) })
  // The channels in the rail's order, grouped by their first part: the order the keys step through and the palette lists.
  const railChannels = useMemo(() => railOrder(channelTree(snapshot?.channels.map((entry) => entry.path) ?? [])), [snapshot?.channels])
  const keys = useKeys({
    channels: railChannels,
    // The address's channel, not the snapshot's: that one lags until the next read lands, so a second ⌥↓ would step from the old place.
    channel: view?.channel ?? channel,
    thread: open !== null,
    openChannel: (path) => go({ channel: path, thread: null, board, files: filing }),
    closeThread,
    closePane: () => { setTab('chat'); setSide('thread') },
    news: unread.news,
    markRead: () => !listing && !filing && channel && unread.markChannel(channel, snapshot?.threads.map((thread) => thread.message.id) ?? []),
    newWork: snapshot ? () => setNewWork(true) : null,
  })
  // Read again when a mark is taken, and when a list opens: a follow is written from the thread, past the read marks the page holds.
  const forMe = useForMe(snapshot?.cursor ?? null, `${unread.reads?.rev ?? 0}:${listing ?? ''}`)
  // Who is on the board, read once for the page: for the Agents list, and for the question card of an agent parade
  // doesn't start, whose presence says whether it hears the answer. A roster agent's card needs none of it: it asks the thread.
  const askedBy = open ? (snapshot?.questions.find((question) => question.id === open.message.id)?.by ?? null) : null
  const askerConnected = askedBy !== null && members.some((member) => member.id === askedBy && member.kind === 'connected')
  const agentList = useAgents(snapshot?.cursor ?? 0, listing === 'agents' || askerConnected)

  // What is on screen to look at: the open thread, or each thread's first and latest message.
  const messages = useMemo<Message[]>(() => {
    if (!snapshot) return []
    if (open) return [open.message, ...open.replies]
    return snapshot.threads.flatMap((thread) => (thread.last && thread.last.id !== thread.message.id ? [thread.message, thread.last] : [thread.message]))
  }, [snapshot, open])
  // Where the page is, and where the agents' folders are served and under which capability (lib/work.ts).
  const workPort = snapshot?.work?.port
  const workCap = snapshot?.work?.cap
  const here = useMemo<Page | null>(() => (page ? { ...page, work: workPort !== undefined && workCap !== undefined ? { port: workPort, cap: workCap } : null } : null), [page, workPort, workCap])
  const showing: Shown = pinned ?? (here ? whatToShow(messages, here) : { kind: 'none' })
  const busy = (id: string): boolean => messages.some((message) => message.reactions.eyes?.includes(id))
  // Sends under the channel's list, and under the open thread, apart.
  const pending = state.pending.filter((entry) => entry.thread === null && entry.channel === channel)
  const replying = open ? state.pending.filter((entry) => entry.thread === open.message.id) : []

  // New threads keep the reader at the bottom only if that is where they were: nothing moves what someone is reading.
  // The drawer keeps its own place (components/Drawer.tsx).
  const count = (snapshot?.threads.length ?? 0) + pending.length
  useLayoutEffect(() => {
    const el = scroller.current
    if (el && stuck.current) el.scrollTop = el.scrollHeight
  }, [count, channel, snapshot?.tasks != null, filing, listing])
  // The open thread's row is marked in the list, and brought into sight when it was opened from elsewhere.
  const openId = open?.message.id ?? null
  useEffect(() => {
    if (openId !== null) document.querySelector(`[data-thread="${openId}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [openId, channel])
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
      dispatch({ type: 'refused', key: entry.key, error: (error as Error).message, ...(error instanceof Refused ? { reason: error.reason } : {}) })
    }
  }

  /**
   * To the channel (`thread` null) or a thread. `asked`: it answers the thread's task, the question that block
   * asked (its place in the log), and unblocks it, in one write.
   */
  const send = async (thread: number | null, text: string, attachments: Attachment[], asked?: number) => {
    const entry: Pending = { key: sendKey(), thread, channel: channel ?? 'lobby', text, body: toBoard(text, members), attachments, ...(asked !== undefined && thread ? { answer: true, asked } : {}) }
    if (thread === null) stuck.current = true
    dispatch({ type: 'sending', pending: entry })
    await deliver(entry)
  }

  const retry = async (entry: Pending) => {
    dispatch({ type: 'retry', key: entry.key })
    await deliver(entry)
  }
  /** An answer refused as no longer asked, sent as a plain reply instead. */
  const sendAsReply = async (entry: Pending) => {
    dispatch({ type: 'dismiss', key: entry.key })
    const reply = asReply(entry, sendKey())
    dispatch({ type: 'sending', pending: reply })
    await deliver(reply)
  }
  // Words of a refused answer, let go: back in the thread's composer, not lost.
  const [restore, setRestore] = useState<{ thread: number; text: string; n: number } | null>(null)
  const discard = (entry: Pending) => {
    dispatch({ type: 'dismiss', key: entry.key })
    if (entry.answer && entry.reason === 'not_asking' && entry.thread) setRestore((now) => ({ thread: entry.thread!, text: entry.text, n: (now?.n ?? 0) + 1 }))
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
      await navigator.clipboard.writeText(location.href)
      toast('Parade link copied. Sign-in required.')
    }catch{toast('Could not copy the link.',{type:'error'})}
  }

  const show = (message: number, file: Attachment) => {
    setPinned({ kind: 'picture', message, file })
    // Beside the thread: in the pane, which stands in for an open thread until "Back to the thread".
    setTab('preview')
    setSide('pane')
  }

  const shell = 'app grid h-dvh gap-2.5 p-2.5 pr-[max(10px,env(safe-area-inset-right))] pb-[max(10px,env(safe-area-inset-bottom))] pl-[max(10px,env(safe-area-inset-left))] max-md:grid-cols-[minmax(0,1fr)] max-md:grid-rows-[auto_minmax(0,1fr)] max-md:gap-2 max-md:p-2 max-md:pt-[max(8px,env(safe-area-inset-top))] max-md:pr-[max(8px,env(safe-area-inset-right))] max-md:pb-[max(8px,env(safe-area-inset-bottom))] max-md:pl-[max(8px,env(safe-area-inset-left))]'

  if (!snapshot) {
    return (
      <main className={cn(shell, 'grid-cols-1')} data-tab="chat">
        <title>{unread.title}</title>
        <Empty>
          {state.blocked ? (
            <EmptyHeader>
              <EmptyTitle>{state.blocked.reason === 'key' ? 'This parade needs its key' : 'parade can’t read the board'}</EmptyTitle>
              <EmptyDescription>{state.blocked.message}{UNFIXABLE.has(state.blocked.reason) ? '' : ' Trying again…'}</EmptyDescription>
              {state.blocked.reason === 'key' && <Button variant="outline" onClick={() => location.reload()}>Check sign-in again</Button>}
            </EmptyHeader>
          ) : (
            <EmptyHeader>
              <Spinner className="text-muted-foreground" />
              <EmptyDescription>{slow ? 'The board is taking longer than usual.' : 'Opening the board…'}</EmptyDescription>
              {slow && <Button variant="outline" onClick={() => location.reload()}>Retry opening this link</Button>}
            </EmptyHeader>
          )}
        </Empty>
        <Toaster />
      </main>
    )
  }

  // What is listed, in the order it is drawn, and where its days begin: a channel's threads, oldest first.
  // Narrowed to the agents picked in the rail, if any.
  const rows = [...snapshot.threads].filter((thread) => withAgents(thread, pick.asFilter)).sort((a, b) => a.message.id - b.message.id)
  const days = dayStarts(rows.map((thread) => thread.message))
  const last = open ? [open.message, ...open.replies].filter((message) => !message.deleted).at(-1) : undefined
  const items=here&&filing?itemsOf(messages,here):[]
  const where = channel ?? 'lobby'
  const firstAgent = snapshot.members.find((member) => member.kind === 'agent')
  const runs=works.filter(w=>w.channel===(work?.channel??where))
  const primary=runs.find(w=>w.attention)??runs.find(w=>w.active)??runs[0]
  const channelTabs = (
    <Tabs
      className="min-w-0 overflow-x-auto"
      value={working ? 'changes' : view && showsBoard(view) ? 'board' : filing ? 'files' : 'threads'}
      onValueChange={(next) => {
        if (next === 'changes') {
          if (!working && primary) openWork(primary.id)
          return
        }
        go({ channel: work?.channel ?? channel, thread: null, board: next === 'board', files: next === 'files' })
      }}
    >
      <TabsList variant="line" aria-label="How to see the channel">
        <TabsTrigger value="threads" className="pointer-coarse:h-(--tap)">Threads</TabsTrigger>
        <TabsTrigger value="board" className="pointer-coarse:h-(--tap)">Board</TabsTrigger>
        <TabsTrigger value="files" className="pointer-coarse:h-(--tap)">Files</TabsTrigger>
        {(working || primary) && <TabsTrigger value="changes" className="pointer-coarse:h-(--tap)">Changes</TabsTrigger>}
      </TabsList>
    </Tabs>
  )
  // The open thread's task, when it asks you something, and who asked.
  const asked = open ? (snapshot.questions.find((question) => question.id === open.message.id) ?? null) : null
  const asks = (id: number): boolean => snapshot.questions.some((question) => question.id === id)
  // The channel fills the space until a thread or preview is requested.
  // A thread asked for whose read hasn't landed: its drawer is drawn at once, empty, so the channel takes its width
  // at the click. A thread the board doesn't have lands as no thread, and the drawer goes.
  const reading = open === null && !!view?.thread && side === 'thread' && state.view !== keyOf(snapshot)
  // A work's view draws its thread and its tasks itself, and nothing of the channel's.
  const drawer = !working && (open !== null || reading) && side === 'thread'
  // Only the channel, or what covers it: nothing beside, unless a thread is open over it.
  const wide = !working && side==='thread' && !open && !reading
  const inlineWork = !board && !listing && !working && !filing && !handed?.outside && !(narrow && (drawer || tab !== 'chat'))
  const pane = !working && side==='pane'
  // The drawer is never narrower than either side's minimum (lib/split.ts): on a small window it takes from the channel.
  const columns = working ? 'grid-cols-[var(--rail)_minmax(0,var(--thread,1fr))_minmax(360px,1.1fr)]' : wide ? 'grid-cols-[var(--rail)_minmax(0,1fr)]' : drawer ? 'grid-cols-[var(--rail)_minmax(0,var(--thread,1.5fr))_minmax(320px,1fr)]' : 'grid-cols-[var(--rail)_minmax(0,var(--thread,1fr))_minmax(0,1.15fr)]'
  const showTab = (next: Tab) => {
    setTab(next)
    setSide(next === 'chat' ? 'thread' : 'pane')
  }

  /** The open thread, in the drawer beside its channel, or on the left of a work's view. */
  const threadDrawer = (open: NonNullable<typeof snapshot.open>) => (
    <ThreadDrawer
      key={open.message.id}
      open={open}
      channel={where}
      cursor={snapshot.cursor}
      members={members}
      me={snapshot.me}
      asked={asked}
      agents={agentList}
      canAnswer={!!asked && !answering(state.pending, open.message.id)}
      restore={restore?.thread === open.message.id ? restore : null}
      pending={replying}
      divider={unread.divider}
      draft={draftKey(me, channel, open.message.id)}
      show={show}
      change={act}
      react={(id, emoji, remove) => void act({ do: 'react', id, emoji, remove })}
      markUnread={unread.markUnread}
      work={{
        started: work?.thread === open.message.id || works.some(job => job.thread === open.message.id),
        cantStart: runsWork ? null : "Starting needs parade's host running work, and this page opened with parade's key.",
        ask: (text) => act({ do: 'reply', to: open.message.id, text: `@[${me}+${LEAD}] ${text}` }),
        onStarted: started,
      }}
      onSend={(text, attachments) => void send(open.message.id, text, attachments)}
      onAnswer={(text) => asked && void send(open.message.id, text, [], asked.seq)}
      onRetry={(entry) => void retry(entry)}
      onReply={(entry) => void sendAsReply(entry)}
      onDiscard={discard}
      onMove={(to) => void moveTask(open.message.id, to)}
      onCancel={() => void act({ do: 'task-cancel', id: open.message.id })}
      handoff={runsWork && !open.task && !working && !works.some(j=>j.thread===open.message.id) ? (binding,mode)=>{
        const history = [open.message,...open.replies].filter(m=>!m.deleted && m.by.principal===me && !m.by.profile)
        const context=history.map(m=>m.text.replace(/@\[[^\]]+\]/g,'').trim()).join('\n').slice(-4000)
        setHanded({...binding,text:'/'+mode+' '+context+'\n\n'})
        setNewWork(true)
      }:undefined}
      runHere={runTask}
      onPreview={working ? undefined : () => showTab('preview')}
      onClose={closeThread}
    />
  )
  const workActions: Omit<WorkActions, 'off'> = {
    act: async (body) => {
      const done = await act<unknown>(body)
      if (done) toast(body.do === 'jobAdd' ? 'Task added' : body.do === 'jobRestart' ? `Restart requested for #${body.task}` : body.do === 'jobPause' ? 'Queue paused' : body.do === 'jobResume' ? 'Queue resumed' : body.do === 'jobStop' ? 'Work stopped' : body.do === 'takeOver' ? `#${body.task} is yours to answer` : `#${body.task} runs again`)
      await jobs.refresh()
      return done
    },
    answer: async (task, text, asked) => {
      const done = await act<unknown>({ do: 'answer', id: task, text, asked })
      if (done) toast(`#${task} is answered`)
      await jobs.refresh()
      return done
    },
    askLead: work?.thread && !work.tasks.some(t => t.id === work.thread) ? (task, text) => act({ do: 'reply', to: work.thread!, text: `@[${me}+${LEAD}] About #${task}: ${text}` }) : null,
    revise: runsWork ? (task, repo, base, tip, feedback) => {
      setHanded({ text: '/agent Revise the changes from task #' + task + ' (commit ' + tip + ') against the current target. Include the original changes.\n\n'+(feedback ?? ''), repo, base })
      setNewWork(true)
    } : undefined,
    openTask: (task) => {
      if (!work) return
      opening()
      go({ channel: work.channel, thread: task, board: true })
    },
  }

  return (
    <main className={cn(shell, 'relative', columns)} style={splitStyle(split)} data-tab={wide ? 'chat' : tab}>
      <title>{unread.title}</title>
      {/* The rail: Keystone's sidebar, in its column of the page. On a phone it lies along the top, one row that wraps. */}
      <SidebarProvider className="contents">
        <nav className="flex min-h-0 min-w-0" aria-label="Channels and who is here">
          <Sidebar collapsible="none" className="w-full rounded-xl border max-md:flex-row max-md:flex-wrap max-md:items-center max-md:gap-1.5 max-md:px-2.5 max-md:py-1.5">
            <SidebarHeader className="max-md:w-full max-md:min-w-0 max-md:flex-row max-md:items-center max-md:gap-1.5 max-md:p-0">
              <div className="flex items-center justify-between max-md:contents">
                <span className="flex h-8 flex-none items-center gap-2 px-1.5 max-md:px-0" title="parade"><Mark size={22} /><span className="text-sm font-semibold max-md:hidden">parade</span></span>
                {/* Search has keys (⌘K, /), and a finger has none: this is its way in. */}
                <Button variant="ghost" size="icon" tone="quiet" aria-label="Search or jump to" title="Search or jump to" onClick={() => keys.setPalette(true)}><Search /></Button>
              </div>
              <Button variant="outline" aria-label="New work" className={cn(!listing && !working && 'min-[56rem]:hidden')} onClick={() => setNewWork(true)}><Plus aria-hidden /><span>New<span className="max-md:hidden"> work</span></span></Button>
              {/* Who you can call on, first: the agents, each with whether it is at work, and a way to all of them. */}
              <AgentsAtHand agents={agents} picked={pick.picked} busy={busy} onToggle={pick.toggle} onClear={pick.clear} onOpenList={() => go({ channel, thread: null, board: false, list: 'agents' })} />
            </SidebarHeader>
            <SidebarContent className="max-md:contents">
              <SidebarGroup className="py-0 max-md:order-2 max-md:contents">
                <ViewLinks current={listing} counts={{ activity: (forMe.value?.unread ?? 0) + works.filter(w=>w.alerts?.length).length }} asking={forMe.value?.questions.length ?? 0} onGo={(list) => go({ channel, thread: null, board: false, list })} />
              </SidebarGroup>
              <SidebarGroup className="[scrollbar-width:none] max-md:order-3 max-md:flex max-md:w-full max-md:flex-row max-md:items-center max-md:gap-1 max-md:overflow-x-auto max-md:p-0">
                <SidebarGroupLabel className="max-md:hidden">Channels</SidebarGroupLabel>
                <NewChannel onCreate={createChannel} className="absolute top-2.5 right-2 max-md:hidden pointer-coarse:top-1 pointer-coarse:right-0.5" />
                <Channels paths={railChannels} works={works} onReview={openWork} current={listing ? null : channel} unread={unread.channel} onOpen={(path) => go({ channel: path, thread: null, board, files: filing })} />
                <NewChannel onCreate={createChannel} className="size-(--tap) shrink-0 md:hidden" />
              </SidebarGroup>
            </SidebarContent>
            <SidebarFooter className="flex-row flex-wrap items-center gap-2 border-t max-md:order-2 max-md:ml-auto max-md:flex-nowrap max-md:gap-1 max-md:border-t-0 max-md:p-0">
              <a href={view ? `/settings${new URL(toUrl(view), location.origin).search}` : '/settings'} aria-label="Settings" title="Settings" className="inline-flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-hover hover:text-foreground focus-visible:outline-2 pointer-coarse:size-(--tap)"><Settings size={16} /></a>
              <UnreadBell {...unread.bell} />
              <Face person={snapshot.me} title={`You: ${snapshot.me.name}`} />
            </SidebarFooter>
          </Sidebar>
        </nav>
      </SidebarProvider>

      {listing && (
        <section className={cn(panel, 'stream')} aria-label={LIST_NAMES[listing]}>
          <ListBar title={LIST_NAMES[listing]} live={state.live} notice={notice} />
          {listing === 'threads' && <Threads cursor={snapshot.cursor} members={members} onOpen={openThread} />}
          {listing === 'activity' && <Activity works={works} review={openWork} forMe={forMe} members={members} onOpen={openThread} onAnswer={async (selected, text) => {
            const result = await act<{ answered: number[]; skipped: number[] }>({ do: 'answerSelected', selected, text })
            if (!result) return false
            toast(`Answered ${result.answered.length} questions${result.skipped.length ? '. No longer waiting: ' + result.skipped.map(id => '#' + id).join(', ') : ''}`)
            return true
          }} />}
          {listing === 'agents' && (
            <Agents
              list={agentList}
              members={members}
              here={channel}
              channels={snapshot.channels.map((entry) => entry.path)}
              onChannel={(to) => go({ channel: to, thread: null, board: false })}
              onThread={(to, thread) => (to ? openThread(to, thread) : go({ channel: null, thread, board: false }))}
              onMention={(to, name) => { prefillMention(me, to, name); go({ channel: to, thread: null, board: false }) }}
              onMaker={async (actor, maker) => {
                const answer = await act({ do: 'maker', actor, maker })
                if (answer) toast(maker ? `Confirmed as ${MAKER_NAMES[maker]}` : 'Cleared. It shows what is seen or claimed again.')
              }}
            />
          )}
        </section>
      )}
      {/* On a phone the drawer lies over the channel: the channel stays as it was under it, out of reach until it closes. */}
      {working && (
        <>
          {(!narrow || workThread) && (open ? threadDrawer(open) : view?.thread || !work ? <ThreadDrawerOpening channel={where} onClose={closeThread} /> : <NoWorkThread channel={work?.channel ?? where} onChannel={() => go({ channel: work?.channel ?? where, thread: null, board: false })} />)}
          <Resizer key="work" label="Resize the work thread and its tasks" onChange={setSplit} />
          {(!narrow || !workThread) && <WorkView id={working} work={work} loaded={jobs.detail !== null || jobs.refused} hostDown={jobs.detail?.hostDown ?? jobs.list?.hostDown ?? false} actions={workActions} navigation={<>
            <div className="panel-toolbar @container flex min-h-(--header) flex-none items-center gap-1 border-b px-3">
              {channelTabs}
              <Button className="ml-auto" size="icon-sm" variant="ghost" aria-label="Close changes" onClick={() => go({ channel: work?.channel ?? where, thread: null, board: false })}><X /></Button>
            </div>
            {runs.length > 1 && <NativeSelect aria-label="Changes by run" className="mx-3 mt-2 w-auto min-w-0 shrink-0 [&_select]:truncate" value={working} onChange={e => openWork(e.target.value)}>
              {runs.map(r => <NativeSelectOption key={r.id} value={r.id}>{r.title} · #{r.thread}</NativeSelectOption>)}
            </NativeSelect>}
          </>} live={<>
            {narrow && work?.thread && <Button variant="outline" size="sm" onClick={() => setWorkThread(true)}>Thread</Button>}
            <Live live={state.live} notice={notice} />
          </>} />}
        </>
      )}
      <section className={cn(panel, 'stream', (listing || working || (pane&&open)) && 'hidden')} aria-label={filing ? 'Files' : board ? 'Board' : 'Threads'} inert={narrow && drawer}>
        <div className="panel-toolbar @container flex min-h-(--header) flex-none flex-wrap items-center gap-1 border-b px-3">
          <h2 className="flex min-w-0 max-w-[35%] items-center gap-1 text-sm font-semibold" title={where}>
            <span className="font-normal text-muted-foreground">#</span>
            <span className="truncate">{where}</span>
          </h2>
          <span aria-hidden className="mx-1 h-4 w-px shrink-0 bg-border @max-[420px]:hidden" />
          {!working && channelTabs}
          <span className="flex-1" />
          {items.length>0&&<Button size="sm" variant="ghost" onClick={()=>setLayout(!layout)}>{layout?'Back to files':'Arrange attachments'}</Button>}
          {!pane&&showing.kind!=='none'&&<Button variant="ghost" size="sm" aria-label="Open preview" onClick={()=>showTab('preview')}><AppWindow size={15}/>Preview</Button>}
          <Live live={state.live} notice={notice} className={cn(pane && 'md:hidden')} />
          <Button aria-label="New work" title="New work (N)" variant="outline" className="toolbar-action max-[56rem]:hidden" onClick={() => setNewWork(true)}>
            <Plus aria-hidden /><span>New work</span>
          </Button>
        </div>
        {filing ? (
          layout&&items.length?<Canvas name={open?'t'+open.message.id:'c'+channel} items={items}/>:<Repository key={where} channel={where}><Files channel={where} cursor={snapshot.cursor} members={members} onOpen={(thread, message) => { opening(); goTo(withThread(view, channel, where, thread), message === thread ? null : message) }} /></Repository>
        ) : snapshot.tasks ? (
          <Board
            channel={where}
            tasks={snapshot.tasks.list}
            more={snapshot.tasks.more}
            me={me}
            members={members}
            moving={moving}
            questions={snapshot.questions.map((question) => question.id)}
            onCancel={id => void act({ do: 'task-cancel', id })}
            onMove={(move) => void moveTask(move.id, move.to)}
            onOpen={(id) => openThread(where, id)}
            onCreate={async (text, backlog) => (await act({ do: 'task-create', channel: where, text: toBoard(text, members), backlog })) !== null}
          />
        ) : (
          <>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 py-3 max-md:px-1 max-md:py-2" ref={scroller} onScroll={(event) => { const el = event.currentTarget; stuck.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80 }}>
              {snapshot.threads.length === 0 ? (
                <Empty>
                  <EmptyHeader>
                    <EmptyTitle>Nothing here yet</EmptyTitle>
                    <Button size="sm" onClick={() => setNewWork(true)}>Create a task or swarm</Button>
                    <EmptyDescription>Say something below.{firstAgent ? ` Type @ to bring ${firstAgent.name} in.` : ''}</EmptyDescription>
                  </EmptyHeader>
                </Empty>
              ) : rows.length === 0 ? (
                <Empty>
                  <EmptyHeader>
                    <EmptyTitle>No threads with {pickedLabel(pick.picked, agents.length)}</EmptyTitle>
                    <EmptyDescription>Clear the agent filter to see all threads in #{where}.</EmptyDescription>
                  </EmptyHeader>
                  <Button variant="outline" size="sm" onClick={pick.clear}>Show every thread</Button>
                </Empty>
              ) : (
                <>
                  {snapshot.older && snapshot.pages < MAX_PAGES && <LoadOlder loading={(view?.pages ?? 1) > snapshot.pages} onLoad={loadOlder} />}
                  {rows.map((thread, index) => (
                    <Fragment key={thread.message.id}>
                      {days.has(index) && <DayDivider at={thread.message.at} jump={dayJump} />}
                      <UnreadCount unread={unread.thread(thread.message.id)}>
                        <MessageView message={thread.message} members={members} me={me} show={show} unread={unread.markUnread} row={{ replies: thread.replies, last: thread.last, task: thread.task, asks: asks(thread.message.id), open: () => openThread(where, thread.message.id), lit: lit === thread.message.id, current: openId === thread.message.id }} />
                      </UnreadCount>
                    </Fragment>
                  ))}
                </>
              )}
              <PendingList pending={pending} me={snapshot.me} onRetry={(entry) => void retry(entry)} onReply={(entry) => void sendAsReply(entry)} onDiscard={discard} />
            </div>
            <Composer hidden={inlineWork && newWork} onWork={() => setNewWork(true)} key={`c${channel}${listing ? '-list' : ''}`} draft={draftKey(me, channel, null)} placeholder={`Message #${where}`} members={members} onSend={(text, attachments) => {
              if (!attachments.length && /^\/(swarm|plan|task|agent|goal)(?:\s|$)/i.test(text)) {
                setHanded({ text })
                setNewWork(true)
              } else void send(null, text, attachments)
            }} />
          </>
        )}
        <NewWork key={where}
          inline={inlineWork}
          open={newWork}
          channel={where}
          defaults={snapshot.newWork}
          onTask={async text => {
            const added = await act({ do: 'task-create', channel: where, text: toBoard(text, members), backlog: false })
            if (added === null) return false
            go({ channel: where, thread: null, board: true })
            return true
          }}
          initial={handed}
          onLetGo={() => setHanded(null)}
          onClose={() => {
            setNewWork(false)
            setHanded(null)
            keys.closed(false)
          }}
          onStarted={(work) => {
            setNewWork(false)
            setHanded(null)
            started(work)
          }}
          onProposed={(work) => {
            setNewWork(false)
            setHanded(null)
            toast('Sent to lead', { description: `Lead answers in #${work.channel} with a proposal for you to start.` })
            go({ channel: work.channel, thread: work.thread, board: false })
          }}
        />
      </section>

      {/* One element after the handle, which measures its neighbours: the drawer, or the pane. */}
      {pane&&open&&!narrow&&threadDrawer(open)}
      {!working && !wide && <Resizer key={drawer ? 'thread' : 'pane'} label={drawer ? 'Resize the channel and the thread' : 'Resize the channel and the preview'} onChange={setSplit} />}
      {drawer && !open && <ThreadDrawerOpening channel={where} onClose={closeThread} />}
      {drawer && open && threadDrawer(open)}
      {pane && (
        <section className={cn(panel, 'pane')} aria-label="Preview">
          <Tabs value="preview" className="min-h-0 flex-1 gap-0">
            <PaneBar live={state.live} notice={notice} shown={showing} onReload={() => setReload((count) => count + 1)}>
              {showing.kind!=='none'&&!pinned&&<Button variant="ghost" aria-label="Copy Parade link" title="Copy Parade link (sign-in required)" size="icon-sm" onClick={() => void share()}><Share2 /></Button>}
              <Button variant="ghost" aria-label={open?"Back to the thread":"Close preview"} title="Close preview" size="icon-sm" onClick={() => {setPinned(null);showTab('chat')}}><X /></Button>
            </PaneBar>
            <TabsContent value="preview" className="flex min-h-0 flex-col">
              <Preview
                shown={showing}
                reload={reload}
                canSet={!!last}
                cap={workCap}
                onSet={(url) => { setPinned(null); if (last) void act({ do: 'preview', id: last.id, url }) }}
              />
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
        newWork={true}
        onList={(list) => (list === 'new-work' ? setNewWork(true) : list === 'date' ? setChoosing(new Date().toISOString()) : go(list === 'files' ? { channel, thread: null, board: false, files: true } : { channel, thread: null, board: false, list }))}
        onGo={(to) => {
          if (!to.thread) return go({ channel: to.channel, thread: null, board: false })
          opening()
          goTo(withThread(view, channel, to.channel, to.thread), to.reply)
        }}
      />
      <KeySheet open={keys.sheet} onOpenChange={keys.setSheet} />
      <StartSheet
        card={runCard}
        onStarted={(work) => {
          setRunCard(null)
          started(work)
        }}
        onClose={() => setRunCard(null)}
      />
      {channel && <JumpToDate channel={channel} from={choosing} onOpenChange={(open) => { if (!open) setChoosing(null) }} onJump={jumpTo} />}
      {/* What is on screen stays as it was read; this says it may be behind, until a read lands again. */}
      {state.blocked && (
        <div role="alert" className="pointer-events-none absolute inset-x-0 top-3 z-20 flex justify-center px-4">
          <span className="max-w-full rounded-2xl border border-warn/40 bg-card px-3 py-1 text-center text-sm text-pretty text-warn">
            parade can’t read the board: {state.blocked.message}{UNFIXABLE.has(state.blocked.reason) ? '' : ' Trying again…'}
          </span>
        </div>
      )}
      <Toaster />
    </main>
  )
}
