import type { CSSProperties } from 'react'
import rex from './rex-themes.json'

export const themeCookie = 'parade-theme'
export type Theme = (typeof rex)[number]
const merino = rex.find(theme => theme.id === 'merino-dark')!

// Keep the Muster neutral palette, with separate depths for canvas, panels and controls.
const black: Theme = {
  ...merino, id: 'muster-black', name: 'Muster Black',
  colors: {
    ...merino.colors, bg: '#0c0c0c', pane: '#101010', sidebar: '#101010', raised: '#1b1b1b',
    text: '#ededed', 'text-secondary': '#a1a1a1', border: '#303030', 'border-strong': '#454545',
    accent: '#ededed', 'accent-solid': '#ededed', 'accent-on-solid': '#000000',
    control: '#191919', hover: '#292929', selected: '#353535',
  },
}

export const themes = [black, ...rex]
export const findTheme = (id?: string) => themes.find(theme => theme.id === id) ?? black

export function themeStyle(theme: Theme): CSSProperties {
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
