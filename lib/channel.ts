// A channel's name as the board takes one, checked the same way on the page (to say what's wrong while it is
// typed) and in lib/act.ts (to refuse it before the board sees it). The rules are muster's own.

/** One part of a path: starts with a lowercase letter or a digit, then those, `_`, `.` or `-`. */
const SEGMENT = /^[a-z0-9][a-z0-9_.-]*$/
/** muster's own limit on a path. */
export const PATH_MAX = 2048

/** The path a channel is kept under (`db/storage`), or null when the board would refuse it. A leading `#` is how people write one. */
export function channelPath(input: string): string | null {
  const path = input.startsWith('#') ? input.slice(1) : input
  return path.length > 0 && path.length <= PATH_MAX && path.split('/').every((segment) => SEGMENT.test(segment)) ? path : null
}
