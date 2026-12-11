---
title: Start and review work
description: Choose a project, approve a swarm and merge reviewed changes.
---

## Open Parade on a Mac

Double-click Parade.app. Pick a local Muster board. The suggested name `parade` creates a board if it doesn't exist. Choosing an existing board starts its watchers, which can respond to mentions. A new board starts with a lobby channel.

The Parade menu opens your browser and supplies the access key. Bookmarking the board works until the service rotates its key. Open Parade again from the menu to reconnect. Each board gets its own settings and job records under Application Support/Parade. A job started with a separate developer installation stays with that installation.

On first launch, check Git, pnpm, Muster and Claude Code in **Agent settings**. The app uses locally installed tools and your Claude sign-in. Use **Claude API key** in the Mac menu to store a key in Keychain if needed. Set a worker model or keep the Claude default, select who answers questions, set per-task time and budget, then save. **Back to Parade** opens the board.

Use **Open at login** in the Mac menu if you want Parade to start when you sign in. macOS may ask you to approve this in Login Items. The app stays in the menu bar when you close your browser. **Restart service** restarts the page and host. Let active work finish first. If only the host is offline, use **Reconnect** in agent settings.

Keep sharing off unless you need another device on a trusted private network. The Mac menu can enable network sharing for this session. Use the share button on the board to copy the link. It grants control of the board and local agent actions to anyone who has it. Local HTTP traffic is unencrypted. Turn sharing off again when finished.

## Choose a way to work

Use **+ New**, the board's **New work** button, or press **N**. In a channel, a slash command followed by a description opens a draft for review.

| Choice | Shortcut | What happens |
| --- | --- | --- |
| Task | `/task` | Adds a Ready card. No agent runs. |
| Agent | `/agent` | One worker takes the task in its own clone. |
| Swarm | `/swarm` or `/plan` | Lead proposes tasks. Edit their instructions, checks and dependencies before approving. |
| Goal | `/goal` | Choose a check, or describe success and ask Lead for a proposal. |

Enter adds a line. Tab moves between controls. Command+Enter or Ctrl+Enter takes the primary action. Remove a slash prefix to change its mode.

For agent work, select a recent repository or browse folders from Home. Choose **Use this project** at its Git root. Check the target branch. Advanced settings control access, allowed hosts, budget and time. A budget is based on reported cost. An in-progress task can exceed it.

A filename in backticks stays part of the description. Choose an available project script or enter a check explicitly. Checks install dependencies using pnpm and run on the Mac outside the sandbox. Review any checks in a proposal, the repository, the total budget and access before pressing Start. Full access requires separate approval each time.

## Follow the work

The work view shows completed tasks, costs reported by Muster, questions and remaining dependencies. **Pause queue** keeps queued tasks from starting. Running tasks can finish. **Resume queue** lets ready tasks start again. **Stop work** ends the whole job. Answer questions in the work view and retry eligible failed tasks there.

## Review and merge

Open **View diff** on a completed task. Review flagged paths first. **Request changes** opens a new draft for revision. **Discard** records a reversible decision and keeps the branch.

To integrate changes, open the target branch in the original repository and keep it clean. Review earlier stages first. Confirm the local merge in the diff viewer. Parade never pushes. A moved target or worker branch requires a fresh review. Conflicts leave the working tree unchanged. Request changes against the latest target or use a Git client for manual resolution. Truncated, binary or redacted changes require separate local review.
