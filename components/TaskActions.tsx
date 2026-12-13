'use client'

import { useState } from 'react'
import { ChevronDown, Ellipsis } from 'lucide-react'
import type { Task } from '@openmuster/muster'
import { canMove, type Column, COLUMN_NAMES, columnOf, COLUMNS } from '@/lib/columns'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@keystoneui/react/alert-dialog'
import { Button } from '@keystoneui/react/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@keystoneui/react/dropdown-menu'

const OPEN = new Set<Task['state']>(['waiting', 'ready', 'claimed', 'blocked'])

/**
 * What the person can do with the task a thread is: the moves the board allows, the same as dragging its card,
 * and calling it off. Calling off is for good, so it asks first.
 */
export function TaskActions({ task, me, onMove, onCancel, compact, tabIndex }: { compact?: boolean; tabIndex?: number; task: Pick<Task, 'id' | 'state' | 'claim' | 'owner' | 'hold' | 'for'>; me: string; onMove: (to: Column) => void; onCancel: () => void }) {
  const [asking, setAsking] = useState(false)
  const column = columnOf(task)
  const moves = COLUMNS.filter((to) => canMove(task, to, me))
  const cancelable = OPEN.has(task.state) && task.owner.principal === me
  if (moves.length === 0 && !cancelable) return null
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant={compact ? 'ghost' : 'outline'} size={compact ? 'icon-sm' : undefined} />} tabIndex={tabIndex} aria-label={compact ? `Actions for task #${task.id}` : undefined}>
          {compact ? <Ellipsis aria-hidden /> : <>{column ? COLUMN_NAMES[column] : 'Called off'} <ChevronDown data-icon="inline-end" /></>}
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-48">
          {moves.length > 0 && (
            <DropdownMenuGroup>
              <DropdownMenuLabel>Move to</DropdownMenuLabel>
              {moves.map((to) => (
                <DropdownMenuItem key={to} onClick={() => onMove(to)}>{compact && to === 'done' ? 'Mark done' : compact && to === 'ready' && (column === 'done' || column === 'failed') ? 'Reopen' : COLUMN_NAMES[to]}</DropdownMenuItem>
              ))}
            </DropdownMenuGroup>
          )}
          {moves.length > 0 && cancelable && <DropdownMenuSeparator />}
          {cancelable && (
            <DropdownMenuGroup>
              <DropdownMenuItem variant="destructive" onClick={() => setAsking(true)}>Call off…</DropdownMenuItem>
            </DropdownMenuGroup>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Call off task #{task.id}?</AlertDialogTitle>
            <AlertDialogDescription>
              {task.claim ? 'An agent holds it now; its claim ends with it. ' : ''}A called-off task can’t be reopened. Its thread stays.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => { setAsking(false); onCancel() }}>Call it off</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
