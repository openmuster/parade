// What the picture viewer shows: a message's pictures, one at a time. Pure, so its tests need no page.
import { looksLikePicture } from './files.ts'

/** A message's files that are shown as pictures, in the order they were attached. Anything else stays a download. */
export const picturesOf = <File extends { type: string }>(files: readonly File[]): File[] => files.filter((file) => looksLikePicture(file.type))

/**
 * Which picture a key moves the viewer to, or null for a key it doesn't take. The arrows go one picture
 * either way and stop at the ends rather than wrapping, Home and End go to the first and the last.
 */
export function stepPicture(at: number, key: string, count: number): number | null {
  if (count < 2) return null
  const last = count - 1
  switch (key) {
    case 'ArrowRight':
      return Math.min(last, at + 1)
    case 'ArrowLeft':
      return Math.max(0, at - 1)
    case 'Home':
      return 0
    case 'End':
      return last
    default:
      return null
  }
}
