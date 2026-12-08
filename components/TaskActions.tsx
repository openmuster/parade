'use client'

import { useState } from 'react'
import { ChevronDown } from 'lucide-react'
import type { Task } from '@openmuster/muster'
import { canMove, type Column, COLUMN_NAMES, columnOf, COLUMNS } from '@/lib/columns'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'

const OPEN = new Set<Task['state']>(['waiting', 'ready', 'claimed', 'blocked'])

/**
 * What the person can do with the task a thread is: the moves the board allows, the same as dragging its card,
 * and calling it off. Calling off is for good, so it asks first.
 */
export function TaskActions({ task, me, onMove, onCancel }: { task: Task; me: string; onMove: (to: Column) => void; onCancel: () => void }) {
  const [asking, setAsking] = useState(false)
  const column = columnOf(task)
  const moves = COLUMNS.filter((to) => canMove(task, to, me))
  const cancelable = OPEN.has(task.state) && task.owner.principal === me
  if (moves.length === 0 && !cancelable) return null
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="outline" size="sm" className="rounded-full" />}>
          {column ? COLUMN_NAMES[column] : 'Called off'} <ChevronDown data-icon="inline-end" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-48">
          {moves.length > 0 && (
            <DropdownMenuGroup>
              <DropdownMenuLabel>Move to</DropdownMenuLabel>
              {moves.map((to) => (
                <DropdownMenuItem key={to} value={to} onSelect={() => onMove(to)}>{COLUMN_NAMES[to]}</DropdownMenuItem>
              ))}
            </DropdownMenuGroup>
          )}
          {moves.length > 0 && cancelable && <DropdownMenuSeparator />}
          {cancelable && (
            <DropdownMenuGroup>
              <DropdownMenuItem value="cancel" variant="destructive" onSelect={() => setAsking(true)}>Call off…</DropdownMenuItem>
            </DropdownMenuGroup>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Call off task #{task.id}?</AlertDialogTitle>
            <AlertDialogDescription>
              {task.claim ? 'An agent holds it now; its claim ends with it. ' : ''}A called-off task can't be reopened. Its thread stays.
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
