'use client'
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { Button } from './parade/button'
import { read } from '@/lib/client'
import type { Listed } from '@/lib/job-diff'
import type { WorkSummary } from '@/lib/work-state'

type Summary = { files: Listed[]; tip: string }
const Summaries = createContext<Record<number, Summary>>({})

export function ReviewSummaries({ work, children }: { work: WorkSummary; children: ReactNode }) {
  const [result, setResult] = useState<{ key: string; files: Record<number, Summary>; unavailable: boolean }>()
  const [retry, setRetry] = useState(0)
  const ready = work.tasks
    .filter((t) => (t.state === 'done' && t.branch) || (t.state === 'needs' && t.hold === 'awaiting_approval'))
    .map((t) => [t.id, t.asked ?? 'done'].join(':'))
    .join(',')
  const count = ready ? ready.split(',').length : 0
  const files = result?.key === ready ? result.files : {}
  useEffect(() => {
    let cancelled = false
    const queue = ready ? ready.split(',').map(key => ({ id: Number(key.split(':')[0]), pending: !key.endsWith(':done'), attempt: 0 })) : []
    const timers = new Set<number>()
    let active = 0
    setResult({ key: ready, files: {}, unavailable: false })
    async function load() {
      while (!cancelled && queue.length && active < 2) {
        const { id, pending, attempt } = queue.shift()!
        active++
        try {
          const summary = await read<Summary>(`/api/jobs/diff?job=${encodeURIComponent(work.id)}&task=${id}&summary=1`)
          if (!Array.isArray(summary.files) || (pending && !summary.files.length)) throw new Error('No published changes')
          if (!cancelled) setResult(old => old && ({ ...old, files: { ...old.files, [id]: summary } }))
        } catch {
          // A worker can ask for approval just before its branch is published.
          const delay = [1000, 3000, 8000][attempt]
          if (!cancelled && delay) {
            const timer = window.setTimeout(() => {
              timers.delete(timer)
              queue.push({ id, pending, attempt: attempt + 1 })
              void load()
            }, delay)
            timers.add(timer)
          } else if (!cancelled) {
            setResult(old => old && ({ ...old, unavailable: true }))
          }
        } finally {
          active--
        }
      }
    }
    queueMicrotask(() => {
      void load()
      void load()
    })
    return () => {
      cancelled = true
      timers.forEach(timer => window.clearTimeout(timer))
    }
  }, [ready, work.id, retry])
  const summaries = Object.values(files)
  const paths = summaries.flatMap((s) => s.files)
  const unique = new Set(paths.map((f) => f.path))
  return (
    <Summaries.Provider value={files}>
      {count > 1 && summaries.length < count && (
        <div role="status" className="flex items-center gap-2 border-b px-4 py-2 text-xs text-muted-foreground tabular-nums">
          {result?.key === ready && result.unavailable ? <>
            File totals unavailable
            <Button size="sm" variant="ghost" onClick={() => setRetry(n => n + 1)}>Retry</Button>
          </> : <>Checking changes · {summaries.length} of {count} tasks</>}
        </div>
      )}
      {count > 1 && summaries.length === count && (
        <div className="flex flex-wrap items-center gap-2 border-b px-4 py-2 text-xs text-muted-foreground">
          {unique.size} {unique.size === 1 ? 'file' : 'files'} across {summaries.length} tasks <Stats files={paths} />
          {unique.size < paths.length && <span className="text-warn">Overlapping paths</span>}
        </div>
      )}
      {children}
    </Summaries.Provider>
  )
}

export function useOverlap(task: number) {
  const summaries = useContext(Summaries)
  const other = new Map<string, number[]>()
  for (const [id, summary] of Object.entries(summaries)) {
    if (+id !== task) for (const { path } of summary.files) other.set(path, [...(other.get(path) ?? []), +id])
  }
  return { summary: summaries[task], other }
}

export function Stats({ files }: { files: Listed[] }) {
  const added = files.reduce((n, f) => n + (f.added ?? 0), 0)
  const removed = files.reduce((n, f) => n + (f.removed ?? 0), 0)
  return (
    <span className="inline-flex gap-1.5 font-mono text-xs tabular-nums">
      <span className="text-success-text">+{added}</span>
      <span className="text-destructive">−{removed}</span>
    </span>
  )
}

export function TaskStats({ task }: { task: number }) {
  const { summary, other } = useOverlap(task)
  if (!summary?.files.length) return null
  const shared = summary.files.filter((f) => other.has(f.path))
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
      {summary.files.length} {summary.files.length === 1 ? 'file' : 'files'} <Stats files={summary.files} />
      {!!shared.length && (
        <span className="text-warn" title={shared.map((f) => f.path).join('\n')}>
          {shared.length} shared {shared.length === 1 ? 'path' : 'paths'}
        </span>
      )}
    </div>
  )
}
