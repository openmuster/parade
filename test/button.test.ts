import { describe, expect, it } from 'vitest'
import { buttonVariants as keystone } from '@keystoneui/react/button'
import { cn } from '@keystoneui/react/utils'
import { buttonVariants } from '@/components/parade/button'

describe("parade's button looks", () => {
  it('is Keystone’s own button when no tone or shape is asked for', () => {
    expect(buttonVariants({ variant: 'ghost', size: 'icon-sm' })).toBe(cn(keystone({ variant: 'ghost', size: 'icon-sm' })))
  })

  it('a quiet button is muted until it is hovered, pressed or open', () => {
    const quiet = buttonVariants({ variant: 'outline', size: 'xs', tone: 'quiet' }).split(' ')
    expect(quiet).toContain('text-muted-foreground')
    expect(quiet).not.toContain('text-foreground')
    expect(quiet).toEqual(expect.arrayContaining(['hover:text-foreground', 'aria-pressed:text-foreground', 'aria-expanded:text-foreground']))
  })

  it('a pill is round, over the radius Keystone gives its size', () => {
    const pill = buttonVariants({ variant: 'outline', size: 'xs', shape: 'pill' }).split(' ')
    expect(pill).toContain('rounded-full')
    expect(pill).not.toContain('rounded-sm')
    expect(pill).not.toContain('rounded-md')
  })
})
