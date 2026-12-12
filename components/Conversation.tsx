'use client'
import { NativeSelect, NativeSelectOption } from '@keystoneui/react/native-select'

import { useEffect, useRef, useState, type ComponentProps } from 'react'
import { FolderGit2, Pencil, X } from 'lucide-react'
import { Popover, PopoverContent, PopoverTrigger } from '@keystoneui/react/popover'
import { Button } from './parade/button'
import { ProjectPicker, projectPopover } from './ProjectPicker'
import { Composer } from './Composer'
import { read, write } from '@/lib/client'
import type { Binding, Conversation } from '@/lib/conversation'
import type { project } from '@/lib/projects'

export type Handoff = (project: Binding, mode: 'agent' | 'swarm') => void

export function ConversationComposer({
  thread,
  active,
  handoff,
  ...props
}: ComponentProps<typeof Composer> & {
  thread: number
  active: boolean
  handoff?: Handoff
}) {
  const url = '/api/conversation?thread=' + thread
  const [data, setData] = useState<Conversation>({ project: null, items: [] })
  const [picker, setPicker] = useState(false)
  const [busy, setBusy] = useState(false)
  const [picked, setPicked] = useState<Awaited<ReturnType<typeof project>>>()
  const [error, setError] = useState('')
  const [editing, setEditing] = useState('')
  const [draft, setDraft] = useState('')
  const [restore, setRestore] = useState<{ n: number; text: string }>()
  const version = useRef(0)
  const [lookup, setLookup] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [saving, setSaving] = useState(false)
  const writing = useRef(false)
  const frequent = !!data.items.length || active
  useEffect(() => {
    if (!handoff) return
    const controller = new AbortController()
    let reading = false
    const refresh = async () => {
      if (reading || writing.current || document.hidden) return
      reading = true
      const v = version.current
      try {
        const next = await read<Conversation>(url, AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]))
        if (!controller.signal.aborted && v === version.current) {
          setData(next)
          setLookup('ready')
        }
      } catch {
        if (!controller.signal.aborted && v === version.current) setLookup('failed')
      } finally {
        reading = false
      }
    }
    void refresh()
    document.addEventListener('visibilitychange', refresh)
    const timer = setInterval(refresh, frequent || lookup === 'failed' ? 1200 : 8000)
    return () => {
      controller.abort()
      document.removeEventListener('visibilitychange', refresh)
      clearInterval(timer)
    }
  }, [url, !!handoff, frequent, lookup === 'failed'])
  async function change(body: Record<string, unknown>) {
    if (writing.current) return false
    writing.current = true
    setSaving(true)
    setError('')
    version.current++
    try {
      setData(await write<Conversation>(url, body))
      setLookup('ready')
      return true
    } catch (e) {
      setError((e as Error).message)
      return false
    } finally {
      writing.current = false
      setSaving(false)
    }
  }
  const waiting = !!handoff && (lookup !== 'ready' || saving)
  const bound = data.project
  const queue = handoff && (bound || active || data.items.length > 0)
  const pending = data.items.filter((i) => i.state !== 'sent')
  return (
    <>
      {handoff && (
        <div className="mx-3 flex max-h-[34%] min-w-0 flex-col gap-1 overflow-auto text-xs">
          {pending.length > 0 && (
            <div className="rounded-lg border bg-card p-2">
              <b className="px-1 text-muted-foreground">Queued · {pending.length}</b>
              {pending.map((item) => (
                <div key={item.id} className="flex items-center gap-1 px-1 py-0.5">
                  {editing === item.id ? (
                    <>
                      <textarea
                        aria-label="Edit follow-up" disabled={saving}
                        className="min-w-0 flex-1 resize-none rounded border p-1"
                        value={draft}
                        onChange={(e) => setDraft(e.target.value)}
                      />
                      <Button
                        size="xs"
                        disabled={waiting || !draft.trim()}
                        onClick={async () => {
                          if (await change({ action: 'edit', id: item.id, original: item.text, text: draft })) setEditing('')
                        }}
                      >
                        Save
                      </Button>
                      <Button size="xs" disabled={saving} variant="ghost" onClick={() => setEditing('')}>
                        Back
                      </Button>
                    </>
                  ) : (
                    <>
                      <span className="min-w-0 flex-1 truncate" title={item.text}>
                        {item.text}
                      </span>
                      {item.state === 'error' && (
                        <span className="text-warn">
                          Check delivery{' '}
                          {item.retryable && (
                            <Button size="xs" disabled={waiting} onClick={() => void change({ action: 'retry', id: item.id, original: item.text })}>
                              Retry
                            </Button>
                          )}
                        </span>
                      )}
                      {item.state === 'queued' && (
                        <Button
                          size="icon-sm" disabled={waiting}
                          variant="ghost"
                          aria-label="Edit queued message"
                          onClick={() => {
                            setEditing(item.id)
                            setDraft(item.text)
                          }}
                        >
                          <Pencil />
                        </Button>
                      )}
                      {item.state !== 'posting' && (
                        <Button
                          size="icon-sm" disabled={waiting}
                          variant="ghost"
                          aria-label="Cancel queued message"
                          onClick={() => void change({ action: 'cancel', id: item.id, original: item.text })}
                        >
                          <X />
                        </Button>
                      )}
                    </>
                  )}
                </div>
              ))}
            </div>
          )}
          <div className="flex min-w-0 flex-wrap items-center gap-1 text-muted-foreground">
            {bound ? (
              <>
                <span className="min-w-0 flex-1 truncate" title={bound.repo + ' · ' + bound.base}>
                  <FolderGit2 className="mr-1 inline size-3.5" />
                  {bound.repo.split('/').pop()} · {bound.base} · Read only
                </span>
                <Button size="xs" variant="ghost" onClick={() => handoff(bound, 'agent')}>
                  Agent
                </Button>
                <Button size="xs" variant="ghost" onClick={() => handoff(bound, 'swarm')}>
                  Swarm
                </Button>
              </>
            ) : (
              <Popover
                open={picker}
                onOpenChange={(v) => {
                  setPicker(v)
                  setPicked(undefined)
                }}
              >
                <PopoverTrigger disabled={waiting || !!queue} render={<Button variant="ghost" size="sm" tone="quiet" className="max-w-full min-w-0" />}>
                  <FolderGit2 className="size-3.5" />
                  Attach project
                </PopoverTrigger>
                <PopoverContent align="start" className={projectPopover}>
                  {!picked ? (
                    <ProjectPicker current={null} busy={busy} onBusy={setBusy} onPick={setPicked} />
                  ) : (
                    <div className="grid gap-3 text-sm">
                      <strong className="truncate">{picked.repo.split('/').pop()}</strong>
                      <NativeSelect
                        aria-label="Project branch"
                        className="w-full min-w-0 [&_select]:truncate"
                        value={picked.base}
                        onChange={(e) => setPicked({ ...picked, base: e.target.value })}
                      >
                        {picked.branches.map((b) => (
                          <NativeSelectOption key={b}>{b}</NativeSelectOption>
                        ))}
                      </NativeSelect>
                      <p className="text-xs text-muted-foreground">
                        Claude receives recent chat, tracked file names and the README or up to four text files you name. This thread stays on
                        this project and branch. Start another thread to switch.
                      </p>
                      <Button
                        size="sm"
                        disabled={waiting || busy || !picked.branches.length}
                        onClick={async () => {
                          setBusy(true)
                          if (await change({ action: 'bind', repo: picked.repo, base: picked.base })) setPicker(false)
                          setBusy(false)
                        }}
                      >
                        Attach read only
                      </Button>
                    </div>
                  )}
                  {error && <p role="alert">{error}</p>}
                </PopoverContent>
              </Popover>
            )}
            {data.items.some((i) => i.state === 'sent') && !active && <span role="status">Waiting for Claude…</span>}
          </div>
          {lookup === 'loading' && <span role="status">Checking thread…</span>}
          {lookup === 'failed' && <span role="alert" className="text-warn">Queue unavailable. Reconnecting…</span>}
          {saving && <span role="status">Saving…</span>}
          {error && !picker && (
            <span role="alert" className="text-warn">
              {error}
            </span>
          )}
        </div>
      )}
      <Composer
        {...props}
        sendPending={waiting && !props.answer}
        textOnly={!!queue || (waiting && !props.answer)}
        restore={restore ?? props.restore}
        placeholder={
          queue && !props.answer ? (active || data.items.length ? 'Queue a follow-up…' : 'Ask Claude about this project…') : props.placeholder
        }
        onSend={(text, files) => {
          if (!queue || props.answer) return props.onSend(text, files)
          void change({ action: 'queue', id: 'chat-' + crypto.randomUUID(), text }).then((ok) => {
            if (!ok) setRestore({ text, n: Date.now() })
          })
        }}
      />
    </>
  )
}
