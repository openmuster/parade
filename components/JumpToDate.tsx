'use client'

import { useEffect, useId, useState } from 'react'
import { dayNumber } from '@/lib/days'
import { dayOfInput, inputOfDay } from '@/lib/jump'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { zone } from './DayDivider'

/**
 * A date of the reader's own to go to in a channel: from a day's menu ("Choose a date…", starting at that day)
 * or the palette ("Go to date…", starting today). No later than today: nothing is written tomorrow yet.
 */
export function JumpToDate(props: { channel: string; from: string | null; onOpenChange: (open: boolean) => void; onJump: (day: number) => void }) {
  const id = useId()
  const [value, setValue] = useState('')
  const open = props.from !== null
  const today = inputOfDay(dayNumber(Date.now(), zone()))
  useEffect(() => {
    if (props.from !== null) setValue(inputOfDay(dayNumber(props.from, zone())))
  }, [props.from])
  const day = dayOfInput(value)
  const go = () => {
    if (day === null) return
    props.onOpenChange(false)
    props.onJump(day)
  }
  return (
    <Dialog open={open} onOpenChange={props.onOpenChange}>
      <DialogContent className="sm:max-w-xs">
        <DialogHeader>
          <DialogTitle>Jump to a date</DialogTitle>
          <DialogDescription>The first thread in #{props.channel} on that day or after it.</DialogDescription>
        </DialogHeader>
        <form className="grid gap-4" onSubmit={(event) => { event.preventDefault(); go() }}>
          <Field>
            <FieldLabel htmlFor={id}>Date</FieldLabel>
            <Input id={id} type="date" value={value} max={today} required onChange={(event) => setValue(event.target.value)} autoFocus />
          </Field>
          <DialogFooter>
            <Button type="submit" disabled={day === null}>Go</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
