---
title: Start and review work
description: Choose a project, approve a swarm and merge reviewed changes.
---

## Open Parade on a Mac

Open [Parade](http://127.0.0.1:4310/) in your browser and bookmark it. The local service starts when you sign in to this Mac. Closing the browser leaves agents running.

If Parade asks for a key, open Finder, press **⇧⌘G**, and enter `~/Library/Application Support/Parade/`. Double-click **Open Parade.webloc**. This private shortcut signs your browser in and gives access to your agents. Keep it on this Mac and never send it to anyone.

Open **Settings** to check the board name, host status, Git, pnpm, Muster and Claude Code. The service uses your local Claude sign-in. Choose a worker model or keep the default, set the time and budget per task, choose who answers questions, then save. **Back to Parade** returns to the board.

If the host is offline, click **Reconnect** in Settings. If the page itself is unavailable, check macOS Login Items and the file `web-service.log` in the same Parade folder. Run only one service at a time. The optional menu bar launcher uses the same ports.

## Ask about a project

Post a message in a local channel and open its thread. If the message disappears, clear the sidebar agent filter. Choose **Attach project**, select a Git repository and local branch, then choose **Attach read only**. Use a separate thread for each project or branch.

Claude gets recent messages from this discussion, the current branch commit, up to 600 tracked paths and excerpts from up to four supported text files you name by path. With no matching path it looks for README.md. Only attach repositories you can share with Claude. This chat has no tools and cannot see uncommitted changes.

While Claude is answering, send text follow-ups in the same composer. Edit or cancel queued messages before the host posts them. The queue survives a reload. Choose **Agent** or **Swarm** to draft work from your messages on that project. Edit the draft to specify what to implement, then review the start sheet.

## Choose a way to work

Choose **Work** beside the attachment button in channel chat, use **New work**, or press **N**. In a channel, a slash command followed by a description opens a draft for review.

| Choice | Shortcut | What happens |
| --- | --- | --- |
| Task | `/task` | Adds a Ready card. No agent runs. |
| Agent | `/agent` | One worker takes the task in its own clone. |
| Swarm | `/swarm` or `/plan` | Lead proposes tasks. Edit their instructions, checks and dependencies before approving. |
| Goal | `/goal` | Choose a check, or describe success and ask Lead for a proposal. |

Enter adds a line. Tab moves between controls. Command+Enter or Ctrl+Enter takes the primary action. Remove a slash prefix to change its mode.

For agent work, select a recent repository or browse folders from Home. Choose **Use this project** at its Git root. Check the target branch. Advanced settings control access, allowed hosts, budget and time. A budget is based on reported cost. An in-progress task can exceed it.

A filename in backticks stays part of the description. Choose an available project script or enter a check explicitly. Checks install dependencies using pnpm and run on the Mac outside the sandbox. Review any checks in a proposal, the repository, the total budget and access before pressing Start. Full access requires separate approval each time.

## Run a mixed swarm

1. In **Settings → Agent teams**, save the roles in task order. Choose Claude or Codex for each worker. For a pair of Codex implementers, you can also use **Use Codex workers with Claude review** on a local proposal.
2. In a channel, choose **New work → Swarm**, select the **Agent team** and ask Claude to plan two to eight independent tasks touching separate files. Use the shared brief for instructions that apply to every task. Choose **Create plan**.
3. On the proposal, check **Worker team** and expand each role to verify its model. Keep sandboxed access and leave extra hosts empty. Local Codex needs a signed-in CLI and can read local files and access the network. The Mac runs approved local checks outside the sandbox.
4. For [paired machines](../04-reference/01-settings.md), match **Machine 1**, **Machine 2** and so on to the tasks. Choose a specific machine for each to guarantee placement. Auto can choose the same worker twice. Check the repository before sending all tracked files. Add an optional **Project command** per task. Remote Node and npm checks run offline in Docker.
5. Check the budget and start the run. Keep the coordinator online, including for a scheduled start.

Tasks queue behind the host’s concurrency limit. The time limit applies to each launch. Codex has no dollar cap. After three automatic launches of a task, **Restart** permits one additional launch.

Once all tasks finish, open **Changes**. Select **Review with Claude** to send the briefs and combined diff for a read-only review with a $1 budget. Inspect every file. After a pass, **Approve combined diff** records your approval of those exact commits. Merging remains separate. Protected files, incomplete patches and snapshots over 256 KiB need separate review.

Choose **Check integration** to check conflicts, whitespace and file contents. Once the review passes, every file has been opened, and you have approved the diff and checked integration, choose **Merge into main** (or your target branch) and **Confirm local merge**. This changes only the local repository.

## Resolve a shared file before merging

When multiple workers edit the same text file, open **Changes → Combined diff** before merging any task. Parade compares each version with the original. It combines independent edits automatically and shows the original and each competing edit for each conflict. The worker list still shows each original patch.

1. Check the task numbers. For two writers, **Ours** is the first worker on that file. **Theirs** is the second. **Keep both** puts their conflicting lines in that order. For more writers, select a task number or **Keep all** to combine distinct replacements in task order. Inspect the result, especially when a worker removed lines. Edits outside the conflict stay in place.
2. Select a version or **Resolve with AI**. Claude receives the task briefs and all versions of this hunk, with a $1 limit per request. Inspect or edit the suggested result. **Apply resolution** saves the preview locally and invalidates earlier review.
3. After the last choice Parade checks the combined tree without changing the checkout. Open every file and choose **Review with Claude**. A pass triggers another integration check. Worker commands checked the original branches and do not rerun on the combined tree.
4. Choose **Approve combined diff**, then confirm the local merge. A changed target or worker branch requires fresh review. For incompatible modes or deletion conflicts, request a revision against the latest target.

## Follow the work

Open **Changes** in the run’s channel or choose a run in **Activity**. A dot beside a channel indicates running or stopped work. The numbered badge opens pending questions and approvals. The changes pane shows completed tasks, costs reported by Muster, questions and remaining dependencies. **Pause queue** keeps queued tasks from starting. Running tasks can finish. **Resume queue** lets ready tasks start again. **Stop work** ends the whole job. Answer questions in the work view and retry eligible failed tasks there.

## Review and merge

When a worker asks for approval, choose **View diff** beside **Approve**. The preview shows its published commits. If the branch is still arriving, choose **Retry** or **Refresh diff**. Close the preview to return to your note. Approval lets the worker continue without merging, so check the final changes again when it finishes.

When multiple branches are ready, **Changes** counts each file path once across tasks. Line totals include each branch’s edits. **Overlapping paths** means two workers touched the same file. Check both versions before merging. If a worker sends a plain question instead of an approval, ask it to resubmit with the hold kind `awaiting_approval` to enable review.

Expand a file under its task or press **J** or **K** to jump between files. Choose **Full screen** for more room. Wide views support split and unified comparisons. **Wrap** fits long lines. Use the context selector for more surrounding lines and **Git headers** for patch metadata. Mark files **Viewed** to track progress in this browser. A new commit starts a fresh checklist.

Select a line number in a fully shown file and Shift-click to extend the range. Choose **Add comment** to save a draft in this browser. Check the comments to send together. On a pending approval, **Request changes** resumes just that worker with instructions to commit and ask again. Reopen its diff and choose **Changes since** to compare with the previous version. Outdated comments cannot be sent. On a finished task, **Send and draft revision** posts the feedback and opens a draft for a separate run.

Open **View diff** on a completed task. Review flagged paths first. **Request changes** opens a new draft for revision. **Discard** records a reversible decision and keeps the branch.

To integrate changes, open the target branch in the original repository and keep it clean. Review earlier stages first. Confirm the local merge in the diff viewer. Parade never pushes. A moved target or worker branch requires a fresh review. Conflicts leave the working tree unchanged. Request changes against the latest target or use a Git client for manual resolution. Truncated, binary or redacted changes require separate local review.
