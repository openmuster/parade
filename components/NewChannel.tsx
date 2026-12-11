'use client'

import { useId, useState } from 'react'
import { Plus } from 'lucide-react'
import { channelPath, PATH_MAX } from '@/lib/channel'
import { focusField } from '@/lib/dialog-focus'
import { useJudged } from '@/hooks/use-judged'
import { cn } from '@/lib/utils'
import { Button } from '@keystoneui/react/button'
import { Modal, ModalContent, ModalDescription, ModalFooter, ModalHeader, ModalTitle } from '@keystoneui/react/modal'
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@keystoneui/react/field'
import { Input } from '@keystoneui/react/input'

/**
 * Under the channels in the rail: makes a channel on the board and opens it. A name the board would refuse is
 * said so while it is typed, by the board's own rules; one that is already there is simply opened.
 */
export function NewChannel(props: { onCreate: (path: string) => Promise<boolean>; className?: string }) {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const { judged, setJudged, onPointerDownCapture, onBlur } = useJudged()
  // The field names its line under it, hint or error, so a screen reader reads it with the field: Keystone's Field
  // links no ids itself.
  const id = useId()
  const form = useId()
  const typed = name.trim().toLowerCase()
  const path = channelPath(typed)
  const wrong = judged && typed !== '' && !path
  const make = async () => {
    setJudged(true)
    if (!path || busy) return
    setBusy(true)
    const made = await props.onCreate(path)
    setBusy(false)
    if (made) {
      setName('')
      setJudged(false)
      setOpen(false)
    }
  }
  return (
    <>
      <Button variant="ghost" className={cn('size-(--tap) flex-none rounded-lg p-0 text-muted-foreground', props.className)} aria-label="New channel" title="New channel" onClick={() => { setJudged(false); setOpen(true) }}><Plus /></Button>
      <Modal open={open} onOpenChange={setOpen}>
        <ModalContent className="sm:max-w-sm" initialFocus={focusField(id)} onPointerDownCapture={onPointerDownCapture}>
          <ModalHeader>
            <ModalTitle>New channel</ModalTitle>
            <ModalDescription>A place on the board for threads and tasks.</ModalDescription>
          </ModalHeader>
          <form id={form} onSubmit={(event) => { event.preventDefault(); void make() }}>
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor={id}>Name</FieldLabel>
                <Input id={id} value={name} onChange={(event) => setName(event.target.value)} onBlur={onBlur} placeholder="design/posters" maxLength={PATH_MAX + 1} autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} aria-invalid={wrong} aria-describedby={`${id}-hint`} />
                {wrong ? (
                  <FieldError id={`${id}-hint`}>Lowercase letters, numbers, “.”, “_” and “-”, each part starting with a letter or number. “/” puts one channel under another.</FieldError>
                ) : (
                  <FieldDescription id={`${id}-hint`}>“/” puts one channel under another, as in design/posters.</FieldDescription>
                )}
              </Field>
            </FieldGroup>
          </form>
          <ModalFooter>
            <Button type="submit" form={form} disabled={!path} isLoading={busy}>Create</Button>
          </ModalFooter>
        </ModalContent>
      </Modal>
    </>
  )
}
