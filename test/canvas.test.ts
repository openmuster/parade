import { describe, expect, it } from 'vitest'
import { wheelFactor, wheelPixels, zoomAt } from '../lib/canvas.ts'

// The canvas in the pane: zooming keeps what is under the pointer where it is.
describe('zooming the canvas', () => {
  it('keeps the point under the pointer still', () => {
    const view = { x: 24, y: 24, zoom: 1 }
    const at = { x: 300, y: 200 }
    const next = zoomAt(view, 2, at)
    expect(next.zoom).toBe(2)
    // The canvas point under the pointer before, (at - offset) / zoom, is under it after.
    expect((at.x - next.x) / next.zoom).toBeCloseTo((at.x - view.x) / view.zoom)
    expect((at.y - next.y) / next.zoom).toBeCloseTo((at.y - view.y) / view.zoom)
  })

  it('stops at its limits, and then moves nothing', () => {
    const view = { x: 10, y: 10, zoom: 2.5 }
    expect(zoomAt(view, 1.5, { x: 100, y: 100 })).toEqual(view)
    expect(zoomAt({ x: 0, y: 0, zoom: 0.3 }, 0.5, { x: 50, y: 50 }).zoom).toBe(0.3)
  })

  it('zooms by how far a wheel or a pinch moved, not one step a tick', () => {
    expect(wheelFactor(-10)).toBeGreaterThan(1)
    expect(wheelFactor(10)).toBeLessThan(1)
    // A trackpad pinch sends many small deltas; a mouse wheel a few big ones, held to the same step.
    expect(wheelFactor(1)).toBeLessThan(wheelFactor(-1))
    expect(wheelFactor(400)).toBeCloseTo(wheelFactor(10))
  })
})

describe('panning the canvas with the wheel', () => {
  it('counts a wheel in lines or pages as pixels', () => {
    expect(wheelPixels(3, 0, 600)).toBe(3)
    expect(wheelPixels(3, 1, 600)).toBe(48)
    expect(wheelPixels(1, 2, 600)).toBe(600)
  })
})
