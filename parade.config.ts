// Who is on parade besides you. Each agent is a muster profile of yours: it writes as `<you>+<profile>`.
// Adding one here gives it a watcher (lib/board.ts), a place in the rail and a row in the @ picker.

export type Agent = {
  /** The muster profile it writes as: lowercase, no spaces. */
  profile: string
  /** What the page calls it. */
  name: string
  /** Its colour in the page. */
  colour: string
  /** The command a wake starts, as words. It gets the brief on standard input. */
  command: string[]
  /**
   * Whose way of printing its work parade reads, to show it while it happens and to carry its session on
   * from one wake to the next. `claude`: Claude Code, which is then also told how to print and what to
   * resume. Without it the agent's output goes to the host's, and each wake starts afresh.
   */
  stream?: 'claude'
  /**
   * Who made it, for its face: its maker's glyph on its maker's tile. Without it parade works it out:
   * `stream: 'claude'` is Claude's, else the command's executable by name (`claude`, `codex`, `gemini`, `grok`).
   * An agent with no maker shows the first letter of its name in its colour.
   */
  maker?: 'claude' | 'codex' | 'gemini' | 'grok'
  /** Where it starts. Default: `<PARADE_WORK or ~/scratch/parade/work>/<profile>`. Never this repository. */
  cwd?: string
}

export const config = {
  agents: [
    {
      profile: 'claude',
      name: 'Claude',
      colour: '#e8935a',
      stream: 'claude',
      // Headless Claude Code with a shell and files. What it may do without being asked (and headless, nobody
      // is there to ask, so anything else is refused, not run):
      // - edit files under the folder it starts in (`acceptEdits` covers that folder and no other);
      // - these `mu` commands, by name. Not `mu` as a whole: `mu run <task> -- <command>` starts any command.
      // No flag here skips permission checks.
      command: [
        'claude', '--print', '--strict-mcp-config', '--disable-slash-commands',
        '--tools', 'Bash,Read,Edit,Write,Grep,Glob',
        '--permission-mode', 'acceptEdits',
        '--allowedTools', 'Bash(mu read:*)', 'Bash(mu reply:*)', 'Bash(mu label:*)', 'Bash(mu react:*)', 'Bash(mu download:*)',
      ],
    },
    {
      // Its own profile, not `lead`: a session the owner runs by hand as `lead` stays theirs, woken and trusted as it
      // was before parade had a coordinator.
      profile: 'parade-lead',
      name: 'Lead',
      colour: '#7aa2f7',
      stream: 'claude',
      // The coordinator of approved work: a worker's question or approval hold in a job reaches it first. It only
      // decides, in a `parade-lead` block (LEAD.md), and parade's host applies that as the owner, under caps. A
      // worker's words can wake it and are what it reads, so it gets as little as will do: Bash for these `mu`
      // commands only (it reads, replies and reacts; no `mu label`, nothing that writes a task), and Write, which
      // `acceptEdits` allows in the folder it starts in and no other, for a page to show. No Read, Edit, Grep or Glob,
      // and no `mu download`, whose `--to` writes a file into any folder (a LaunchAgents plist, say). No `mu reply`
      // either, which posts any file (`--file ~/.ssh/id_rsa`), and whose text the shell could build (`"$(cat …)"`).
      // Whether Claude Code's prefix allow rule refuses a command substitution inside an allowed command is
      // unverified: its docs say deny and ask rules reach into one, and say nothing of allow rules. So lead holds
      // no command that takes free text: `lead-reply <thread>` posts only reply.md from lead's folder, and only to
      // the thread the wake was for (scripts/lead-reply.ts). Each wake starts in an empty folder of its own
      // (lib/wake.ts), and `--setting-sources user` keeps Claude Code from reading project settings there.
      command: [
        'claude', '--print', '--strict-mcp-config', '--disable-slash-commands', '--setting-sources', 'user',
        '--tools', 'Bash,Write',
        '--permission-mode', 'acceptEdits',
        '--allowedTools', 'Bash(mu read:*)', 'Bash(lead-reply:*)', 'Bash(mu react:*)',
      ],
    },
  ] as Agent[],
  /** A thread wakes one agent at most this many times in `wakeWindow`; past it, the wake is skipped and marked. */
  wakeLimit: 6,
  wakeWindow: 10 * 60_000,
  /** How long one agent session may take before the host stops it. */
  wakeTimeout: '30m',
  /**
   * Approved work. `maxRuns`: `mu run`s at once. `hosts`: what a sandboxed run may reach. `budget` (USD) and
   * `timeout`: a card's defaults. `workers`: the profiles runs write under. They are parade's own, so their words
   * in a thread are not from outside, but no message wakes them.
   */
  work: { maxRuns: 3, hosts: ['registry.npmjs.org'], budget: 5, timeout: '45m', workers: ['worker'] },
}
