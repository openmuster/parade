'use client'

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { DndContext, DragOverlay, MouseSensor, pointerWithin, rectIntersection, useDraggable, useDroppable, useSensor, useSensors, type CollisionDetection, type DragEndEvent } from '@dnd-kit/core'
import { ArrowRight, Hand, Link2, Plus, RotateCcw } from 'lucide-react'
import type { TaskListing } from '@openmuster/muster'
import { Button } from '@/components/parade/button'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@keystoneui/react/field'
import { Modal, ModalContent, ModalDescription, ModalFooter, ModalHeader, ModalTitle } from '@keystoneui/react/modal'
import { Textarea } from '@keystoneui/react/textarea'
import { dropTo, movable, stepColumn } from '@/lib/board-move'
import { canMove, type Column, COLUMN_NAMES, columnOf, COLUMNS } from '@/lib/columns'
import type { Member } from '@/lib/roster'
import { briefOf, titleOf } from '@/lib/brief'
import { focusField } from '@/lib/dialog-focus'
import { plain, settled } from '@/lib/text'
import { cn } from '@/lib/utils'
import { useFlip } from '@/hooks/use-flip'
import { Chip } from '@/components/parade/chip'
import { Ago, whoIsId } from './bits'
import { withWhom } from './Message'
import { TaskActions } from './TaskActions'
import { NeedsAnswer } from './Question'

/** Why a held task is held, in words: muster's kinds are words joined by underscores. */
const holdWords = (kind: string): string => kind.replaceAll('_', ' ')

const CAN_ADD: Partial<Record<Column, 'ready' | 'backlog'>> = { backlog: 'backlog', ready: 'ready' }

/** Each column's mark, in Keystone's tones: parked work is quiet, work at hand is blue, stuck is amber, done green. */
const DOTS: Record<Column, string> = { backlog: 'bg-faint', ready: 'bg-info', doing: 'bg-primary', blocked: 'bg-warning', done: 'bg-success', failed: 'bg-destructive' }

/** The pointer's column when it is over one, else whichever the card overlaps most. */
const collision: CollisionDetection = (args) => {
  const hits = pointerWithin(args)
  return hits.length ? hits : rectIntersection(args)
}

export type Moved = { id: number; to: Column }

/** A card lifted with the keyboard (Space), and the column it is carried over (the arrows). */
type Picked = { id: number; at: Column }

/**
 * A channel's tasks as columns, one per state, drawn even with none: an empty column says so, and Backlog and
 * Ready each have their own add. A card moves only where the board lets the person move it (lib/board-move.ts):
 * by dragging it with a mouse, or with Space and the arrows. While one moves, the columns it can't go to fade.
 * A finger scrolls the board and opens a card; it never drags one, so a swipe writes nothing by accident. Card
 * order is the board's, the latest active first.
 */
export function Board(props: {
  channel: string
  tasks: TaskListing[]
  more: boolean
  me: string
  members: Member[]
  /** A move sent and not yet read back: shown where it is going. */
  moving: Moved | null
  /** The tasks asking you something: lib/questions.ts. */
  questions: number[]
  onCancel: (id: number) => void
  onMove: (move: Moved) => void
  onOpen: (id: number) => void
  onCreate: (text: string, backlog: boolean) => Promise<boolean>
  /** Set while parade's host runs work: the header's button opens New work instead of New task. */
  onNewWork?: () => void
}) {
  const { tasks, me, members, moving } = props
  const [adding, setAdding] = useState<'ready' | 'backlog' | null>(null)
  const [dragging, setDragging] = useState<number | null>(null)
  const [picked, setPicked] = useState<Picked | null>(null)
  const [focused, setFocused] = useState<number | null>(null)
  const board = useRef<HTMLDivElement>(null)
  const dropFrom = useRef<{ id: string; left: number; top: number } | null>(null)
  const byId = useMemo(() => new Map(tasks.map((task) => [task.id, task])), [tasks])

  const lists = useMemo(() => {
    const out = Object.fromEntries(COLUMNS.map((column) => [column, [] as TaskListing[]])) as Record<Column, TaskListing[]>
    for (const task of [...tasks].reverse()) {
      const column = picked?.id === task.id ? picked.at : moving?.id === task.id ? moving.to : columnOf(task)
      if (column) out[column].push(task)
    }
    return out
  }, [tasks, moving, picked])
  const order = COLUMNS.flatMap((column) => lists[column].map((task) => task.id))
  useFlip(board, COLUMNS.map((column) => `${column}:${lists[column].map((task) => task.id).join(',')}`).join('|'), dropFrom)

  // A card carried to another column is drawn there anew: the focus goes with it.
  useEffect(() => {
    if (picked) document.querySelector<HTMLElement>(`[data-card="${picked.id}"]`)?.focus({ preventScroll: false })
  }, [picked])

  const called = tasks.filter((task) => task.state === 'canceled').length
  const shown = tasks.length - called
  const lifted = dragging ?? picked?.id ?? null
  const liftedTask = lifted === null ? null : (byId.get(lifted) ?? null)
  const takes = (column: Column): boolean => !liftedTask || columnOf(liftedTask) === column || canMove(liftedTask, column, me)
  const locked = (task: TaskListing): boolean => moving?.id === task.id || !movable(task, me)
  const label = (task: TaskListing): string => `#${task.id} ${titleOf(plain(settled(task.text, task.mentions), (id) => whoIsId(id, members).name))}`

  const sensors = useSensors(useSensor(MouseSensor, { activationConstraint: { distance: 5 } }))
  const onDragEnd = (event: DragEndEvent) => {
    const id = Number(event.active.id)
    setDragging(null)
    const task = byId.get(id)
    const to = task ? dropTo(task, event.over ? String(event.over.id) : null, me) : null
    if (!task || !to) return
    const rect = event.active.rect.current.translated
    if (rect) dropFrom.current = { id: String(id), left: rect.left, top: rect.top }
    props.onMove({ id, to })
  }

  /** The keys on a card: Enter opens it; Space lifts and drops it; the arrows carry it, or move the focus. */
  const keys = (event: KeyboardEvent<HTMLElement>, task: TaskListing) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return
    // A held key repeats: Space would lift the card and drop it again, Enter open it over and over.
    if (event.repeat && (event.key === ' ' || event.key === 'Enter')) return event.preventDefault()
    const at = picked?.id === task.id ? picked.at : columnOf(task)
    if (!at) return
    if (event.key === 'Enter' && !picked) {
      event.preventDefault()
      return props.onOpen(task.id)
    }
    if (event.key === ' ') {
      event.preventDefault()
      if (picked?.id === task.id) {
        setPicked(null)
        const to = dropTo(task, picked.at, me)
        if (to) props.onMove({ id: task.id, to })
      } else if (!locked(task)) setPicked({ id: task.id, at })
      return
    }
    if (event.key === 'Escape' && picked) {
      event.preventDefault()
      event.stopPropagation()
      return setPicked(null)
    }
    const across = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0
    const along = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0
    if (!across && !along) return
    event.preventDefault()
    if (picked?.id === task.id) {
      if (across) setPicked({ id: task.id, at: stepColumn(task, at, across, me) })
      return
    }
    // Not lifted: the arrows move the focus, along a column or to the one beside it, at the same height.
    const column = lists[at]
    const index = column.findIndex((one) => one.id === task.id)
    let next: TaskListing | undefined
    if (along) next = column[index + along]
    else
      for (let step = COLUMNS.indexOf(at) + across; step >= 0 && step < COLUMNS.length && !next; step += across) {
        const beside = lists[COLUMNS[step]!]
        next = beside[Math.min(index, beside.length - 1)]
      }
    if (next) document.querySelector<HTMLElement>(`[data-card="${next.id}"]`)?.focus()
  }

  // One card is in the page's tab order: the last one focused, else the first.
  const tabStop = focused !== null && order.includes(focused) ? focused : (order[0] ?? null)

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-13 flex-none items-center gap-2 border-b px-3 py-2">
        <span className="text-sm text-muted-foreground">
          {shown} {shown === 1 ? 'task' : 'tasks'}
          {called > 0 && `, ${called} called off`}
          {props.more && ' · the latest 200'}
        </span>
        <span className="flex-1" />
        {props.onNewWork ? (
          <Button size="sm" onClick={props.onNewWork}><Plus data-icon="inline-start" /> New work</Button>
        ) : (
          <Button size="sm" onClick={() => setAdding('ready')}><Plus data-icon="inline-start" /> New task</Button>
        )}
      </div>
      <DndContext
        sensors={sensors}
        collisionDetection={collision}
        onDragStart={(event) => setDragging(Number(event.active.id))}
        onDragEnd={onDragEnd}
        onDragCancel={() => setDragging(null)}
        accessibility={{ screenReaderInstructions: { draggable: 'Press Space to lift a task, the arrow keys to carry it to another column, and Space again to drop it there. Enter opens it.' } }}
      >
        <div ref={board} role="group" aria-label={`Tasks in #${props.channel}`} className="flex min-h-0 flex-1 gap-2.5 overflow-x-auto p-2.5">
          {COLUMNS.map((column) => (
            <ColumnView key={column} column={column} count={lists[column].length} fades={lifted !== null && !takes(column)} lifting={lifted !== null} onAdd={CAN_ADD[column] ? () => setAdding(CAN_ADD[column]!) : undefined}>
              {lists[column].map((task) => (
                <div key={task.id} data-flip-id={task.id} className="relative flex-none">
                  <DraggableCard
                    task={task}
                    label={label(task)}
                    locked={locked(task)}
                    asks={props.questions.includes(task.id)}
                    lifted={picked?.id === task.id}
                    dragging={dragging === task.id}
                    tabbable={tabStop === task.id}
                    onFocus={() => setFocused(task.id)}
                    onKeyDown={(event) => keys(event, task)}
                    onOpen={() => props.onOpen(task.id)}
                  >
                    <CardBody task={task} members={members} asks={props.questions.includes(task.id)} />
                  </DraggableCard>
                  <div hidden={dragging === task.id || picked?.id === task.id} className="absolute end-1 top-1">
                    <TaskActions compact tabIndex={tabStop === task.id ? 0 : -1} task={task} me={props.me} onMove={to => props.onMove({ id: task.id, to })} onCancel={() => props.onCancel(task.id)} />
                  </div>
                </div>
              ))}
            </ColumnView>
          ))}
        </div>
        {typeof document !== 'undefined' &&
          createPortal(
            <DragOverlay dropAnimation={null} zIndex={200}>
              {dragging !== null && byId.get(dragging) && (
                <div className="task-card w-[244px] rotate-[-2deg] cursor-grabbing rounded-sm border border-line-strong bg-card p-2.5 ring-1 ring-line-strong" data-drag-preview="">
                  <CardBody task={byId.get(dragging)!} members={members} asks={props.questions.includes(dragging)} />
                </div>
              )}
            </DragOverlay>,
            document.body,
          )}
      </DndContext>
      <NewTask open={adding !== null} backlog={adding === 'backlog'} channel={props.channel} onClose={() => setAdding(null)} onCreate={props.onCreate} />
    </div>
  )
}

function ColumnView(props: { column: Column; count: number; fades: boolean; lifting: boolean; onAdd?: () => void; children: React.ReactNode }) {
  const id = useId()
  const { column } = props
  const { setNodeRef, isOver } = useDroppable({ id: column })
  return (
    <section
      ref={setNodeRef}
      aria-labelledby={id}
      className={cn(
        'flex min-w-0 flex-[1_0_212px] flex-col rounded-xl bg-panel ring-1 ring-border transition-[opacity,box-shadow,background-color] duration-(--duration-base) ease-(--ease-ks-out) max-md:flex-[0_0_272px]',
        props.fades && 'opacity-40',
        isOver && !props.fades && 'bg-accent/60 ring-line-strong',
      )}
      data-column={column}
    >
      <header className="flex h-10 flex-none items-center gap-2 pr-1.5 pl-3">
        <span className={cn('size-1.5 flex-none rounded-full', DOTS[column])} aria-hidden />
        <h3 id={id} className="truncate text-sm font-medium">{COLUMN_NAMES[column]}</h3>
        <span className="text-xs text-muted-foreground tabular-nums">{props.count}</span>
        <span className="flex-1" />
        {props.onAdd && <Button variant="ghost" size="icon-xs" tone="quiet" aria-label={`New task in ${COLUMN_NAMES[column]}`} onClick={props.onAdd}><Plus /></Button>}
      </header>
      {/* A card's corners (rounded-sm) are the column's less this 8px padding, so the curves at its foot share a centre. */}
      <div role="listbox" aria-labelledby={id} className="flex min-h-24 flex-1 flex-col gap-2 overflow-y-auto px-2 pb-2">
        {props.children}
        {props.count === 0 && (
          <div className="flex min-h-16 items-center justify-center rounded-sm border border-dashed text-xs text-muted-foreground" aria-hidden>
            {props.lifting && !props.fades ? 'Drop here' : 'Nothing here'}
          </div>
        )}
      </div>
    </section>
  )
}

function DraggableCard(props: { task: TaskListing; label: string; locked: boolean; asks: boolean; lifted: boolean; dragging: boolean; tabbable: boolean; onFocus: () => void; onKeyDown: (event: KeyboardEvent<HTMLElement>) => void; onOpen: () => void; children: React.ReactNode }) {
  const { setNodeRef, listeners } = useDraggable({ id: String(props.task.id), disabled: props.locked })
  return (
    <div
      ref={setNodeRef}
      {...listeners}
      role="option"
      aria-label={props.label}
      aria-selected={props.lifted}
      // A card that can't move still opens, so it isn't disabled: it says so, and drops the grab cursor.
      aria-description={props.locked ? 'stays in this column' : undefined}
      tabIndex={props.tabbable ? 0 : -1}
      data-card={props.task.id}
      data-dragging={props.dragging ? '' : undefined}
      data-locked={props.locked ? '' : undefined}
      data-question={props.asks ? '' : undefined}
      className={cn(
        'task-card group/card flex flex-none cursor-grab flex-col gap-1.5 rounded-sm border bg-card p-2.5 text-left outline-none select-none transition-[opacity,background-color] duration-(--duration-fast) ease-(--ease-ks-out) hover:border-line-strong active:bg-raise active:duration-0 active:delay-75 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring/50 data-locked:cursor-pointer',
        props.dragging && 'opacity-40',
        props.asks && 'border-warning/50 hover:border-warning/80',
        props.lifted && 'border-ring ring-2 ring-ring/40',
      )}
      onFocus={props.onFocus}
      onKeyDown={(event) => props.onKeyDown(event)}
      onClick={props.onOpen}
    >
      {props.children}
    </div>
  )
}

function CardBody({ task, members, asks }: { task: TaskListing; members: Member[]; asks: boolean }) {
  const brief = briefOf(plain(settled(task.text, task.mentions), (id) => whoIsId(id, members).name))
  const with_ = withWhom(task, members)
  const outcome = task.state === 'completed' ? task.result : task.state === 'failed' ? task.reason : task.state === 'blocked' ? task.hold?.reason : null
  return (
    <>
      <div className={cn('flex items-center gap-1.5 pe-9 text-xs text-muted-foreground', asks && 'text-warning-text')}>
        <span className="shrink-0 font-mono">#{task.id}</span>
        {task.labels.ref && <span className="min-w-0 truncate text-foreground" title={task.labels.ref}>{task.labels.ref}</span>}
        <span className="flex-1" />
        <Ago className="shrink-0" at={task.at} title={new Date(task.at).toLocaleString()} />
      </div>
      {brief.title && <p dir="auto" className="task-title line-clamp-2 text-start text-sm font-medium wrap-anywhere">{brief.title}</p>}
      {brief.body.length > 0 && <p dir="auto" className="task-body line-clamp-3 text-start text-xs wrap-anywhere whitespace-pre-line text-muted-foreground">{brief.body.filter((line) => line !== '').join('\n')}</p>}
      {(with_ || task.hold || task.needs.length > 0 || task.rounds > 0 || outcome || asks) && (
        <div className="flex flex-wrap items-center gap-1">
          {with_ && <Chip><Hand /> <span>{with_}</span></Chip>}
          {asks ? <NeedsAnswer /> : task.hold && task.hold.kind !== 'backlog' && <Chip data-state="blocked"><span>{task.hold.kind === 'needs_input' ? 'on hold' : holdWords(task.hold.kind)}</span></Chip>}
          {task.state === 'waiting' && task.needs.length > 0 && <Chip title={`waits on ${task.needs.map((need) => `#${need}`).join(' ')}`}><Link2 /> <span>waits on {task.needs.map((need) => `#${need}`).join(' ')}</span></Chip>}
          {task.rounds > 0 && <Chip><RotateCcw /> <span>round {task.rounds + 1}</span></Chip>}
          {outcome && <span className={cn('w-full truncate text-xs', asks ? 'text-foreground' : 'text-muted-foreground')} title={outcome}><ArrowRight className="mr-1 inline size-3" />{outcome}</span>}
        </div>
      )}
    </>
  )
}

function NewTask(props: { open: boolean; backlog: boolean; channel: string; onClose: () => void; onCreate: (text: string, backlog: boolean) => Promise<boolean> }) {
  const [text, setText] = useState('')
  // Which button's task is being made, so that one shows it.
  const [busy, setBusy] = useState<'backlog' | 'ready' | null>(null)
  const id = useId()
  const form = useId()
  const make = async (backlog: boolean) => {
    if (!text.trim() || busy) return
    setBusy(backlog ? 'backlog' : 'ready')
    const made = await props.onCreate(text.trim(), backlog)
    setBusy(null)
    if (made) {
      setText('')
      props.onClose()
    }
  }
  return (
    <Modal open={props.open} onOpenChange={(open) => { if (!open) props.onClose() }}>
      <ModalContent className="sm:max-w-md" initialFocus={focusField(id)}>
        <ModalHeader>
          <ModalTitle>New task in #{props.channel}</ModalTitle>
          <ModalDescription>A thread with a state. Ready work is anyone’s to claim; parked work waits in the backlog until you ready it.</ModalDescription>
        </ModalHeader>
        <form id={form} onSubmit={(event) => { event.preventDefault(); void make(props.backlog) }}>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor={id}>What needs doing</FieldLabel>
              <Textarea
                id={id}
                value={text}
                onChange={(event) => setText(event.target.value)}
                onKeyDown={(event) => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); void make(props.backlog) } }}
                placeholder="Fix the login redirect"
                className="min-h-24"
                aria-describedby={`${id}-hint`}
              />
              <FieldDescription id={`${id}-hint`}>Naming an agent with @ brings it in at once, as it does in a thread, even when the task is parked.</FieldDescription>
            </Field>
          </FieldGroup>
        </form>
        <ModalFooter>
          {/* The column it was opened from is the form's own submit; the other is a click. */}
          <Button variant={props.backlog ? 'default' : 'outline'} disabled={!text.trim() || (busy !== null && busy !== 'backlog')} isLoading={busy === 'backlog'} {...(props.backlog ? { type: 'submit', form } : { onClick: () => void make(true) })}>Park in backlog</Button>
          <Button variant={props.backlog ? 'outline' : 'default'} disabled={!text.trim() || (busy !== null && busy !== 'ready')} isLoading={busy === 'ready'} {...(props.backlog ? { onClick: () => void make(false) } : { type: 'submit', form })}>Add to Ready</Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  )
}
