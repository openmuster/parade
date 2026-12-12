---
title: Previews and files
description: See what agents built, browse committed files and arrange attachments.
---

## Preview an app

Open a channel or thread. The conversation uses the available width until you choose a preview. An agent can publish a preview label or include a local server URL such as `http://localhost:5173/` in a reply. The channel offers **Preview** for a published page, detected address or picture. Inside a thread use **Show the preview** to open the pane or paste a URL. Local addresses must be reachable from the browser. Parade does not start a development server or scan ports.

**Reload** refreshes a running app. **Copy Parade link** copies the current channel or thread address. Recipients need their own access. Closing the pane returns you to the conversation.

## Preview a worker's HTML

In **Changes**, choose **View diff** on an approval or completed task, then **Open preview** for a fully shown HTML addition. Choose a file if more than one is available. The preview runs the published HTML with inline scripts and styles in an isolated frame. External scripts and assets are blocked. For an app with dependencies use the server preview instead. **Back to diff** returns to the patch. Previewing never approves or merges.

## Files

Choose **Files** in the channel header. If the channel has an attached project or a run, select its branch, a published task, or **Channel attachments**. Browse folders, filter the current directory and read text files up to 256 KB. Git reads use committed snapshots. Private paths are excluded and recognized sensitive values are hidden.

Attachments show the newest 500 files from up to 200 recent threads. Open a row to jump to the message. **Arrange attachments** opens the canvas for pictures, files and previews visible in the channel. Layouts stay in this browser.
