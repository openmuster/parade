// What an agent's activity is, and what the page makes of it. No file access here: the page's own scripts
// use this, and lib/activity.ts (which reads and writes the files) is for the server and the wake.

/** One thing that happened in a wake. `at` is when, in milliseconds. */
export type Activity =
  /** `pid` is the wake's own process: if it is gone and nothing said `done`, the wake was killed. */
  | { kind: 'start'; at: number; resumed: boolean; pid?: number }
  /** The agent began a new message: what it was writing before is finished. */
  | { kind: 'turn'; at: number }
  | { kind: 'text'; at: number; text: string }
  | { kind: 'tool'; at: number; name: string; what: string }
  | { kind: 'tool-done'; at: number; ok: boolean }
  | { kind: 'done'; at: number; ok: boolean }

/** What the page shows for one agent on one thread, worked out from its activity so far. */
export type Working = { profile: string; since: number; resumed: boolean; text: string; steps: { name: string; what: string; state: 'running' | 'ok' | 'failed' }[] }

/** Adds one line of activity to what is shown. `done` clears it: the reply is on the board by then. */
export function show(now: Working | null, profile: string, activity: Activity): Working | null {
  if (activity.kind === 'start') return { profile, since: activity.at, resumed: activity.resumed, text: '', steps: [] }
  if (activity.kind === 'done' || now === null) return null
  switch (activity.kind) {
    case 'turn':
      return { ...now, text: '' }
    case 'text':
      return { ...now, text: now.text + activity.text }
    case 'tool':
      return { ...now, steps: [...now.steps, { name: activity.name, what: activity.what, state: 'running' }] }
    case 'tool-done': {
      const at = now.steps.findIndex((step) => step.state === 'running')
      return at === -1 ? now : { ...now, steps: now.steps.map((step, index) => (index === at ? { ...step, state: activity.ok ? 'ok' : 'failed' } : step)) }
    }
  }
}

