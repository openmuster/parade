---
title: Settings
description: Every environment variable parade reads, with its default.
---

## Appearance

Open the gear in the board sidebar to choose a theme. Parade keeps the selection in this browser. Muster Black is the default. The picker also includes the 41 built-in Rex themes.

## Multiple tabs and restarts

Leave tabs open during a web service restart. Visible tabs reconnect and
refresh their data. Hidden tabs release live connections and catch up when
you return. Parade limits persistent connections to two board feeds and
two thread activity streams per server. Additional readers refresh about
once a second. A brief delay in a busy browser is expected.

After upgrading from a version that kept connections open, reload old tabs
once. If a browser asks for the key, use **Open Parade.webloc** on the Mac
that runs Parade. Keep that shortcut private. **Reconnect** in Settings
checks the agent host when the web page itself is reachable.

## Variables

| Variable | Default | What it does |
| --- | --- | --- |
| `MUSTER_DIR`, `MUSTER_BOARD` | `~/.muster`, `main` | Which board. Approved work runs on any board: the host passes `--board` to its `mu serve` |
| `MUSTER_URL`, `MUSTER_TOKEN` | | A board behind `mu serve`. The page works; no agent is woken (watchers run where the board's file is) |
| `PARADE_PORT` | `4310` | The page. Agents' folders are served on the next port (`PARADE_WORK_PORT`) |
| `PARADE_WORK` | `~/scratch/parade/work` | Where agents start, one folder each |
| `PARADE_STATE` | `~/scratch/parade/state` | What parade keeps that isn't the board's: agents' activity while they work, each thread's session, your read marks and the threads you chose to follow (`reads/`, one file per board). For approved work too, all private to you: `key`, parade's key (mode 0600); `jobs/`, one file per job, its locks and `jobs/logs/`, each run's output; `host.json`, the running host's pid, serve URL and board, while it runs work (while it names a live pid, the page asks for the key on this machine too); `serve-tokens.json`, the ids (never the tokens) of the serve tokens to revoke, per board |
| `PARADE_KEY_LOCAL` | off; `pnpm dev` sets it | `1`: the page asks for `PARADE_KEY` on this machine too, and the host runs approved work. `pnpm dev` sets it, with the key kept in `PARADE_STATE/key`, whenever it starts the host. Without it, the page asks for the key anyway while `PARADE_STATE/host.json` names a live host. See [the key](../02-agents/04-jobs.md#the-key-on-this-machine-too) |
| `PARADE_WORKTREES` | `~/scratch/parade/worktrees` | Where each task of approved work gets its own clone (`mu run --worktree-root`) |
| `PARADE_JOB_TEST` | off | `1`: honour the test hooks below and `pnpm job start --yes`. For parade's own tests and scratch runs only |
| `PARADE_WORKER_COMMAND` | | A JSON array of words run in place of `--agent claude` for each worker, such as `["bash","agent.sh"]`. Ignored, with a warning, without `PARADE_JOB_TEST=1` |
| `PARADE_WAKE` | on | `0` starts no agent |
| `PARADE_LAN`, `PARADE_KEY`, `ALLOW_HOSTS` | off | See [From another device](../03-guides/02-another-device.md) |
| `PARADE_DEMO` | `~/scratch/parade-demo` | Where `pnpm seed` makes its board. It is deleted and made again each time |

Linear's variables are in [Linear](../03-guides/03-linear.md).

## Paired workers

Open **Settings → Machines → Add machine** on the coordinator. Pick one project by its absolute path on the coordinator. Set the number of simultaneous tasks. A local worker is a separate process on the same Mac. Each remote worker connects outbound to the coordinator. The coordinator needs the Muster package built with `dist/worker.mjs`.

### Pair another computer

1. Open Tailscale on the coordinator and target and sign in to the same private network. Limit access to the intended machines. In **Add machine → Another computer**, choose **Check connection**, then **Enable private route**. Parade requests a private Tailscale Serve route on HTTPS port 8443 to its loopback worker gateway on 4319. That gateway accepts only POST requests to `/api/fleet`. Other existing routes are left alone. Check again after HTTPS starts. **Disable route** removes this mapping. An existing private HTTPS proxy for the worker endpoint also works.
2. Enter the project path on the Mac. Use a short label such as `frontend` or `linux` for routing. Download the private archive. It contains a single-use invitation. Transfer it securely, extract and run the installer on the target within five minutes, then delete the archive and extracted script. Cancel outstanding invitations in Machines.
3. Use a fresh user account with Node 22+, Git and the Claude or Codex CLI installed. The installer creates a user service on macOS or Linux with systemd, including WSL2 with user services. Use **Download worker update** on an idle paired machine to preserve its identity. On headless Linux the user service needs to run while logged out.
4. New manual pairings start paused. Verify the registration before supplying keys or clicking **Resume**. Existing CLI sign-ins stay on the worker. From the coordinator, open **Providers** to send a dedicated, spending-limited API key to a trusted worker. The coordinator receives it during submission, encrypts it with the registered worker public key and queues ciphertext for up to two minutes. The worker stores credentials under its own account. A configured CLI does not guarantee available credits. Submit a blank key to clear an override. Revoke keys at the provider when retiring a machine. Revoking a registration stops access to Parade and does not erase the remote disk.
5. For a swarm, choose independent sandboxed tasks, then assign each one explicitly or choose **Auto** with a label. The first ready worker with a free slot, matching repository, provider, label and command capability claims the task. Use distinct labels for guaranteed placement across machines. Reassign a disconnected task only after checking whether another attempt is appropriate.

### Disposable Hetzner workers

On the coordinator, enable the private route first. Select **Hetzner Cloud** and use a dedicated project token with write access. Parade stores that token on the Mac under the state directory in an owner-only file so the supervisor can manage deletion. Supply the desired server type and region. **Review cost** checks current hourly prices including IPv4. Set a maximum estimate, supply a restricted, single-use Tailscale auth key and explicitly confirm creation and eventual deletion. The key goes into Hetzner user data along with a 30-minute worker invitation. Never use reusable keys or include provider credentials in cloud-init.

The Ubuntu 24.04 bootstrap installs Node, Git, Docker, the provider CLIs and a systemd user service. After registration use **Providers** to configure the worker. The VM has Docker access and should be dedicated to this project. Configure cloud firewall and tailnet policy for your environment. Use the Hetzner Console to verify infrastructure, especially if provisioning fails or the Mac goes offline.

The coordinator checks the server identity every 30 seconds. New assignments stop one minute before expiry, even if the cloud API is unavailable. The worker timeout is shortened to fit that window. When idle or near the lifetime limit Parade drains work before requesting deletion. Resolve or reassign unfinished tasks. The estimate excludes traffic and provider charges and is not a hard billing cap. Offline coordinators, outstanding work, revoked tokens or failed deletion can extend billing. Pausing, powering off and revoking a worker do not delete the VM. Use **Delete server** and verify removal in Hetzner. **Refresh server** reconciles pending requests. Check the console before retrying an ambiguous creation.

In **Agent**, choose a paired machine or automatic assignment, the provider and an optional earliest start. In **Swarm**, choose a team and assign the machines on the proposal. Update older workers before starting a full checkout. Each assigned worker needs Git at `/usr/bin/git`. It receives a shallow Git pack containing the approved commit and its entire tracked tree, including binary files and dotfiles. History, other branches, working changes and remotes stay on the coordinator. Submodules are unsupported and LFS pointers remain pointers. Review the project before granting access. Filename checks cannot detect all secrets. Source text goes to the worker and its provider.

The model gets a prioritized selection of up to 100 text files (256 KB), a path list and one additional read request. The worker stages up to 64 text edits in the disposable checkout. A replacement must fit in 200 KB and the result in 1 MB. Existing guarded paths remain protected.

**Project command** is optional. Confirm each exact command and destination in the Start sheet. `git diff --cached --check` uses worker Git. For `node --check file.js`, `node --test` with an optional file, `npm test` or `npm run script`, provide a running Docker engine with the local `node:24-bookworm-slim` image. The worker streams the staged project into a network-disabled, non-root container with 512 MB scratch space, 1 GB memory and a two-minute limit. No automatic dependency installation. Use standard workers for other commands. Only start project scripts you trust.

A failed or missing check blocks publication. Review the status in Changes. Workers are trusted to report command results honestly. Parade independently reconstructs the tree from returned edits and compares its ID to the checked tree before publishing a review branch. Combined review, integration checks, approval and merge remain separate actions on the coordinator.

Pause queue or drain to stop new dispatches while existing tasks finish. Reassign an interrupted task from Machines. A new assignment invalidates old results and may incur another provider charge. Revoke removes a worker's access. An offline worker cannot receive cancellation until it reconnects.

## Scheduled work and phone access

Keep the coordinator running and signed in. The Mac login service starts at login. **Keep this Mac awake** prevents idle sleep while the host is running. It cannot cover a closed laptop lid, power loss or logout. Earliest start is a one-time lower bound. If a compatible worker is unavailable, the task waits.

For phone access, use a private Tailscale HTTPS proxy for the entire app preserving Host and Origin. In **Machines → Phone access**, enter this coordinator's private DNS name, then copy and open the one-time link in the phone browser within two minutes. This grants full owner access for eight hours. Only one paired browser is supported at a time. Revoke it from this Mac. Parade does not configure your VPN, DNS, firewall or proxy.
