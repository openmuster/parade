'use client'

import { useState } from 'react'
import { Check } from 'lucide-react'
import { findTheme, themeCookie, themes, themeStyle, type Theme } from '@/lib/themes'

export function ThemePicker({ initial }: { initial: string }) {
  const [selected, setSelected] = useState(initial)
  function select(theme: Theme) {
    const root = document.documentElement
    for (const key of Object.keys(themeStyle(findTheme(selected)))) root.style.removeProperty(key)
    for (const [key, value] of Object.entries(themeStyle(theme))) {
      if (key.startsWith('--')) root.style.setProperty(key, String(value))
    }
    root.style.colorScheme = theme.appearance
    root.classList.toggle('dark', theme.appearance === 'dark')
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme.colors.bg)
    document.cookie = `${themeCookie}=${theme.id}; Path=/; Max-Age=31536000; SameSite=Lax`
    setSelected(theme.id)
  }

  return <div className="space-y-8">
    {['dark', 'light'].map(mode => <fieldset key={mode} className="min-w-0">
      <legend className="mb-3 text-sm font-medium">{mode === 'dark' ? 'Dark themes' : 'Light themes'}</legend>
      <div className="grid grid-cols-2 gap-x-3 gap-y-4 sm:grid-cols-3 lg:grid-cols-5">
        {themes.filter(theme => theme.appearance === mode).map(theme => <label key={theme.id} className="relative min-w-0 cursor-pointer">
          <input type="radio" name="theme" value={theme.id} checked={selected === theme.id} onChange={() => select(theme)} className="peer sr-only" />
          <span aria-hidden className="block rounded-xl border p-3 peer-checked:ring-2 peer-checked:ring-ring peer-focus-visible:outline-2 peer-focus-visible:outline-offset-4" style={{ backgroundColor: theme.colors.bg, color: theme.colors.text }}>
            <span className="flex items-center justify-between">
              <span className="text-xl font-medium">Aa</span>
              <span className="rounded px-2 py-1 font-mono text-xs" style={{ backgroundColor: theme.colors.raised, color: theme.colors.accent }}>~/</span>
            </span>
            <span className="mt-3 flex">{theme.ansi.slice(0, 8).map((color, i) => <span key={i} className="aspect-square max-w-3 flex-1 rounded-full sm:max-w-3.5" style={{ backgroundColor: color }} />)}</span>
          </span>
          <span className="mt-2 flex items-center justify-between gap-1 px-1 text-sm">
            <span className="truncate" title={theme.name}>{theme.name}</span>
            <Check size={15} aria-hidden className={selected === theme.id ? 'shrink-0' : 'invisible shrink-0'} />
          </span>
        </label>)}
      </div>
    </fieldset>)}
  </div>
}
