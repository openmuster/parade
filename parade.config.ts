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
  ] as Agent[],
  /** A thread wakes one agent at most this many times in `wakeWindow`; past it, the wake is skipped and marked. */
  wakeLimit: 6,
  wakeWindow: 10 * 60_000,
  /** How long one agent session may take before the host stops it. */
  wakeTimeout: '30m',
}
