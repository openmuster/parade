'use client'

import { useEffect, useId, useState } from 'react'
import { dayNumber } from '@/lib/days'
import { dayOfInput, inputOfDay } from '@/lib/jump'
import { focusField } from '@/lib/dialog-focus'
import { Button } from '@keystoneui/react/button'
import { Modal, ModalContent, ModalDescription, ModalFooter, ModalHeader, ModalTitle } from '@keystoneui/react/modal'
import { Field, FieldLabel } from '@keystoneui/react/field'
import { Input } from '@keystoneui/react/input'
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
    <Modal open={open} onOpenChange={props.onOpenChange}>
      <ModalContent className="sm:max-w-xs" initialFocus={focusField(id)}>
        <ModalHeader>
          <ModalTitle>Jump to a date</ModalTitle>
          <ModalDescription>The first thread in #{props.channel} on that day or after it.</ModalDescription>
        </ModalHeader>
        <form className="grid gap-4" onSubmit={(event) => { event.preventDefault(); go() }}>
          <Field>
            <FieldLabel htmlFor={id}>Date</FieldLabel>
            <Input id={id} type="date" value={value} max={today} required onChange={(event) => setValue(event.target.value)} />
          </Field>
          <ModalFooter>
            <Button type="submit" disabled={day === null}>Go</Button>
          </ModalFooter>
        </form>
      </ModalContent>
    </Modal>
  )
}
