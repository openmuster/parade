import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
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

/** Every `.tsx` under `dir`, but not parade's own parts or the parts copied from Keystone's docs. */
const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.tsx'))
    .map((entry) => join(entry.parentPath, entry.name))
    .filter((file) => !/components\/(parade|kit)\//.test(file))

/** Each `<Button …>` opening tag in `source`, read to the `>` that closes it, past any `=>` in a `{…}`. */
function buttonTags(source: string): string[] {
  const tags: string[] = []
  for (const match of source.matchAll(/<Button\b/g)) {
    let depth = 0
    let at = match.index
    while (at < source.length && !(depth === 0 && source[at] === '>')) {
      if (source[at] === '{') depth++
      else if (source[at] === '}') depth--
      at++
    }
    tags.push(source.slice(match.index, at + 1))
  }
  return tags
}

describe('a button is restyled by its tone and shape, not by classes', () => {
  const files = [...sources('components'), ...sources('app')]
  const restyled = /\b(text-muted-foreground|rounded-full)\b/

  it('finds the buttons it checks', () => {
    expect(files.flatMap((file) => buttonTags(readFileSync(file, 'utf8'))).length).toBeGreaterThan(40)
  })

  it.each(files)('%s', (file) => {
    const source = readFileSync(file, 'utf8')
    const looks = [
      ...buttonTags(source),
      ...[...source.matchAll(/cn\(buttonVariants\([^)]*\)[^)]*\)/g)].map((match) => match[0]),
    ]
    expect(looks.filter((look) => restyled.test(look))).toEqual([])
  })
})
