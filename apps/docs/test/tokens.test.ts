import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { DARK, SHAPE, TOKENS_CSS } from '../lib/tokens'

const CSS = readFileSync(new URL('../app/global.css', import.meta.url), 'utf8')
const SHARED: Record<string, string> = { ...DARK, ...SHAPE }
/** The site's names for a token, where they aren't `--parade-<name>`. */
const ALIASES: Record<string, string> = { 'ease-parade-out': 'ease-out' }

/** Every custom property a stylesheet declares, comments left out. */
const declared = (css: string) => [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/--([\w-]+)\s*:\s*([^;}]+)/g)].map(([, name, value]) => [name!, value!.trim()] as const)
const token = (name: string) => ALIASES[name] ?? (name.startsWith('parade-') && name.slice(7) in SHARED ? name.slice(7) : null)

describe("the docs site's tokens", () => {
  it('are declared once: the stylesheet only points at them, never sets one again', () => {
    const again = declared(CSS).flatMap(([name, value]) => {
      const named = token(name)
      const points = /^var\(--([\w-]+)\)$/.exec(value)?.[1]
      return named && !(points && token(points) === named) ? [`--${name}: ${value}`] : []
    })
    expect(again).toEqual([])
  })

  it('declares every token in the head', () => {
    expect(declared(TOKENS_CSS).map(([name]) => token(name)).sort()).toEqual(Object.keys(SHARED).sort())
  })

  it('writes a time or a curve only as a token, never in a rule', () => {
    const rules = CSS.replace(/\/\*[\s\S]*?\*\//g, '').replace(/--[\w-]+\s*:[^;}]+/g, '')
    expect(rules.match(/\b\d+m?s\b|cubic-bezier\([^)]*\)/g) ?? []).toEqual([])
  })
})
