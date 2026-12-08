import { describe, expect, it } from 'vitest'
import { picturesOf, stepPicture } from '../lib/viewer.ts'

// The viewer a message's picture opens in: which files it shows, and where a key takes it.
describe('the picture viewer', () => {
  it('shows a message\'s pictures in the order they were attached, and leaves every other file a download', () => {
    const files = [
      { id: 'a', type: 'image/png' },
      { id: 'b', type: 'application/pdf' },
      { id: 'c', type: 'image/jpeg' },
      { id: 'd', type: 'image/svg+xml' },
      { id: 'e', type: 'text/html' },
      { id: 'f', type: 'image/webp' },
    ]
    expect(picturesOf(files).map((file) => file.id)).toEqual(['a', 'c', 'f'])
    expect(picturesOf([])).toEqual([])
  })

  it('moves one picture with the arrows and stops at the ends', () => {
    expect(stepPicture(0, 'ArrowRight', 3)).toBe(1)
    expect(stepPicture(2, 'ArrowRight', 3)).toBe(2)
    expect(stepPicture(1, 'ArrowLeft', 3)).toBe(0)
    expect(stepPicture(0, 'ArrowLeft', 3)).toBe(0)
    expect(stepPicture(1, 'Home', 3)).toBe(0)
    expect(stepPicture(0, 'End', 3)).toBe(2)
  })

  it('takes no key with one picture, nor any other key', () => {
    expect(stepPicture(0, 'ArrowRight', 1)).toBeNull()
    expect(stepPicture(0, 'Enter', 3)).toBeNull()
    expect(stepPicture(0, 'Escape', 3)).toBeNull()
  })
})
