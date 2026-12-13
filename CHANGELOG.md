# Parade releases

## 0.1.0-alpha.1

First web release for a Mac running Parade locally.

- Start tasks, agents, swarms and goals from a channel. Queue follow-ups while an agent works.
- Plan with Claude, assign independent tasks to Claude or Codex and review the combined diff. Add inline comments, request revisions and confirm a local merge separately from approval.
- Pair trusted workers or configure a Hetzner machine over a private network. Assign tasks to machines and run offline project checks. Cloud provisioning was tested with a simulated provider.
- Choose a theme in Settings. Desktop actions use 32 px controls and compact toolbars use 28 px controls.
- Hidden tabs release live connections. Extra tabs refresh without holding open more streams. Visible tabs reconnect after a web service restart.

### Upgrade

Back up the board with `mu backup` before using Muster 0.3.1-alpha.21. Update all clients that open the same board before moving to store version 22. Older clients need the backup to go back.

Follow the [Mac installation instructions](./README.md#install-the-web-service-on-a-mac). Reload tabs from an older build once. See [Start and review work](./docs/01-using/06-work.md) and [Settings](./docs/04-reference/01-settings.md).
