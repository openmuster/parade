import { describe, expect, it } from 'vitest'
import { GRID, INK, MARK, MARK_SMALL, squares } from '../lib/mark.ts'
import { ico, icon, render, ROUND } from '../scripts/icon.ts'

const at = (pixels: Buffer, size: number, x: number, y: number): number[] => [...pixels.subarray((y * size + x) * 4, (y * size + x) * 4 + 4)]

describe('the mark', () => {
  it('is a square drawing in known inks, with room around it on the icon\'s grid', () => {
    for (const drawing of [MARK, MARK_SMALL]) {
      expect(drawing.every((row) => row.length === drawing.length)).toBe(true)
      expect(drawing.join('').replace(/\./g, '').split('').every((char) => char in INK)).toBe(true)
    }
    // Primary content stays centred, clear of where a system rounds the corners.
    expect((GRID - MARK.length) / 2).toBeGreaterThanOrEqual(6)
  })
})

describe('the icon', () => {
  it('is square, opaque to every corner, for a system that masks it itself', () => {
    const pixels = render(1024)
    for (const [x, y] of [[0, 0], [1023, 0], [0, 1023], [1023, 1023]] as const) expect(at(pixels, 1024, x, y)[3]).toBe(255)
  })
  it('draws each square of the mark as whole pixels at every size, so nothing is blurred', () => {
    for (const size of [32, 64, 128, 180, 256, 512, 1024]) {
      const pixels = render(size)
      const px = Math.floor(size / GRID)
      const start = Math.floor((size - px * MARK.length) / 2)
      const colours = new Set<string>()
      for (const square of squares()) {
        const first = at(pixels, size, start + square.x * px, start + square.y * px).join()
        expect(at(pixels, size, start + square.x * px + px - 1, start + square.y * px + px - 1).join()).toBe(first)
        colours.add(first)
      }
      expect(colours.size).toBe(new Set(squares().map((square) => square.ink)).size)
    }
  })
  it('keeps its layers apart: a ground with no drawing, and a drawing on nothing', () => {
    const ground = render(64, { layer: 'ground' })
    const drawing = render(64, { layer: 'drawing' })
    expect(at(drawing, 64, 0, 0)[3]).toBe(0)
    const filled = squares()[0]!
    const x = 12 + filled.x * 2
    const y = 12 + filled.y * 2
    expect(at(drawing, 64, x, y)[3]).toBe(255)
    expect(at(ground, 64, x, y).join()).not.toBe(at(drawing, 64, x, y).join())
  })
  it('rounds its own corners only where asked', () => {
    const pixels = render(256, { round: ROUND })
    expect(at(pixels, 256, 0, 0)[3]).toBe(0)
    expect(at(pixels, 256, 128, 128)[3]).toBe(255)
  })
  it('is a PNG, and an .ico of PNGs', () => {
    expect([...icon(32).subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    const file = ico([16, 32])
    expect(file.readUInt16LE(2)).toBe(1)
    expect(file.readUInt16LE(4)).toBe(2)
    const offset = file.readUInt32LE(6 + 12)
    expect([...file.subarray(offset, offset + 4)]).toEqual([0x89, 0x50, 0x4e, 0x47])
  })
})
