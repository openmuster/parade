'use client'

import { Button } from '@/components/parade/button'
import { Checkbox } from '@keystoneui/react/checkbox'
import { Textarea } from '@keystoneui/react/textarea'
import { Modal, ModalContent, ModalDescription, ModalFooter, ModalHeader, ModalTitle } from '@keystoneui/react/modal'
import {useState,useEffect} from 'react'
import {Stats} from './ReviewSummary'
import {read} from '@/lib/client'
import type {Listed} from '@/lib/job-diff'
import type {WorkBrief} from '@/lib/work-state'
import {StateDot,STATE_NAMES} from './cards/WorkTaskCard'
import { AtSign, MessageCircleQuestionMark, MessageSquareReply } from 'lucide-react'
import type { ActivityItem } from '@/lib/follow'
import type { Question } from '@/lib/questions'
import type { Member } from '@/lib/roster'
import { titleOf } from '@/lib/brief'
import { plain } from '@/lib/text'
import { cn } from '@/lib/utils'
import { Badge } from '@keystoneui/react/badge'
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@keystoneui/react/empty'
import { Ago, Face, whoIsId } from './bits'
import { ListState } from './Threads'
import { AgentTag } from '@/components/parade/chip'
import { useBoardRead } from '@/hooks/use-board-read'

export type ForMe = { cursor: number; items: ActivityItem[]; unread: number; questions: Question[] }

/**
 * What is for you on the whole board, for the list and the rail's count: read again each time the page reads
 * the board, and when `again` changes (the read marks' revision, so opening a thread clears its item).
 */
export const useForMe = (cursor: number | null, again: unknown) => useBoardRead<ForMe>(cursor === null ? null : '/api/for-me', cursor ?? 0, again)

const many = (count: number): string => (count > 99 ? '99+' : String(count))

/**
 * What agents are waiting on you to answer, anywhere on the board, first; then mentions of you, and the answers in
 * threads you follow, the newest first. Opening one opens its thread, where what you write answers the question.
 */
export function Activity({ forMe, members, onOpen, onAnswer, works,review }: { onAnswer: AnswerSelected; works:WorkBrief[];review:(id:string)=>void; forMe: ReturnType<typeof useForMe>; members: Member[]; onOpen: (channel: string, thread: number) => void }) {
  const { value, problem } = forMe
  const eligible = (value?.questions ?? []).filter(q => !q.approval)
  const [choices, setChoices] = useState<Question[] | null>(null)
  const [all,setAll]=useState(false)
  const pending=works.filter(w=>w.attention||w.alerts?.length)
  const shown=all||!pending.length?works:pending
  const nameOf = (id: string) => whoIsId(id, members).name
  return (
    <>
      {choices && <SharedAnswer choices={choices} nameOf={nameOf} onAnswer={onAnswer} close={() => setChoices(null)} />}
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-2 py-3 *:mx-auto *:w-full *:max-w-3xl max-md:px-1 max-md:py-2">
        {works.length>0&&<section className="mb-3 max-h-[45%] shrink-0 overflow-y-auto border-b pb-3">
          <h2 className="sticky top-0 z-10 bg-panel px-2 py-1 text-xs font-medium text-muted-foreground">Reviews and runs · {pending.length} need attention</h2>
          {pending.length>0&&<button className="px-2 py-1 text-xs underline" onClick={()=>setAll(!all)}>{all?'Show pending':'Show all runs'}</button>}
          {[...shown].sort((a,b)=>Number(!!b.attention)-Number(!!a.attention)).map(w=><button key={w.id} className="flex w-full min-w-0 items-center gap-2 rounded-md p-2 text-left text-sm hover:bg-hover" onClick={()=>review(w.id)}>
            <StateDot state={w.state}/><span className="min-w-0 flex-1 truncate">{w.title}<span className="block truncate text-xs text-muted-foreground">#{w.channel}</span>
            {w.alerts?.map(alert=><span key={alert} className="block text-xs text-warn">{alert}</span>)}
            {w.pendingDiffs?.map(id=><Pending key={id} job={w.id} id={id}/> )}
            </span><span className="text-xs">{w.attention?w.attention+' pending':STATE_NAMES[w.state]}</span>
          </button>)}
        </section>}
        {!value ? (
          <ListState problem={problem} />
        ) : value.items.length === 0 && (value.questions ?? []).length === 0 ? works.length?null:(
          <Empty>
            <EmptyHeader>
              <EmptyTitle>Nothing for you yet</EmptyTitle>
              <EmptyDescription>Questions for you, mentions, and replies in threads you follow appear here across all channels.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <>
          {(value.questions ?? []).length > 0 && (
            <section className="mb-3" aria-label="Needs your answer">
              <div className="flex flex-wrap items-center justify-between gap-1 mb-1">
                <h2 className="mx-2.5 mb-1 flex items-baseline gap-2 text-xs font-medium tracking-[0.06em] text-warn uppercase">
                  Needs your answer <span className="font-normal tabular-nums">{value.questions.length}</span>
                </h2>
                {eligible.length > 1 && <Button size="sm" variant="outline" onClick={() => setChoices(eligible)}>Answer multiple</Button>}
              </div>
              <ul className="m-0 flex list-none flex-col gap-1 p-0">
                {value.questions.map((question) => {
                  const who = whoIsId(question.by, members)
                  return (
                    <li key={question.id}>
                      <button
                        type="button"
                        className="question-item grid w-full grid-cols-[var(--avatar)_minmax(0,1fr)] gap-x-3 gap-y-1 rounded-lg border border-warn/30 bg-warn/[0.05] p-2.5 text-start hover:border-warn/60 active:border-warn/60 active:delay-75 focus-visible:border-warn/60 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring/50"
                        onClick={() => onOpen(question.channel, question.id)}
                      >
                        <span className="row-span-2"><Face person={who} /></span>
                        <span className="flex min-h-5 min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                          <MessageCircleQuestionMark className="size-3.5 flex-none text-warn" aria-hidden />
                          <span className="min-w-0 flex-1 truncate"><b className="font-semibold text-foreground"><bdi>{who.name}</bdi></b>{who.via ? ` via ${who.via}` : ''} asks in <span className="font-mono">#{question.channel}</span> · #{question.id} <bdi>{question.title}</bdi></span>
                          <Ago className="min-w-9 flex-none text-end tabular-nums" at={question.at} />
                        </span>
                        {/* The board's words, drawn as text. */}
                        <span dir="auto" className="line-clamp-2 wrap-anywhere text-start text-base text-foreground">{question.question ?? 'Waiting for your answer'}</span>
                      </button>
                    </li>
                  )
                })}
              </ul>
            </section>
          )}
          <ul className="m-0 flex list-none flex-col gap-1 p-0" aria-label="What is for you">
            {value.items.map((item) => {
              const who = whoIsId(item.by, members)
              const Icon = item.kind === 'mention' ? AtSign : MessageSquareReply
              return (
                <li key={`${item.kind}-${item.id}`}>
                  <button
                    type="button"
                    className="activity-item grid w-full grid-cols-[var(--avatar)_minmax(0,1fr)] gap-x-3 gap-y-1 rounded-lg p-2.5 text-start hover:bg-raise active:bg-raise active:delay-75 focus-visible:bg-raise focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring/50"
                    data-unread={item.unread ? '' : undefined}
                    data-kind={item.kind}
                    onClick={() => onOpen(item.channel, item.thread)}
                  >
                    <span className="row-span-3"><Face person={who} /></span>
                    <span className="flex min-h-5 min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                      <Icon className="size-3.5 flex-none" aria-hidden />
                      <span className="truncate">
                        {item.kind === 'mention' ? 'Mention' : 'Reply'} in <span className="font-mono">#{item.channel}</span>
                        {item.root !== null && <> · <bdi>{titleOf(plain(item.root, nameOf))}</bdi></>}
                      </span>
                      <Ago className="ms-auto min-w-9 flex-none text-end tabular-nums" at={item.at} />
                      {item.unread && (
                        <Badge variant={item.kind === 'mention' ? 'default' : 'secondary'} className="unread flex-none tabular-nums">
                          {item.kind === 'reply' && item.replies > 1 ? `${many(item.replies)} new` : 'new'}
                        </Badge>
                      )}
                    </span>
                    <span className="flex items-center gap-1.5 text-sm"><b className={cn('min-w-0 truncate font-semibold', !item.unread && 'font-medium')}><bdi>{who.name}</bdi></b>{who.kind === 'agent' && <AgentTag />}</span>
                    {/* The board's words, drawn as text: nothing a message says is markup. */}
                    <span dir="auto" className={cn('line-clamp-2 wrap-anywhere text-start text-base', item.unread ? 'text-foreground' : 'text-muted-foreground')}>{plain(item.text, nameOf)}</span>
                  </button>
                </li>
              )
            })}
          </ul>
          </>
        )}
      </div>
    </>
  )
}

type AnswerSelected = (selected: Pick<Question, 'id' | 'seq'>[], text: string) => Promise<boolean>

function SharedAnswer({ choices, nameOf, onAnswer, close }: {
  choices: Question[]
  nameOf: (id: string) => string
  onAnswer: AnswerSelected
  close: () => void
}) {
  const [ids, setIds] = useState<number[]>([])
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const send = async () => {
    if (busy || ids.length < 2 || !text.trim()) return
    setBusy(true)
    try {
      const selected = choices.filter(q => ids.includes(q.id)).map(({ id, seq }) => ({ id, seq }))
      if (await onAnswer(selected, text.trim())) close()
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal open onOpenChange={open => { if (!open && !busy) close() }}>
      <ModalContent>
        <ModalHeader>
          <ModalTitle>Answer multiple questions</ModalTitle>
          <ModalDescription>Each selected thread gets the same reply. Its task can resume.</ModalDescription>
        </ModalHeader>
        <div className="max-h-[35dvh] overflow-y-auto">
          {choices.map(q => (
            <label key={q.seq} className="flex cursor-pointer items-start gap-3 border-b py-3">
              <Checkbox disabled={busy} checked={ids.includes(q.id)} onCheckedChange={checked => setIds(current => checked ? [...current, q.id] : current.filter(id => id !== q.id))} />
              <span className="min-w-0 wrap-anywhere">
                <span className="block text-xs text-muted-foreground"><bdi>{nameOf(q.by)}</bdi> · #{q.channel} · #{q.id} <bdi>{q.title}</bdi></span>
                <span dir="auto" className="block text-sm">{q.question ?? 'Waiting for your answer'}</span>
              </span>
            </label>
          ))}
        </div>
        <Textarea dir="auto" aria-label="Shared answer" placeholder="Write one answer" disabled={busy} value={text} onChange={event => setText(event.target.value)} />
        <ModalFooter>
          <Button variant="outline" disabled={busy} onClick={close}>Cancel</Button>
          <Button disabled={busy || ids.length < 2 || !text.trim()} isLoading={busy} onClick={send}>Answer selected ({ids.length})</Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  )
}

function Pending({job,id}:{job:string;id:number}){
  const [files,set]=useState<Listed[]>()
  useEffect(()=>{
    const abort=new AbortController()
    read<{files:Listed[]}>('/api/jobs/diff?job='+encodeURIComponent(job)+'&task='+id+'&summary=1',abort.signal)
      .then(s=>set(s.files)).catch(()=>{if(!abort.signal.aborted)set([])})
    return ()=>abort.abort()
  },[job,id])
  return <span className="flex items-center gap-2 text-xs">Review #{id}
    {files?.length?<Stats files={files}/>:files?'Open for details':'Checking changes…'}
  </span>
}
