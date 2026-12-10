'use client'

import { useId, useMemo, useState } from 'react'
import { ArrowRight, Hand, Link2, Plus, RotateCcw } from 'lucide-react'
import type { TaskListing } from '@openmuster/muster'
import type { TransferLists } from '@ui-sdk/core'
import { canMove, type Column, COLUMN_NAMES, columnOf, COLUMNS, isColumn } from '@/lib/columns'
import type { Member } from '@/lib/roster'
import { briefOf, titleOf } from '@/lib/brief'
import { plain, settled } from '@/lib/text'
import { cn } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Textarea } from '@/components/ui/textarea'
import { ago, whoIsId } from './bits'
import { TaskBoardCard, TaskBoardColumn, TaskBoardRoot } from './board/parts'
import { withWhom } from './Message'
import { NeedsAnswer } from './Question'

/** Why a held task is held, in words: muster's kinds are words joined by underscores. */
const holdWords = (kind: string): string => kind.replaceAll('_', ' ')

const CAN_ADD: Partial<Record<Column, 'ready' | 'backlog'>> = { backlog: 'backlog', ready: 'ready' }

export type Moved = { id: number; to: Column }

/**
 * A channel's tasks as columns, one per state, drawn even with none: an empty column says so, and Backlog and
 * Ready each have their own add. A card moves only where the board lets the person move it;
 * while one moves, the columns it can't go to fade. Card order is the board's, the latest active first.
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
  onMove: (move: Moved) => void
  onOpen: (id: number) => void
  onCreate: (text: string, backlog: boolean) => Promise<boolean>
}) {
  const { tasks, me, members, moving } = props
  const [adding, setAdding] = useState<'ready' | 'backlog' | null>(null)
  const byKey = useMemo(() => new Map(tasks.map((task) => [String(task.id), task])), [tasks])
  const lists = useMemo<TransferLists>(() => {
    const out = Object.fromEntries(COLUMNS.map((column) => [column, [] as string[]])) as Record<Column, string[]>
    for (const task of [...tasks].reverse()) {
      const column = moving?.id === task.id ? moving.to : columnOf(task)
      if (column) out[column].push(String(task.id))
    }
    return out
  }, [tasks, moving])
  const called = tasks.filter((task) => task.state === 'canceled').length
  const shown = tasks.length - called
  const accepts = (key: string, list: string): boolean => {
    const task = byKey.get(key)
    return !!task && isColumn(list) && (columnOf(task) === list || canMove(task, list, me))
  }
  const locked = (key: string): boolean => {
    const task = byKey.get(key)
    return !task || moving?.id === task.id || !COLUMNS.some((to) => canMove(task, to, me))
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-[52px] flex-none items-center gap-2 border-b px-3 py-2">
        <span className="text-sm text-muted-foreground">
          {shown} {shown === 1 ? 'task' : 'tasks'}
          {called > 0 && `, ${called} called off`}
          {props.more && ' · the latest 200'}
        </span>
        <span className="flex-1" />
        <Button size="sm" className="rounded-full" onClick={() => setAdding('ready')}><Plus data-icon="inline-start" /> New task</Button>
      </div>
      <TaskBoardRoot
        lists={lists}
        order={[...COLUMNS]}
        accepts={accepts}
        disabled={locked}
        label={(key) => { const task = byKey.get(key); return task ? `#${task.id} ${titleOf(plain(settled(task.text, task.mentions), (id) => whoIsId(id, members).name))}` : undefined }}
        listLabel={(list) => (isColumn(list) ? COLUMN_NAMES[list] : list)}
        onListsChange={(_, details) => {
          const task = byKey.get(details.key)
          // Order in a column is the board's, not anyone's to set: a move within one goes back.
          if (!task || details.from === details.to || !isColumn(details.to)) return details.cancel()
          props.onMove({ id: task.id, to: details.to })
        }}
        onOpen={(key) => props.onOpen(Number(key))}
        role="group"
        aria-label={`Tasks in #${props.channel}`}
        className="flex min-h-0 flex-1 gap-2.5 overflow-x-auto p-2.5"
      >
        {(state: { lists: TransferLists; moving: string | null }) =>
          COLUMNS.map((column) => (
            <ColumnView key={column} column={column} keys={state.lists[column] ?? []} byKey={byKey} members={members} questions={props.questions} moving={state.moving} accepts={accepts} onAdd={CAN_ADD[column] ? () => setAdding(CAN_ADD[column]!) : undefined} />
          ))
        }
      </TaskBoardRoot>
      <NewTask open={adding !== null} backlog={adding === 'backlog'} channel={props.channel} onClose={() => setAdding(null)} onCreate={props.onCreate} />
    </div>
  )
}

function ColumnView(props: { column: Column; keys: string[]; byKey: Map<string, TaskListing>; members: Member[]; questions: number[]; moving: string | null; accepts: (key: string, list: string) => boolean; onAdd?: () => void }) {
  const id = useId()
  const { column, moving } = props
  const takes = moving !== null && props.accepts(moving, column)
  return (
    <section aria-labelledby={id} className={cn('flex min-w-0 flex-[1_0_212px] flex-col rounded-xl border bg-panel transition-opacity duration-150 max-md:flex-[0_0_272px]', moving !== null && !takes && 'opacity-40', takes && 'border-line-strong')} data-column={column}>
      <header className="flex h-10 flex-none items-center gap-2 pr-1.5 pl-3">
        <h3 id={id} className="text-sm font-medium">{COLUMN_NAMES[column]}</h3>
        <span className="font-mono text-xs text-muted-foreground">{props.keys.length}</span>
        <span className="flex-1" />
        {props.onAdd && <Button variant="ghost" size="icon-xs" className="rounded-full text-muted-foreground" aria-label={`New task in ${COLUMN_NAMES[column]}`} onClick={props.onAdd}><Plus /></Button>}
      </header>
      <TaskBoardColumn
        value={column}
        aria-labelledby={id}
        className="flex min-h-24 flex-1 flex-col gap-2 overflow-y-auto px-2 pb-2 empty:after:m-auto empty:after:py-6 empty:after:text-xs empty:after:text-faint empty:after:content-['Nothing_here']"
      >
        {props.keys.map((key) => {
          const task = props.byKey.get(key)
          return task ? <Card key={key} task={task} members={props.members} asks={props.questions.includes(task.id)} /> : null
        })}
      </TaskBoardColumn>
    </section>
  )
}

function Card({ task, members, asks }: { task: TaskListing; members: Member[]; asks: boolean }) {
  const brief = briefOf(plain(settled(task.text, task.mentions), (id) => whoIsId(id, members).name))
  const with_ = withWhom(task, members)
  const outcome = task.state === 'completed' ? task.result : task.state === 'failed' ? task.reason : task.state === 'blocked' ? task.hold?.reason : null
  return (
    <TaskBoardCard
      value={String(task.id)}
      className={cn('task-card group/card flex flex-none cursor-grab flex-col gap-1.5 rounded-lg border bg-raise p-2.5 text-left outline-none transition-[border-color,background-color] duration-100 hover:border-line-strong focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/40 data-locked:cursor-pointer', asks && 'border-warn/50 hover:border-warn/80')}
      data-question={asks ? '' : undefined}
    >
      <div className="flex items-center gap-1.5 font-mono text-xs text-muted-foreground">
        <span>#{task.id}</span>
        {task.labels.ref && <span className="text-foreground">{task.labels.ref}</span>}
        <span className="flex-1" />
        <time dateTime={task.at} title={new Date(task.at).toLocaleString()}>{ago(task.at)}</time>
      </div>
      {brief.title && <p className="task-title line-clamp-2 text-sm font-medium break-words">{brief.title}</p>}
      {brief.body.length > 0 && <p className="task-body line-clamp-3 text-xs break-words whitespace-pre-line text-muted-foreground">{brief.body.filter((line) => line !== '').join('\n')}</p>}
      {(with_ || task.hold || task.needs.length > 0 || task.rounds > 0 || outcome) && (
        <div className="flex flex-wrap items-center gap-1">
          {with_ && <Badge variant="chip"><Hand /> <span>{with_}</span></Badge>}
          {asks ? <NeedsAnswer /> : task.hold && task.hold.kind !== 'backlog' && <Badge variant="chip" data-state="blocked"><span>{task.hold.kind === 'needs_input' ? 'on hold' : holdWords(task.hold.kind)}</span></Badge>}
          {task.state === 'waiting' && task.needs.length > 0 && <Badge variant="chip"><Link2 /> <span>waits on {task.needs.map((need) => `#${need}`).join(' ')}</span></Badge>}
          {task.rounds > 0 && <Badge variant="chip"><RotateCcw /> <span>round {task.rounds + 1}</span></Badge>}
          {outcome && <span className={cn('w-full truncate text-xs', asks ? 'text-foreground' : 'text-muted-foreground')} title={outcome}><ArrowRight className="mr-1 inline size-3" />{outcome}</span>}
        </div>
      )}
    </TaskBoardCard>
  )
}

function NewTask(props: { open: boolean; backlog: boolean; channel: string; onClose: () => void; onCreate: (text: string, backlog: boolean) => Promise<boolean> }) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const id = useId()
  const make = async (backlog: boolean) => {
    if (!text.trim() || busy) return
    setBusy(true)
    const made = await props.onCreate(text.trim(), backlog)
    setBusy(false)
    if (made) {
      setText('')
      props.onClose()
    }
  }
  return (
    <Dialog open={props.open} onOpenChange={(open) => { if (!open) props.onClose() }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>New task in #{props.channel}</DialogTitle>
          <DialogDescription>A thread with a state. Ready work is anyone's to claim; parked work waits in the backlog until you ready it.</DialogDescription>
        </DialogHeader>
        <form onSubmit={(event) => { event.preventDefault(); void make(props.backlog) }}>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor={id}>What needs doing</FieldLabel>
              <Textarea
                id={id}
                value={text}
                onChange={(event) => setText(event.target.value)}
                onKeyDown={(event) => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); void make(props.backlog) } }}
                placeholder="Fix the login redirect"
                className="min-h-24 text-field md:text-sm"
                autoFocus
              />
              <FieldDescription>Naming an agent with @ brings it in at once, as it does in a thread, even when the task is parked.</FieldDescription>
            </Field>
          </FieldGroup>
        </form>
        <DialogFooter>
          <Button variant={props.backlog ? 'default' : 'outline'} disabled={!text.trim() || busy} onClick={() => void make(true)}>Park in backlog</Button>
          <Button variant={props.backlog ? 'outline' : 'default'} disabled={!text.trim() || busy} onClick={() => void make(false)}>Add to Ready</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
