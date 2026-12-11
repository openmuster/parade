// How long ago, in a few characters: "now", "5m", "3h", "2d", "1w", "4mo", "2y". The counting is Keystone's
// (useRelativeTime): whole units, rounded down, moving on to weeks, months and years, on one shared timer.

import type { RelativeTimeSnapshot } from '@keystoneui/react/relative-time'

const UNITS = { minute: 'm', hour: 'h', day: 'd', week: 'w', month: 'mo', year: 'y' } as const

/** `time` as a few characters; empty while it is pending. A time ahead of this clock, as a skewed one gives, is "now". */
export function short(time: RelativeTimeSnapshot): string {
  if (time.isPending) return ''
  if (time.unit === 'second' || time.value >= 0) return 'now'
  return `${-time.value}${UNITS[time.unit]}`
}
