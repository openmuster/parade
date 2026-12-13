'use client'

import { cva } from 'class-variance-authority'
import { Button as KeystoneButton, buttonVariants as keystoneButtonVariants } from '@keystoneui/react/button'
import { cn, mergeClassName } from '@keystoneui/react/utils'
import type { ComponentProps } from 'react'

/**
 * The two looks parade adds to Keystone's Button, which has neither. A quiet button is chrome beside the content
 * (a pane's close, the composer's attach, a thread's Follow): muted until it is hovered, pressed or open. A pill
 * is a button that sits among the round chips under a message (Save and Cancel on an edit, Send as a reply).
 * Neither is for the one thing a view asks you to do: that is Keystone's own default.
 */
const looks = cva('', {
  variants: {
    tone: {
      default: '',
      quiet: 'text-muted-foreground hover:text-foreground aria-pressed:text-foreground aria-expanded:text-foreground',
    },
    shape: {
      default: '',
      pill: 'rounded-full',
    },
  },
})

type Looks = { tone?: 'default' | 'quiet'; shape?: 'default' | 'pill' }

/** Keystone's classes for a button, with parade's tone and shape: for a link that looks like one. */
export function buttonVariants({ tone, shape, ...rest }: Parameters<typeof keystoneButtonVariants>[0] & Looks = {}): string {
  return cn(keystoneButtonVariants(rest), looks({ tone, shape }))
}

/**
 * Default actions and confirmations are 32px. Use sm and icon-sm for compact
 * toolbars (28px). Both grow to 44px for touch through the control tokens.
 */
export function Button({ tone, shape, className, ...props }: ComponentProps<typeof KeystoneButton> & Looks) {
  return <KeystoneButton className={mergeClassName(looks({ tone, shape }), className)} {...props} />
}
