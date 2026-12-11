'use client'

import { useEffect, useState } from 'react'
import { read, Refused } from '@/lib/client'
import type { JobDiff } from '@/lib/job-diff'
import { cn } from '@/lib/utils'
import { Button } from '@/components/parade/button'
import { Alert, AlertDescription, AlertTitle } from '@keystoneui/react/alert'
import { Badge } from '@keystoneui/react/badge'
import { CopyButton } from '@keystoneui/react/copy-button'
import { Modal, ModalContent, ModalDescription, ModalFooter, ModalHeader, ModalTitle } from '@keystoneui/react/modal'
import { Spinner } from '@keystoneui/react/spinner'

/** A count, or a dash for a binary file's. */
const count = (n: number | null): string => (n === null ? '–' : String(n))

/** How a patch line reads: added, removed, a file's or a hunk's header, or context. */
const tone = (line: string): string =>
  line.startsWith('+++') || line.startsWith('---') || line.startsWith('diff --git') ? 'font-semibold text-foreground'
    : line.startsWith('@@') ? 'text-muted-foreground'
      : line.startsWith('+') ? 'bg-success/10 text-success-text'
        : line.startsWith('-') ? 'bg-destructive/10 text-destructive'
          : 'text-foreground/85'

/**
 * A done task's changes, for review before merging (spec section 9): the files, the ones that steer later agents or
 * the install flagged and listed first, the commands to merge by hand, to copy, and the patch, redacted and cut at
 * 512 KB. Parade merges nothing: there is no merge button, only the commands.
 */
export function DiffView({ job, task, open, onClose }: { job: string; task: number; open: boolean; onClose: () => void }) {
  const [diff, setDiff] = useState<JobDiff | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  useEffect(() => {
    if (!open) return
    const gone = { now: false }
    setDiff(null)
    setProblem(null)
    read<JobDiff>(`/api/jobs/diff?job=${encodeURIComponent(job)}&task=${task}`).then(
      (got) => { if (!gone.now) setDiff(got) },
      (error: unknown) => { if (!gone.now) setProblem(error instanceof Refused ? error.message : 'The diff couldn\'t be read.') },
    )
    return () => { gone.now = true }
  }, [open, job, task])

  const flagged = diff?.files.filter((file) => file.flagged) ?? []
  return (
    <Modal open={open} onOpenChange={(next) => { if (!next) onClose() }}>
      <ModalContent size="xl" scrollBehavior="inside" className="diff-view">
        <ModalHeader>
          <ModalTitle>What #{task} changed</ModalTitle>
          <ModalDescription>
            {diff ? <><code className="font-mono select-all">{diff.branch}</code> against <code className="font-mono">{diff.base.slice(0, 10)}</code>, the commit it started from. Review it, then merge it yourself.</> : 'Its branch against the commit it started from.'}
          </ModalDescription>
        </ModalHeader>
        {!diff && !problem && <div className="flex min-h-24 items-center justify-center"><Spinner className="size-4" aria-label="Reading the diff" /></div>}
        {problem && <p role="alert" className="text-sm text-pretty text-warn">{problem}</p>}
        {diff && (
          <div className="flex min-w-0 flex-col gap-4">
            {flagged.length > 0 && (
              <Alert variant="warning">
                <AlertTitle>{flagged.length === 1 ? '1 flagged path' : `${flagged.length} flagged paths`}: review before merging</AlertTitle>
                <AlertDescription>These steer later agents or the install: instructions, CI, hooks, package and registry config.</AlertDescription>
              </Alert>
            )}
            <section aria-label="Files changed" className="flex flex-col gap-1">
              <h3 className="text-xs font-medium text-muted-foreground">{diff.files.length === 1 ? '1 file' : `${diff.files.length} files`}</h3>
              {diff.files.length === 0 ? <p className="m-0 text-sm text-muted-foreground">This branch changes nothing from where it started.</p> : (
                <ul className="files m-0 flex max-h-48 list-none flex-col overflow-auto rounded-md border p-0">
                  {diff.files.map((file) => (
                    <li key={file.path} data-flagged={file.flagged ? '' : undefined} className={cn('flex min-w-0 items-center gap-2 border-b px-2.5 py-1 text-xs last:border-b-0', file.flagged && 'bg-warning/[0.06]')}>
                      <span className="min-w-0 flex-1 truncate font-mono" title={file.path}>{file.path}</span>
                      {file.flagged && <Badge variant="warning" size="sm">flagged</Badge>}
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
                {diff.commands.map((command) => (
                  <li key={command.command} className="flex min-w-0 items-center gap-2 rounded-md border bg-panel py-1 ps-2.5 pe-1">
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
              {diff.cut && <p className="cut m-0 text-xs text-warn">The patch is cut at 512 KB. The files above are all of them; see the rest with <code className="font-mono select-all">git diff {diff.base.slice(0, 12)}..{diff.tip.slice(0, 12)}</code>.</p>}
              <pre tabIndex={0} aria-label={`The patch of #${task}`} className="patch m-0 max-h-[50dvh] min-h-24 overflow-auto rounded-md border bg-panel py-2 font-mono text-xs leading-relaxed outline-none focus-visible:ring-2 focus-visible:ring-ring/50">
                {diff.patch.replace(/\n$/, '').split('\n').map((line, at) => <span key={at} className={cn('block px-3 whitespace-pre', tone(line))}>{line || ' '}</span>)}
              </pre>
            </section>
          </div>
        )}
        <ModalFooter>
          <Button variant="outline" onClick={onClose}>Close</Button>
        </ModalFooter>
      </ModalContent>
    </Modal>
  )
}
