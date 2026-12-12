'use client'
import { NativeSelect, NativeSelectOption } from '@keystoneui/react/native-select'

import { useId, useRef, useEffect, useState, useMemo, type ReactNode } from 'react'
import { ArrowUp, ArrowDown, FoldVertical, Settings2, X, ChevronRight, Maximize2, Minimize2, FilePlus2, FileMinus2, FilePenLine, FileSymlink } from 'lucide-react'
import { read, write, Refused } from '@/lib/client'
import type { DiffFile, JobDiff } from '@/lib/job-diff'
import { cn } from '@/lib/utils'
import { Button } from '@/components/parade/button'
import { Alert, AlertDescription, AlertTitle } from '@keystoneui/react/alert'
import { Badge } from '@keystoneui/react/badge'
import { CopyButton } from '@keystoneui/react/copy-button'
import { Stats, useOverlap } from './ReviewSummary'
import { HtmlPreview } from './Repository'
import { Feedback, PatchLines, useNotes } from './ReviewPatch'
import { Spinner } from '@keystoneui/react/spinner'

/** A count, or a dash for a binary file's. */
const count = (n: number | null): string => (n === null ? '–' : String(n))

/**
 * A path in one line: its folders cut short at their end when it doesn't fit, its file name drawn whole (and cut only
 * once the folders are gone). Paths differ at their end, so an end cut would make many look the same.
 */
function Path({ path }: { path: string }) {
  const at = path.lastIndexOf('/') + 1
  return (
    <span className="flex min-w-0 flex-1 font-mono" title={path}>
      {at > 0 && <span className="min-w-0 shrink truncate">{path.slice(0, at)}</span>}
      <span data-name className="max-w-full min-w-0 shrink-0 truncate">
        {path.slice(at)}
      </span>
    </span>
  )
}

const SHOWN_WORDS: Record<DiffFile['shown'], string | null> = { whole: null, part: 'partly shown', none: 'not shown' }

const icons = { added: FilePlus2, deleted: FileMinus2, modified: FilePenLine, renamed: FileSymlink }

function FileDiff({
  file,
  patch,
  expand,
  shared,
  viewed,
  mark,
  ...options
}: Omit<Parameters<typeof PatchLines>[0], 'lines' | 'path'> & {
  file: DiffFile
  patch: string
  expand: boolean
  shared?: number[]
  viewed: boolean
  mark: () => void
}) {
  const [open, setOpen] = useState(file.flagged || expand)
  const lines = useMemo(
    () =>
      open && file.at
        ? patch
            .slice(...file.at)
            .replace(/\n$/, '')
            .split('\n')
        : [],
    [file, open, patch],
  )
  const status = file.status ?? 'modified'
  const Icon = icons[status]
  const label = (
    <>
      <Icon
        aria-label={status}
        className={cn(
          'size-3.5 shrink-0',
          status === 'added' ? 'text-success-text' : status === 'deleted' ? 'text-destructive' : 'text-muted-foreground',
        )}
      />
      <Path path={file.path} />
      <span className="shrink-0 font-mono text-success-text">+{count(file.added)}</span>
      <span className="shrink-0 font-mono text-destructive">−{count(file.removed)}</span>
    </>
  )
  return (
    <li
      className="relative min-w-0 border-b text-xs last:border-0"
      data-flagged={file.flagged ? '' : undefined}
      data-shown={file.shown}
      data-hidden={file.hidden ? '' : undefined}
    >
      {file.flagged || file.hidden || shared || file.otherPath || file.shown !== 'whole' ? (
        <div className="flex flex-wrap gap-2 px-2 pt-2 text-warn [overflow-wrap:anywhere]">
          {file.flagged && (
            <Badge variant="warning" size="sm">
              flagged
            </Badge>
          )}
          {file.hidden > 0 && <span>{file.hidden} hidden</span>}
          {SHOWN_WORDS[file.shown]}
          {shared && <span>Also changed by {shared.map((id) => '#' + id).join(', ')} · Check for conflicts</span>}
          {file.otherPath && (
            <span className="text-muted-foreground">
              {status === 'renamed' ? 'From' : 'Moved to'} {file.otherPath}
            </span>
          )}
        </div>
      ) : null}
      <div className="relative">
        {file.at ? (
          <details className="file group" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
            <summary className="flex min-h-10 cursor-pointer items-center gap-1.5 rounded-md pl-1 pr-16 hover:bg-hover [&::-webkit-details-marker]:hidden">
              <ChevronRight className="size-3.5 shrink-0 text-muted-foreground group-open:rotate-90" aria-hidden />
              {label}
            </summary>
            {open && <PatchLines lines={lines} path={file.path} {...options} />}
          </details>
        ) : (
          <div className="flex min-h-10 items-center gap-2 pl-2 pr-16">{label}</div>
        )}
        <div className="absolute right-0 top-0 flex h-10 items-center">
          <CopyButton value={file.path} size="icon-sm" variant="ghost" aria-label={'Copy path ' + file.path} />
          <label className="grid size-8 cursor-pointer place-items-center" title="Viewed">
            <input type="checkbox" aria-label={'Viewed ' + file.path} checked={viewed} onChange={mark} disabled={file.shown !== 'whole'} />
          </label>
        </div>
      </div>
    </li>
  )
}

/**
 * A done task's changes, for review before merging (spec section 9): the files, the ones that steer later agents or
 * the install flagged and listed first, how many values redaction hid and where, the commands to merge the commit
 * reviewed by hand, and the patch. Complete reviews may also merge locally after confirmation.
 */
export function DiffView({
  channel,
  asked,
  job,
  task,
  open,
  onClose,
  onRevise,
  approval,
}: {
  approval?: ReactNode
  channel: string
  asked?: number
  onRevise?: (task: number, repo: string, base: string, tip: string, feedback?: string) => void
  job: string
  task: number
  open: boolean
  onClose: () => void
}) {
  const [expanded, setExpanded] = useState(new Set<string>())
  const [html, setHtml] = useState('')
  useEffect(() => {
    if (!open) setHtml('')
  }, [open])
  const [retry, setRetry] = useState(0)
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [diff, setDiff] = useState<JobDiff | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const feedbackId = useId()
  const drafts = useNotes(job, task)
  const [split, setSplit] = useState<boolean | null>(null)
  const [full, setFull] = useState(false)
  const [sending, setSending] = useState(false)
  const [context, setContext] = useState(3)
  const [viewed, setViewed] = useState<string[]>([])
  const { other } = useOverlap(task)
  const [since, setSince] = useState('')
  const viewedKey = 'parade-viewed-' + job + '-' + task + '-' + diff?.tip + '-' + since
  useEffect(() => {
    try {
      const paths = JSON.parse(localStorage.getItem(viewedKey) || '[]')
      setViewed(Array.isArray(paths) ? paths : [])
    } catch {
      setViewed([])
    }
  }, [viewedKey])
  const mark = (path: string) => {
    const next = viewed.includes(path) ? viewed.filter((p) => p !== path) : [...viewed, path]
    setViewed(next)
    try {
      localStorage.setItem(viewedKey, JSON.stringify(next))
    } catch {}
  }
  const [options, setOptions] = useState(false)
  const [wide, setWide] = useState(false)
  const [wrap, setWrap] = useState(true)
  const [previous, setPrevious] = useState('')
  const pane = useRef<HTMLDivElement>(null)
  const index = useRef(-1)
  const close = useRef(onClose)
  useEffect(() => {
    close.current = onClose
  })
  useEffect(() => {
    if (!full || !pane.current) return
    const siblings: HTMLElement[] = []
    for (let child: HTMLElement | null = pane.current; child && child !== document.body; child = child.parentElement) {
      for (const node of Array.from(child.parentElement?.children ?? [])) {
        if (node !== child && node instanceof HTMLElement && !node.inert) {
          siblings.push(node)
          node.inert = true
        }
      }
    }
    return () => {
      siblings.forEach((node) => {
        node.inert = false
      })
    }
  }, [full])
  const jump = (at: number) => {
    const files = pane.current?.querySelectorAll<HTMLDetailsElement>('details.file')
    if (!files?.length) return
    index.current = at < 0 ? files.length - 1 : at % files.length
    const file = files[index.current]!
    file.open = true
    file.querySelector('summary')?.focus({ preventScroll: true })
    file.scrollIntoView({ block: 'start' })
  }
  useEffect(() => {
    const el = pane.current
    if (!open || !el) return
    const origin = document.activeElement as HTMLElement | null
    const resize = new ResizeObserver(() => setWide(el.clientWidth >= 760))
    resize.observe(el)
    el.focus({ preventScroll: true })
    el.scrollIntoView({ block: 'nearest' })
    const escape = (e: KeyboardEvent) => {
      if (
        e.key === 'Escape' &&
        (el.contains(document.activeElement) ||
          (document.activeElement === document.body && document.querySelectorAll('.diff-view').length === 1))
      ) {
        e.stopPropagation()
        if (el.dataset.full === 'true') setFull(false)
        else close.current()
      }
    }
    document.addEventListener('keydown', escape, true)
    return () => {
      document.removeEventListener('keydown', escape, true)
      resize.disconnect()
      setFull(false)
      origin?.focus()
    }
  }, [open])
  useEffect(() => {
    if (!open) return
    const gone = { now: false }
    setConfirm(false)
    setNotice('')
    setDiff(null)
    setProblem(null)
    let timer: ReturnType<typeof setTimeout> | undefined
    const controller = new AbortController()
    const load = (second = false) => {
      if (gone.now) return
      read<JobDiff>(
        `/api/jobs/diff?job=${encodeURIComponent(job)}&task=${task}${since ? '&since=' + encodeURIComponent(since) : ''}&context=${context}`,
        AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]),
      ).then(
        (got) => {
          if (gone.now) return
          index.current = -1
          setDiff(got)
          try {
            const key = 'parade-seen-' + job + '-' + task
            const last = localStorage.getItem(key)
            if (last && last !== got.tip) localStorage.setItem(key + '-prior', last)
            setPrevious(localStorage.getItem(key + '-prior') || '')
            localStorage.setItem(key, got.tip)
          } catch {}
        },
        (error: unknown) => {
          if (gone.now) return
          if (error instanceof Refused && (error.reason === 'internal' || error.reason === 'unreachable')) {
            if (!second) timer = setTimeout(() => load(true), 1000)
            else setProblem('The diff couldn’t be loaded. Retry to read the latest commit.')
          } else setProblem(error instanceof Refused ? error.message : 'The diff couldn’t be read.')
        },
      )
    }
    queueMicrotask(() => load())
    return () => {
      gone.now = true
      clearTimeout(timer)
      controller.abort()
    }
  }, [open, job, task, retry, since, context])

  const review = since ? undefined : diff?.review
  async function decide(decision: 'merge' | 'discard' | 'restore') {
    if (!review || !diff || busy) return
    setBusy(true)
    setNotice('')
    try {
      await write('/api/jobs/review', { job, task, tip: diff.tip, base: diff.base, head: review.target?.head ?? '', decision })
      setDiff({ ...diff, review: { ...review, decision: decision === 'restore' ? undefined : decision } })
    } catch (e) {
      setNotice((e as Error).message)
    } finally {
      setConfirm(false)
      setBusy(false)
    }
  }
  const flagged = diff?.files.filter((file) => file.flagged) ?? []
  const range = diff ? `git diff ${diff.base}..${diff.tip}` : ''
  const pages =
    diff?.files.filter((f) => !f.hidden && f.shown === 'whole' && f.added !== null && f.added > 0 && /\.html?$/i.test(f.path)) ?? []
  if (!open) return null
  const pendingNotes = drafts.notes.filter((note) => note.selected && note.tip === diff?.tip)
  const twoColumns = wide && (split ?? true)
  const all = (value: boolean) =>
    pane.current?.querySelectorAll<HTMLDetailsElement>('details.file').forEach((el) => {
      el.open = value
    })
  return (
    <div
      role="region"
      data-full={full}
      aria-label={'What #' + task + ' changed'}
      ref={pane}
      tabIndex={-1}
      className={cn(
        'diff-view flex min-w-0 flex-col overflow-hidden bg-panel outline-none',
        full ? 'fixed inset-0 z-50' : 'mt-2 h-[min(68dvh,760px)] rounded-lg border',
      )}
      onKeyDown={(e) => {
        if (e.target instanceof HTMLSelectElement || e.target instanceof HTMLTextAreaElement || e.metaKey || e.ctrlKey || e.altKey) return
        if (e.key === 'j' || e.key === 'k') {
          e.preventDefault()
          jump(index.current + (e.key === 'j' ? 1 : -1))
        }
      }}
    >
      <header className="flex flex-wrap items-center gap-0.5 border-b p-1.5 [&_button]:pointer-coarse:min-h-11 [&_button]:pointer-coarse:min-w-11">
        <h2 className="sr-only">Changes #{task}</h2>
        {!html && <>
          <Button size="icon-sm" tone="quiet" variant="ghost" aria-label="Previous file" title="Previous file (K)" disabled={!diff?.files.length} onClick={() => jump(index.current - 1)}><ArrowUp /></Button>
          <Button size="icon-sm" tone="quiet" variant="ghost" aria-label="Next file" title="Next file (J)" disabled={!diff?.files.length} onClick={() => jump(index.current + 1)}><ArrowDown /></Button>
          <Button size="icon-sm" tone="quiet" variant="ghost" aria-label="Collapse all" title="Collapse all" disabled={!diff?.files.length} onClick={() => all(false)}><FoldVertical /></Button>
          <Button size="icon-sm" tone="quiet" variant="ghost" aria-expanded={options} aria-label="Display options" title="Display options" onClick={() => setOptions(!options)}><Settings2 /></Button>
        </>}
        <div className="ml-auto flex items-center">
          <Button size="icon-sm" tone="quiet" variant="ghost" title={full ? 'Restore pane' : 'Full screen'} aria-label={full ? 'Restore pane' : 'Full screen'} onClick={() => setFull(!full)}>
            {full ? <Minimize2 /> : <Maximize2 />}
          </Button>
          <Button variant="ghost" tone="quiet" size="icon-sm" title="Close diff" aria-label="Close" onClick={onClose}><X /></Button>
        </div>
        <div className="flex w-full flex-wrap gap-1 empty:hidden">
          {pages.length > 0 && !since && (
            <Button size="sm" variant="outline" onClick={() => setHtml(html ? '' : pages[0]!.path)}>
              {html ? 'Back to diff' : 'Open preview'}
            </Button>
          )}
          {html && pages.length > 1 && (
            <NativeSelect
              size="sm" className="min-w-0 max-w-48 [&_select]:truncate"
              aria-label="Preview file"
              value={html}
              onChange={(e) => setHtml(e.target.value)}
            >
              {pages.map((f) => (
                <NativeSelectOption key={f.path}>{f.path}</NativeSelectOption>
              ))}
            </NativeSelect>
          )}
          {!html && options && (
            <>
              {wide && (
                <Button size="sm" variant="outline" aria-pressed={twoColumns} onClick={() => setSplit(!twoColumns)}>
                  {twoColumns ? 'Unified' : 'Split'}
                </Button>
              )}
              <Button size="sm" variant={wrap ? 'outline' : 'ghost'} aria-pressed={wrap} onClick={() => setWrap(!wrap)}>
                Wrap
              </Button>
              {diff && (
                <NativeSelect
                  size="sm" className="min-w-0 max-w-full"
                  aria-label="Unchanged context"
                  value={context}
                  onChange={(e) => {
                    setExpanded(
                      new Set(
                        Array.from(
                          pane.current?.querySelectorAll('details.file[open] [data-name]') ?? [],
                          (node) => node.parentElement!.title,
                        ),
                      ),
                    )
                    setContext(Number(e.target.value))
                  }}
                >
                  {[3, 25, 100, 1000].map((n) => (
                    <NativeSelectOption key={n} value={n}>
                      {n} context lines
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              )}
            </>
          )}
        </div>
      </header>
      {html && diff && <HtmlPreview job={job} task={task} channel={channel} path={html} tip={diff.tip} />}
      <div hidden={!!html} className="min-h-0 flex-1 space-y-2 overflow-auto p-2">
        {(previous || since) && (
          <Button size="sm" variant="outline" onClick={() => setSince(since ? '' : previous)}>
            {since ? 'Show full diff' : 'Changes since ' + previous.slice(0, 10)}
          </Button>
        )}
        {diff && (
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <code className="break-all">
              {(since || diff.base).slice(0, 8)} → {diff.tip.slice(0, 8)}
            </code>
            <Stats files={diff.files} />
            <span>
              {viewed.length}/{diff.files.length} viewed
            </span>
            {since && 'Read only'}
            {diff.preview && !since && <span>Approval resumes the worker without merging.</span>}
          </div>
        )}
        {/* The view is as tall reading the diff as showing it: its header and Close stay where they are when it comes. */}
        {!diff && !problem && (
          <div className="flex min-h-24 items-center justify-center">
            <Spinner className="size-4" aria-label="Reading the diff" />
          </div>
        )}
        {problem && (
          <p role="alert" className="text-sm text-pretty text-warn">
            {problem}
          </p>
        )}
        {diff && (
          <div className="flex min-w-0 flex-col gap-4">
            {diff.moved && (
              <p role="status" className="moved m-0 text-xs text-pretty text-warn">
                {diff.moved}
              </p>
            )}
            {flagged.length > 0 && (
              <Alert variant="warning">
                <AlertTitle>
                  {flagged.length === 1 ? '1 flagged path' : `${flagged.length} flagged paths`}: review before merging
                </AlertTitle>
                <AlertDescription>
                  These steer later agents or the install: instructions, CI, hooks, package and registry config.
                </AlertDescription>
              </Alert>
            )}
            {diff.hidden > 0 && (
              <p className="hidden-values m-0 text-xs text-pretty text-warn">
                {diff.hidden === 1 ? '1 value' : `${diff.hidden} values`} hidden in this patch: read them with{' '}
                <code className="font-mono select-all">{range}</code> before merging.
              </p>
            )}
            <section aria-label="Files changed" className="flex flex-col gap-1">
              <h3 className="text-xs font-medium text-muted-foreground">
                {diff.files.length === 1 ? '1 file' : `${diff.files.length} files`}
              </h3>
              {diff.cut && (
                <p className="files-cut m-0 text-xs text-warn">
                  The patch is cut at 512 KB: the files marked are partly shown or not shown. See them whole with{' '}
                  <code className="font-mono select-all">{range}</code>.
                </p>
              )}
              {diff.files.length === 0 ? (
                <p className="m-0 text-sm text-muted-foreground">This branch changes nothing from where it started.</p>
              ) : (
                <ul aria-label="Patch" role="region" className="files min-w-0 list-none p-0">
                  {diff.files.map((file) => (
                    <FileDiff
                      shared={other.get(file.path)}
                      viewed={viewed.includes(file.path)}
                      mark={() => mark(file.path)}
                      split={twoColumns}
                      notes={drafts.notes.filter((n) => n.path === file.path && n.tip === diff.tip)}
                      wrap={wrap}
                      add={
                        !since &&
                        !file.hidden &&
                        file.shown === 'whole' &&
                        !diff.moved &&
                        !review?.decision &&
                        (diff.preview ? asked : review?.ref && onRevise)
                          ? (note) => drafts.setNotes((old) => [...old, { ...note, tip: diff.tip, selected: true }])
                          : undefined
                      }
                      expand={expanded.has(file.path) || (diff.files.length === 1 && diff.patch.length < 16000)}
                      key={file.path}
                      file={file}
                      patch={diff.patch}
                    />
                  ))}
                </ul>
              )}
            </section>
            {!since && !review?.decision && (
              <Feedback
                id={feedbackId}
                busy={sending}
                setBusy={setSending}
                context={context}
                {...drafts}
                job={job}
                task={task}
                asked={asked}
                diff={diff}
                close={onClose}
                revise={onRevise}
              />
            )}
            {!since && !diff.preview && (
              <details className="text-xs">
                <summary className="cursor-pointer">Git commands</summary>

                <ul className="commands m-0 flex list-none flex-col gap-1 p-0">
                  {diff.commands.map((command, at) => (
                    <li key={at} className="flex min-w-0 items-center gap-2 rounded-md border bg-muted py-1 ps-2.5 pe-1">
                      <span className="min-w-0 flex-1">
                        <span className="block text-xs text-muted-foreground">{command.label}</span>
                        <code className="block truncate font-mono text-xs select-all" title={command.command}>
                          {command.command}
                        </code>
                      </span>
                      <CopyButton value={command.command} size="icon-sm" variant="ghost" aria-label={`Copy: ${command.command}`} />
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </div>
        )}
      </div>
      <footer className={html ? 'hidden' : 'flex max-h-[38%] shrink-0 flex-wrap items-center gap-2 overflow-auto border-t p-2'}>
        {diff?.preview && !since && !diff.moved && !pendingNotes.length && approval}
        {diff?.preview && !since && !!pendingNotes.length && (
          <Button size="sm" type="submit" form={feedbackId} disabled={sending || diff.moved !== undefined || !asked}>
            Request changes ({pendingNotes.length})
          </Button>
        )}
        {drafts.notes.length > 0 && !since && (
          <Button
            size="sm"
            variant="outline"
            onClick={() => pane.current?.querySelector('[aria-label="Review comments"]')?.scrollIntoView({ block: 'nearest' })}
          >
            Comments ({drafts.notes.length})
          </Button>
        )}
        {(problem || diff?.preview) && (
          <Button size="sm" variant="ghost" onClick={() => setRetry((n) => n + 1)}>
            {problem ? 'Retry' : 'Refresh diff'}
          </Button>
        )}
        {review && diff && (
          <>
            <p className="w-full break-words text-xs text-muted-foreground" role="status" title={review.repo}>
              {notice ||
                (review.decision === 'merge'
                  ? 'Merged locally into ' + review.ref
                  : review.decision === 'discard'
                    ? 'Discarded from review. The branch is preserved.'
                    : review.reason ||
                      (confirm
                        ? 'Apply ' + diff.tip.slice(0, 10) + ' to ' + review.repo + ' · ' + review.ref + '? No push.'
                        : 'Target · ' + review.repo.split('/').pop() + ' / ' + review.ref))}
            </p>
            {review.decision === 'discard' && (
              <Button disabled={busy} variant="outline" onClick={() => decide('restore')}>
                Restore
              </Button>
            )}
            {!review.decision &&
              (confirm ? (
                <>
                  <Button variant="outline" disabled={busy} onClick={() => setConfirm(false)}>
                    Back
                  </Button>
                  <Button disabled={busy} onClick={() => decide('merge')}>
                    Confirm local merge
                  </Button>
                </>
              ) : (
                <>
                  <Button size="sm" variant="ghost" disabled={busy} onClick={() => decide('discard')}>
                    Discard
                  </Button>
                  {onRevise && review.ref && (
                    <Button
                      size="sm" variant="outline"
                      disabled={busy}
                      onClick={() => {
                        onClose()
                        onRevise(task, review.repo, review.ref!, diff.tip)
                      }}
                    >
                      Request changes
                    </Button>
                  )}
                  {!review.reason && review.target && (
                    <Button className="ml-auto" size="sm" disabled={busy} onClick={() => setConfirm(true)}>
                      Merge into {review.target.name}
                    </Button>
                  )}
                </>
              ))}
          </>
        )}
      </footer>
    </div>
  )
}
