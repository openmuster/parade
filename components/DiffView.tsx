'use client'

import { useEffect, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { read, write, Refused } from '@/lib/client'
import type { DiffFile, JobDiff } from '@/lib/job-diff'
import { cn } from '@/lib/utils'
import { Button } from '@/components/parade/button'
import { Alert, AlertDescription, AlertTitle } from '@keystoneui/react/alert'
import { Badge } from '@keystoneui/react/badge'
import { CopyButton } from '@keystoneui/react/copy-button'
import { Modal, ModalContent, ModalDescription, ModalFooter, ModalHeader, ModalTitle } from '@keystoneui/react/modal'
import { Spinner } from '@keystoneui/react/spinner'

/** A count, or a dash for a binary file's. */
const count = (n: number | null): string => (n === null ? '–' : String(n))

type Kind = 'header' | 'hunk' | 'added' | 'removed' | 'context'

const LOOK: Record<Kind, string> = {
  header: 'font-semibold text-foreground',
  hunk: 'text-muted-foreground',
  added: 'bg-success/10 text-success-text',
  removed: 'bg-destructive/10 text-destructive',
  context: 'text-foreground/85',
}

/**
 * Each line of one file's part of the patch, by kind. A file's header is its `diff --git` line and the lines after it
 * up to its first hunk; past that, `+++` and `---` are an added and a removed line like any other.
 */
function kindsOf(lines: string[]): Kind[] {
  let header = false
  return lines.map((line) => {
    if (line.startsWith('diff --git ')) {
      header = true
      return 'header'
    }
    if (line.startsWith('@@')) {
      header = false
      return 'hunk'
    }
    if (header) return 'header'
    return line.startsWith('+') ? 'added' : line.startsWith('-') ? 'removed' : 'context'
  })
}

/**
 * A path in one line: its folders cut short at their end when it doesn't fit, its file name drawn whole (and cut only
 * once the folders are gone). Paths differ at their end, so an end cut would make many look the same.
 */
function Path({ path }: { path: string }) {
  const at = path.lastIndexOf('/') + 1
  return (
    <span className="flex min-w-0 flex-1 font-mono" title={path}>
      {at > 0 && <span className="min-w-0 shrink truncate">{path.slice(0, at)}</span>}
      <span data-name className="max-w-full min-w-0 shrink-0 truncate">{path.slice(at)}</span>
    </span>
  )
}

const SHOWN_WORDS: Record<DiffFile['shown'], string | null> = { whole: null, part: 'partly shown', none: 'not shown' }

/** One file's part of the patch, its lines drawn only while it is open. Flagged files start open. */
function FileDiff({ file, patch }: { file: DiffFile; patch: string }) {
  const [open, setOpen] = useState(file.flagged)
  const lines = open && file.at ? patch.slice(file.at[0], file.at[1]).replace(/\n$/, '').split('\n') : []
  const kinds = kindsOf(lines)
  return (
    <details className="file group rounded-md border" open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="flex min-h-8 min-w-0 cursor-pointer items-center gap-2 px-2.5 py-1 text-xs [&::-webkit-details-marker]:hidden">
        <ChevronRight aria-hidden className="size-3.5 flex-none text-muted-foreground transition-transform duration-150 ease-out group-open:rotate-90 motion-reduce:transition-none" />
        <Path path={file.path} />
        {file.flagged && <Badge variant="warning" size="sm">flagged</Badge>}
        {file.hidden > 0 && <Badge variant="info" size="sm">{file.hidden} hidden</Badge>}
        {SHOWN_WORDS[file.shown] && <span className="flex-none text-warn">{SHOWN_WORDS[file.shown]}</span>}
      </summary>
      {open && (
        <pre tabIndex={0} aria-label={`The patch of ${file.path}`} className="patch m-0 max-h-[50dvh] overflow-auto [scrollbar-width:thin] border-t bg-panel py-2 font-mono text-xs leading-relaxed outline-none focus-visible:ring-2 focus-visible:ring-ring/50">
          {lines.map((line, at) => <span key={at} data-line={kinds[at]} className={cn('block px-3 whitespace-pre', LOOK[kinds[at]!])}>{line || ' '}</span>)}
        </pre>
      )}
    </details>
  )
}

/**
 * A done task's changes, for review before merging (spec section 9): the files, the ones that steer later agents or
 * the install flagged and listed first, how many values redaction hid and where, the commands to merge the commit
 * reviewed by hand, and the patch. Complete reviews may also merge locally after confirmation.
 */
export function DiffView({ job, task, open, onClose, onRevise }: { onRevise?: (task: number, repo: string, base: string, tip: string) => void; job: string; task: number; open: boolean; onClose: () => void }) {
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [diff, setDiff] = useState<JobDiff | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  useEffect(() => {
    if (!open) return
    const gone = { now: false }
    setConfirm(false)
    setNotice('')
    setDiff(null)
    setProblem(null)
    read<JobDiff>(`/api/jobs/diff?job=${encodeURIComponent(job)}&task=${task}`).then(
      (got) => { if (!gone.now) setDiff(got) },
      (error: unknown) => { if (!gone.now) setProblem(error instanceof Refused ? error.message : 'The diff couldn’t be read.') },
    )
    return () => { gone.now = true }
  }, [open, job, task])

  const review = diff?.review
  async function decide(decision: 'merge' | 'discard' | 'restore') {
    if (!review || !diff || busy) return
    setBusy(true)
    setNotice('')
    try {
      await write('/api/jobs/review', { job, task, tip: diff.tip, base: diff.base, head: review.target?.head ?? '', decision })
      setDiff({ ...diff, review: { ...review, decision: decision === 'restore' ? undefined : decision } })
    } catch (e) { setNotice((e as Error).message) }
    finally { setConfirm(false); setBusy(false) }
  }
  const flagged = diff?.files.filter((file) => file.flagged) ?? []
  const range = diff ? `git diff ${diff.base}..${diff.tip}` : ''
  return (
    <Modal open={open} onOpenChange={(next) => { if (!next) onClose() }}>
      <ModalContent size="xl" scrollBehavior="inside" className="diff-view h-[min(56rem,calc(100dvh-2*max(1rem,env(safe-area-inset-top),env(safe-area-inset-bottom))))] grid-rows-[auto_1fr_auto]">
        <ModalHeader>
          <ModalTitle>What #{task} changed</ModalTitle>
          <ModalDescription>
            {diff ? <><code className="font-mono select-all">{diff.branch}</code> against <code className="font-mono">{diff.base.slice(0, 10)}</code>, the commit it started from. Review the patch before merging.</> : 'Its branch against the commit it started from.'}
          </ModalDescription>
        </ModalHeader>
        {/* The view is as tall reading the diff as showing it: its header and Close stay where they are when it comes. */}
        {!diff && !problem && <div className="flex min-h-24 items-center justify-center"><Spinner className="size-4" aria-label="Reading the diff" /></div>}
        {problem && <p role="alert" className="text-sm text-pretty text-warn">{problem}</p>}
        {diff && (
          <div className="flex min-w-0 flex-col gap-4">
            {diff.moved && <p role="status" className="moved m-0 text-xs text-pretty text-warn">{diff.moved}</p>}
            {flagged.length > 0 && (
              <Alert variant="warning">
                <AlertTitle>{flagged.length === 1 ? '1 flagged path' : `${flagged.length} flagged paths`}: review before merging</AlertTitle>
                <AlertDescription>These steer later agents or the install: instructions, CI, hooks, package and registry config.</AlertDescription>
              </Alert>
            )}
            {diff.hidden > 0 && (
              <p className="hidden-values m-0 text-xs text-pretty text-warn">
                {diff.hidden === 1 ? '1 value' : `${diff.hidden} values`} hidden in this patch: read them with <code className="font-mono select-all">{range}</code> before merging.
              </p>
            )}
            <section aria-label="Files changed" className="flex flex-col gap-1">
              <h3 className="text-xs font-medium text-muted-foreground">{diff.files.length === 1 ? '1 file' : `${diff.files.length} files`}</h3>
              {diff.cut && <p className="files-cut m-0 text-xs text-warn">The patch is cut at 512 KB: the files marked are partly shown or not shown. See them whole with <code className="font-mono select-all">{range}</code>.</p>}
              {diff.files.length === 0 ? <p className="m-0 text-sm text-muted-foreground">This branch changes nothing from where it started.</p> : (
                <ul className="files m-0 flex max-h-48 list-none flex-col overflow-auto [scrollbar-width:thin] rounded-md border p-0">
                  {diff.files.map((file, at) => (
                    <li key={at} data-flagged={file.flagged ? '' : undefined} data-shown={file.shown} data-hidden={file.hidden > 0 ? '' : undefined} className={cn('flex min-w-0 items-center gap-2 border-b px-2.5 py-1 text-xs last:border-b-0', file.flagged && 'bg-warning/[0.06]')}>
                      <Path path={file.path} />
                      {file.flagged && <Badge variant="warning" size="sm">flagged</Badge>}
                      {file.hidden > 0 && <Badge variant="info" size="sm">{file.hidden} hidden</Badge>}
                      {SHOWN_WORDS[file.shown] && <span className="flex-none text-warn">{SHOWN_WORDS[file.shown]}</span>}
                      <span className="flex-none font-mono tabular-nums text-success-text">+{count(file.added)}</span>
                      <span className="flex-none font-mono tabular-nums text-destructive">−{count(file.removed)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <section aria-label="Merge it yourself" className="flex flex-col gap-1">
              <h3 className="text-xs font-medium text-muted-foreground">Merge it yourself, in the repository</h3>
              <ul className="commands m-0 flex list-none flex-col gap-1 p-0">
                {diff.commands.map((command, at) => (
                  <li key={at} className="flex min-w-0 items-center gap-2 rounded-md border bg-panel py-1 ps-2.5 pe-1">
                    <span className="min-w-0 flex-1">
                      <span className="block text-xs text-muted-foreground">{command.label}</span>
                      <code className="block truncate font-mono text-xs select-all" title={command.command}>{command.command}</code>
                    </span>
                    <CopyButton value={command.command} size="icon-sm" variant="ghost" aria-label={`Copy: ${command.command}`} />
                  </li>
                ))}
              </ul>
            </section>
            <section aria-label="Patch" className="flex min-w-0 flex-col gap-1">
              {diff.files.map((file, at) => (file.at ? <FileDiff key={at} file={file} patch={diff.patch} /> : null))}
            </section>
          </div>
        )}
        <ModalFooter className="flex-wrap">
          {review && diff && <>
            <p className="w-full break-all text-xs" role="status">{notice || (review.decision === 'merge' ? 'Merged locally into ' + review.ref :
              review.decision === 'discard' ? 'Discarded from review. The branch is preserved.' :
              review.reason || (confirm ? 'Apply ' + diff.tip.slice(0, 10) + ' to ' + review.repo + ' · ' + review.ref + '? No push.' : 'Target · ' + review.repo + ' · ' + review.ref))}</p>
            {review.decision === 'discard' && <Button disabled={busy} variant="outline" onClick={() => decide('restore')}>Restore</Button>}
            {!review.decision && (confirm ? <>
              <Button variant="outline" disabled={busy} onClick={() => setConfirm(false)}>Back</Button>
              <Button disabled={busy} onClick={() => decide('merge')}>Confirm local merge</Button>
            </> : <>
              <Button variant="ghost" disabled={busy} onClick={() => decide('discard')}>Discard</Button>
              {onRevise && review.ref && <Button variant="outline" disabled={busy} onClick={() => { onClose(); onRevise(task, review.repo, review.ref!, diff.tip) }}>Request changes</Button>}
              {!review.reason && review.target && <Button disabled={busy} onClick={() => setConfirm(true)}>Merge into {review.target.name}</Button>}
            </>)}
          </>}
          <Button variant="outline" disabled={busy} onClick={onClose}>Close</Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  )
}
