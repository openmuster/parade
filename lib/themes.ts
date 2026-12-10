import type { CSSProperties } from 'react'
import rex from './rex-themes.json'

export const themeCookie = 'parade-theme'
export type Theme = (typeof rex)[number]
const merino = rex.find(theme => theme.id === 'merino-dark')!

// Muster's canvas, ink, secondary text and dividers come from its swarm template.
const black: Theme = {
  ...merino, id: 'muster-black', name: 'Muster Black',
  colors: {
    ...merino.colors, bg: '#000000', pane: '#000000', sidebar: '#000000', raised: '#141414',
    text: '#ededed', 'text-secondary': '#8a8a8a', border: '#2a2a2a', 'border-strong': '#3a3a3a',
    accent: '#ededed', 'accent-solid': '#ededed', 'accent-on-solid': '#000000',
    control: '#141414', hover: '#202020', selected: '#2a2a2a',
  },
}

const parade: Theme = {
  ...merino, id: 'parade', name: 'Parade',
  colors: { ...merino.colors, bg: '#09090b', raised: '#27272a', text: '#fafafa', accent: '#e4e4e7' },
  ansi: ['#27272a', '#fb7185', '#4ade80', '#fbbf24', '#60a5fa', '#c084fc', '#22d3ee', '#e4e4e7'],
}

export const themes = [parade, black, ...rex]
export const findTheme = (id?: string) => themes.find(theme => theme.id === id) ?? parade

export function themeStyle(theme: Theme): CSSProperties {
  if (theme.id === parade.id) return { colorScheme: 'dark' }
  const c = theme.colors
  return {
    colorScheme: theme.appearance,
    '--background': c.bg, '--panel': c.pane, '--sidebar': c.sidebar,
    '--card': c.pane, '--popover': c.raised, '--raise': c.raised, '--muted': c.raised,
    '--foreground': c.text, '--card-foreground': c.text, '--popover-foreground': c.text,
    '--secondary-foreground': c.text, '--accent-foreground': c.text, '--person': c.text,
    '--muted-foreground': c['text-secondary'], '--faint': c['text-secondary'],
    '--primary': c['accent-solid'], '--primary-foreground': c['accent-on-solid'], '--ring': c.accent,
    '--secondary': c.raised, '--secondary-hover': c.hover, '--hover': c.hover, '--accent': c.selected,
    '--input-bg': c.control, '--input': c.border, '--border-muted': c.border, '--border': c.border,
    '--popup-ring': c.border, '--line-strong': c['border-strong'],
    '--success': c.success, '--success-text': c.success, '--success-foreground': c['success-on-solid'],
    '--warning': c.warning, '--warning-text': c.warning, '--warning-foreground': c['warning-on-solid'],
    '--info': c.info, '--info-foreground': c['info-on-solid'],
    '--destructive': c.danger, '--destructive-foreground': c['danger-on-solid'],
    '--chart-1': theme.ansi[4], '--chart-2': theme.ansi[2], '--chart-3': theme.ansi[1],
    '--chart-4': theme.ansi[5], '--chart-5': theme.ansi[3],
    '--skeleton-shimmer': c.hover,
  } as CSSProperties
}
