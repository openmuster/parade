import { expect, it } from 'vitest'
import { themes } from '../lib/themes'

function luminance(hex: string) {
  const linear = (offset: number) => {
    const v = parseInt(hex.slice(offset, offset + 2), 16) / 255
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * linear(1) + 0.7152 * linear(3) + 0.0722 * linear(5)
}

it.each(themes)('$name keeps text readable on the main surfaces', ({ colors }) => {
  for (const bg of ['bg', 'pane', 'sidebar', 'raised'] as const) {
    for (const fg of ['text', 'text-secondary', 'success', 'warning', 'danger', 'info'] as const) {
      const a = luminance(colors[bg]) + 0.05
      const b = luminance(colors[fg]) + 0.05
      expect(Math.max(a, b) / Math.min(a, b), fg + ' on ' + bg).toBeGreaterThanOrEqual(4.5)
    }
  }
})

it('keeps Muster Black controls above the canvas and readable when selected', () => {
  const { colors } = themes.find(theme => theme.id === 'muster-black')!
  const levels = [colors.bg, colors.pane, colors.control, colors.hover, colors.selected].map(luminance)
  expect(levels.every((level, i) => level > (levels[i - 1] ?? 0))).toBe(true)
  expect((luminance(colors['text-secondary']) + 0.05) / (luminance(colors.selected) + 0.05)).toBeGreaterThanOrEqual(4.5)
})
