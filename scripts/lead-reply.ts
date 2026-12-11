// Lead's one way to post: `lead-reply <thread>` posts the file `reply.md` in the folder it runs in (lead's own), and
// nothing else. A worker's words can wake lead, so lead never holds `mu reply`, which takes `--file <any path>` (an
// SSH key, say) or text built by the shell (`"$(cat …)"`): either would post a file of the owner's into a thread the
// worker reads. This reads `reply.md` itself, never through a link, and hands `mu reply <thread> -` the text on stdin.
//
//   lead-reply <thread>            (bin/lead-reply, on an agent's PATH: lib/wake.ts)
import { spawnSync } from 'node:child_process'
import { closeSync, constants, fstatSync, openSync, readFileSync, realpathSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
export const REPLY_FILE = 'reply.md'
/** More than any decision block needs; muster caps a message too. */
const MAX_BYTES = 64 * 1024

type Env = Record<string, string | undefined>

/** The reply's text, or why there is none to send. Only `reply.md` in `cwd` itself: a link, a folder or a big file is refused. */
export function replyText(cwd: string): { text: string } | { refused: string } {
  const folder = realpathSync(cwd)
  let fd: number
  try {
    // O_NOFOLLOW: a reply.md that is a link fails here, whatever it points at, and nothing can swap it in after a look.
    fd = openSync(join(folder, REPLY_FILE), constants.O_RDONLY | constants.O_NOFOLLOW)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    return { refused: code === 'ELOOP' ? `${REPLY_FILE} is a link: write the reply into the file itself` : `no ${REPLY_FILE} in this folder (${code ?? 'unreadable'})` }
  }
  try {
    const stat = fstatSync(fd)
    if (!stat.isFile()) return { refused: `${REPLY_FILE} isn't a file` }
    if (stat.size > MAX_BYTES) return { refused: `${REPLY_FILE} is over ${MAX_BYTES} bytes` }
    return { text: readFileSync(fd, 'utf8') }
  } finally {
    closeSync(fd)
  }
}

/** Checks the words, reads reply.md and runs `mu reply <thread> -` with the caller's env. Returns the exit code. */
export function leadReply(args: string[], opts: { cwd: string; env: Env; mu?: string; err?: (line: string) => void }): number {
  const err = opts.err ?? ((line: string) => process.stderr.write(`${line}\n`))
  const [thread] = args
  if (args.length !== 1 || thread === undefined || !/^\d+$/.test(thread)) {
    err(`usage: lead-reply <thread>   (posts ${REPLY_FILE} from this folder; nothing else is taken)`)
    return 2
  }
  const read = replyText(opts.cwd)
  if ('refused' in read) {
    err(`lead-reply: ${read.refused}`)
    return 1
  }
  const mu = opts.mu ?? join(ROOT, 'node_modules', '.bin', 'mu')
  const ran = spawnSync(mu, ['reply', thread, '-'], { cwd: opts.cwd, env: opts.env as NodeJS.ProcessEnv, input: read.text, stdio: ['pipe', 'inherit', 'inherit'] })
  if (ran.error) {
    err(`lead-reply: ${ran.error.message}`)
    return 1
  }
  return ran.status ?? 1
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = leadReply(process.argv.slice(2), { cwd: process.cwd(), env: process.env })
}
