/** The pictures the page shows in place, told by their first bytes: a file's stored type is its writer's word. */
export type Picture = 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp'

const starts = (bytes: Uint8Array, at: number, ...want: number[]): boolean => want.every((byte, index) => bytes[at + index] === byte)

/** What kind of picture these bytes are, or null: anything else (HTML, SVG, a script) is never shown in place. */
export function pictureType(bytes: Uint8Array): Picture | null {
  if (starts(bytes, 0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image/png'
  if (starts(bytes, 0, 0xff, 0xd8, 0xff)) return 'image/jpeg'
  if (starts(bytes, 0, 0x47, 0x49, 0x46, 0x38) && (bytes[4] === 0x37 || bytes[4] === 0x39) && bytes[5] === 0x61) return 'image/gif'
  if (starts(bytes, 0, 0x52, 0x49, 0x46, 0x46) && starts(bytes, 8, 0x57, 0x45, 0x42, 0x50)) return 'image/webp'
  return null
}

/** Whether the page should try to show an attachment as a picture. The server still decides by its bytes. */
export const looksLikePicture = (type: string): boolean => ['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(type)

export const FILE_MAX = 25 * 1024 * 1024
export const FILES_PER_MESSAGE = 10

/**
 * The headers a stored file is served with. A picture is shown in place; anything else is a download, so a
 * page or a script someone attached never runs on parade's own address. Either way the browser is told not
 * to guess a type, and a file that did get opened may load and run nothing.
 */
export function fileHeaders(name: string, bytes: Uint8Array): Record<string, string> {
  const picture = pictureType(bytes)
  const safe = name.replace(/[^\w.\- ]/g, '_')
  return {
    'content-type': picture ?? 'application/octet-stream',
    'content-disposition': `${picture ? 'inline' : 'attachment'}; filename="${safe}"; filename*=UTF-8''${encodeURIComponent(name)}`,
    'x-content-type-options': 'nosniff',
    'content-security-policy': "default-src 'none'; sandbox",
    'cache-control': 'private, max-age=31536000, immutable',
  }
}
