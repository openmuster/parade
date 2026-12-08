// `node scripts/icon.ts [folder]`: parade's icon as PNGs, from the drawing in lib/mark.ts.
//
// Into the app (committed): app/icon.png, app/apple-icon.png, app/favicon.ico.
// Into [folder] (default ~/scratch/parade-icon): the macOS set.
//
// What Apple asks of a macOS icon now (Human Interface Guidelines, App icons; Icon Composer): a 1024 by
// 1024 square, a full-bleed opaque background layer and foreground layers above it, primary content
// centred, and no mask, shadow or highlight of your own: the system rounds the corners and adds the rest.
// So the master is square, and comes with its two layers apart. The rounded versions here are for where
// nothing masks an icon (a browser tab, a README), and say so in their names.
import { mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { crc32, deflateSync } from 'node:zlib'
import { GRID, GROUND, INK, MARK, MARK_SMALL, squares } from '../lib/mark.ts'

type Rgba = [number, number, number, number]
const hex = (value: string): Rgba => [1, 3, 5].map((at) => parseInt(value.slice(at, at + 2), 16)).concat(255) as Rgba

export type Options = {
  /** Which layers: the whole icon, the ground alone, or the drawing alone on nothing. */
  layer?: 'all' | 'ground' | 'drawing'
  /** Corners rounded off, as a share of the body's side. 0: square, for the system to mask. */
  round?: number
  /** The body's side as a share of the canvas: under 1 leaves a clear margin around it. */
  body?: number
}

/** The icon at one size, as RGBA bytes. The drawing's squares are always whole pixels, so every size is crisp. */
export function render(size: number, options: Options = {}): Buffer {
  const { layer = 'all', round = 0, body = 1 } = options
  const out = Buffer.alloc(size * size * 4)
  const side = Math.round(size * body)
  const off = Math.floor((size - side) / 2)
  const radius = side * round
  const top = hex(GROUND.top)
  const bottom = hex(GROUND.bottom)
  // Under 32 pixels the full drawing can't have whole squares: the small one is used, on its own grid.
  const small = side < GRID
  const drawing = small ? MARK_SMALL : MARK
  const grid = small ? 16 : GRID
  const px = Math.max(1, Math.floor(side / grid))
  const start = off + Math.floor((side - px * drawing.length) / 2)
  const inked = new Map(squares(drawing).map((square) => [`${square.x},${square.y}`, hex(INK[square.ink])]))

  // How much of a pixel is inside the rounded body: sampled 4 by 4, so the corner is smooth.
  const inside = (x: number, y: number): number => {
    if (x < off || y < off || x >= off + side || y >= off + side) return 0
    if (radius === 0) return 1
    let hits = 0
    for (let sy = 0; sy < 4; sy++) {
      for (let sx = 0; sx < 4; sx++) {
        const fx = x - off + (sx + 0.5) / 4
        const fy = y - off + (sy + 0.5) / 4
        const cx = Math.min(Math.max(fx, radius), side - radius)
        const cy = Math.min(Math.max(fy, radius), side - radius)
        if (Math.hypot(fx - cx, fy - cy) <= radius) hits++
      }
    }
    return hits / 16
  }

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const cover = inside(x, y)
      if (cover === 0) continue
      const ink = inked.get(`${Math.floor((x - start) / px)},${Math.floor((y - start) / px)}`)
      const t = (y - off) / Math.max(1, side - 1)
      const ground = top.map((value, index) => Math.round(value + (bottom[index]! - value) * t)) as Rgba
      const colour = layer !== 'ground' && ink && x >= start && y >= start ? ink : layer === 'drawing' ? null : ground
      if (!colour) continue
      out.set([colour[0], colour[1], colour[2], Math.round(255 * cover)], (y * size + x) * 4)
    }
  }
  return out
}

/** RGBA bytes as a PNG file. */
export function png(size: number, pixels: Buffer): Buffer {
  const raw = Buffer.alloc((size * 4 + 1) * size)
  for (let y = 0; y < size; y++) pixels.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4)
  const chunk = (type: string, data: Buffer): Buffer => {
    const body = Buffer.concat([Buffer.from(type), data])
    const out = Buffer.alloc(body.length + 8)
    out.writeUInt32BE(data.length, 0)
    body.copy(out, 4)
    out.writeUInt32BE(crc32(body) >>> 0, body.length + 4)
    return out
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(size, 0)
  head.writeUInt32BE(size, 4)
  head.set([8, 6, 0, 0, 0], 8)
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))])
}

export const icon = (size: number, options?: Options): Buffer => png(size, render(size, options))

/** Several PNGs as one .ico file: the format takes PNGs whole. */
export function ico(sizes: number[], options?: Options): Buffer {
  const files = sizes.map((size) => icon(size, options))
  const head = Buffer.alloc(6 + 16 * files.length)
  head.writeUInt16LE(1, 2)
  head.writeUInt16LE(files.length, 4)
  let at = head.length
  files.forEach((file, index) => {
    const entry = 6 + index * 16
    head.set([sizes[index]! % 256, sizes[index]! % 256, 0, 0], entry)
    head.writeUInt16LE(1, entry + 4)
    head.writeUInt16LE(32, entry + 6)
    head.writeUInt32LE(file.length, entry + 8)
    head.writeUInt32LE(at, entry + 12)
    at += file.length
  })
  return Buffer.concat([head, ...files])
}

/** How round the corners are where parade rounds them itself. An eye-match to a Mac's icons, not Apple's figure: Apple gives none. */
export const ROUND = 0.225

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..')
  const out = process.argv[2] ?? join(homedir(), 'scratch', 'parade-icon')
  const write = (path: string, bytes: Buffer): void => {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, bytes)
    process.stdout.write(`${path}  ${bytes.length} B\n`)
  }
  // The web app. A browser tab masks nothing, so these corners are rounded here; a phone's home screen
  // rounds its own, so that one is square.
  write(join(root, 'app', 'icon.png'), icon(256, { round: ROUND }))
  write(join(root, 'app', 'favicon.ico'), ico([16, 32, 48], { round: ROUND }))
  write(join(root, 'app', 'apple-icon.png'), icon(180))

  // macOS, as the guidelines ask: square, for the system to mask, and its layers apart for Icon Composer.
  write(join(out, 'macos', 'parade-1024.png'), icon(1024))
  write(join(out, 'macos', 'layers', '1-ground.png'), icon(1024, { layer: 'ground' }))
  write(join(out, 'macos', 'layers', '2-drawing.png'), icon(1024, { layer: 'drawing' }))
  // The sizes a Mac shows an icon at, 1x and 2x, square.
  for (const [points, scale] of [[16, 1], [16, 2], [32, 1], [32, 2], [128, 1], [128, 2], [256, 1], [256, 2], [512, 1], [512, 2]] as const) {
    write(join(out, 'macos', 'parade.iconset', `icon_${points}x${points}${scale === 2 ? '@2x' : ''}.png`), icon(points * scale))
  }
  // Already rounded, for where nothing masks it.
  for (const size of [1024, 512, 256, 128, 64, 32, 16]) write(join(out, 'rounded', `parade-rounded-${size}.png`), icon(size, { round: ROUND }))
}
