# Production Deployment & Operations Guide

Target host: **Pi Roam `1.10.0`** (build `202612211633`) on Linux under a dedicated non-privileged OS user (e.g., `piroam`, no `sudo`, no Docker).

---

## 1. Install the Plugin Suite on the Pi Roam Host

### Recommended: Direct Git Install

```sh
# As the pi-roam OS user (e.g. piroam)
pi-roam plugin install git:github.com/thelaggingway/pi-roam-plugins
pi-roam apply
pi-roam plugin list
```

### Alternative: Local Checkout (for local checks/edits)

```sh
git clone https://github.com/thelaggingway/pi-roam-plugins.git ~/code/pi-roam-plugins
cd ~/code/pi-roam-plugins

# Install dev tooling without pulling mismatched peer packages, then link installed Pi Roam 1.10.0
rm -rf node_modules/@earendil-works
npm install --ignore-scripts --legacy-peer-deps
npm run link

# Verify everything against the exact Pi Roam build installed on this host
npm run check
npm test

# Link into this Pi's server plugin directory and hot-apply
mkdir -p ~/.config/pi/server/default/plugins
ln -sfn "$PWD" ~/.config/pi/server/default/plugins/pi-roam-plugins
pi-roam apply
pi-roam plugin list
```

> **CRITICAL — `npm install` symlink warning:** `npm run link` symlinks `node_modules/@earendil-works` directly into `~/.local/share/pi/install/current/node_modules/@earendil-works`. **Never run `npm install` while that symlink exists** — npm can follow/prune the target directory inside your live Pi Roam install! Always run `rm -rf node_modules/@earendil-works` first if you ever need to reinstall dev dependencies, then re-run `npm run link`. On a server where you only run `pi-roam apply`, you do **not** need `npm install` at all.

> **Upgrades:** After upgrading Pi Roam, re-run `npm run link && npm run check` before `pi-roam apply`, and back up `~/.local/share/pi/pis/default/` while Pi Roam is stopped (Pi Roam has no down-migrations).

> **Upgrading from pre-rename `yash.*` plugin IDs:** Earlier development builds used `yash.*` plugin names (`yash.ascend`, `yash.acp`, `yash.composer`, etc.). Because Pi Roam namespaces SQLite tables, preferences, and ACP default profile folders (`data/acp/profiles/` vs. legacy `data/yash-acp/profiles/`) by plugin ID, upgrading from a `yash.*` build starts with clean unprefixed tables/preferences and shifts the Ascend URL from `?app=yash.ascend.app` to `?app=ascend.app`. If you want to preserve an existing ACP login directory across the rename, copy `~/.local/share/pi/pis/default/data/yash-acp/profiles/<id>` into `data/acp/profiles/<new-id>` (or point your new `acp.provider` at the existing `0700` profile path) and re-save your Appearance/Lenses/Presets preferences.

---

## 2. Pick & Choose Plugins

Enable or disable any plugin live in **Settings → Plugins** (zero restart) or via CLI:

```sh
# Default ON: ascend, feed, swarm, composer, stats, instabox-ui, acp, fleet.instabox
# Also ON: executor, vision, checkpoints, auto-continue, guardrails, automations, roam-api, context-hub, github
# Default OFF: council, canvas, amp, capy, knowledge

pi-roam plugin on council canvas amp capy
pi-roam plugin off <plugin-id>
pi-roam apply
```

Feed, Swarm, Council and Canvas require Ascend. Turning on a plugin does not automatically enable every policy or sign in to a service.

**[Knowledge](../knowledge/README.md)** is optional and local-first. Enable separately. Session access, suggested drafts and WeKnora connections are independent opt-ins.

**Swarm Spaces** (`Alt+T`): enabling Swarm does not authorize provider turns or VM provisioning. Start with an analysis objective. For development, the owner must configure Fleet, select a native builder, authorize a trusted snapshot and repository path, then opt in on the objective. Check Fleet for `sw-` machines after interruptions. Preserve linked worktrees before cleanup; suspension does not delete storage. See the [Swarm runbook](../swarm/README.md#optional-development-owner-only).

### After installation

- Open **@ Context** on Home or in a Pi or ACP session. Use [Context Hub](../context-hub/README.md) to preview a project or session reference and insert it into a draft without sending it.
- For [GitHub repository suggestions](../github/README.md), the owner must first select **Settings → GitHub → Load repositories**. Enable **Suggest cached repositories** for inline completion. Both plugins are on by default, but installation does not fetch repositories.
- Open **Fleet** (`Alt+B`) to check managed VMs, linked threads, leases, idle suspension and the default template or snapshot. Leave cloud deletion disarmed during setup. The separate Instabox app manages the wider account.
- Open **Automations** (`Alt+S`). Choose a one-time run, interval or weekday schedule. Check the Sydney and India previews, especially around daylight saving changes. Select the model, reasoning level and target folder or fresh VM. The host must stay running. Check run history after the first scheduled time.
- In a session, use **Add a view** to open Guardrails, Checkpoints or Auto-Continue. Rules and retries start off. A parent can enforce a locked policy. Checkpoints capture Git trees before the first file mutation in a turn. Review changes before rewinding.
- Under **Preferences**, check Executor’s host CLI sign-in and choose a Vision Bridge model. Only grant trusted sessions access to connected apps. Images sent for inspection go to the selected model provider.
- In **Global Settings → API (v1)** or **Ascend → Views → API (v1)**, create a scoped key as owner. Start with read-only access. Follow the [CLI, stdio MCP and Executor setup](../roam-api/README.md#connect-a-client) and revoke unused keys.

---

## 3. Authentication Matrix (One-Time Setup on the Pi Roam Host)

Nothing needs to be logged in on your laptop, phone, or individual InstaBox VMs — all provider auth lives once on the Pi Roam host:

| Provider / Service | Where to sign in | Custody |
| --- | --- | --- |
| **GitHub repositories (`github`)** | Sign in to GitHub.com with `gh auth login` as the Pi Roam host user. | The host CLI manages credentials. Clear the repository cache in **Settings → GitHub** before switching accounts or revoking access. |
| **Claude Code (`anthropic`)** | Pi Roam UI → **Global Settings → Providers → Anthropic** | Encrypted in Pi Roam's server vault (`store.sqlite` + `0600` file vault key) |
| **Codex (`openai-codex`)** | Pi Roam UI → **Global Settings → Providers → OpenAI Codex** | Encrypted in Pi Roam's server vault |
| **Grok (`xai`)** | Pi Roam UI → **Global Settings → Providers → xAI** (SuperGrok / X Premium OAuth or API key) | Encrypted in Pi Roam's server vault |
| **Bifrost (`bifrost-*`)** | Local Bifrost Admin UI (private / Tailscale Serve) + `bifrost-sync.timer` | Scoped Virtual Key in `0600` helper; synced into `models.json` per upstream (`bifrost-<upstream>`) |
| **Google Antigravity (`acp`)** | Pi Roam UI → **ACP Provider page → Start Login** (install `agy` under `piroam` first) | Isolated `0700` `GEMINI_HOME` managed by `agy acp`; ephemeral owner-only auth URL in server memory |
| **Mistral Vibe (`acp`)** | Pi Roam UI → **ACP Provider page → Start Login** (`vibe-acp --setup`) or save `MISTRAL_API_KEY` | Isolated `0700` `VIBE_HOME` (`VIBE_TOKEN_STORE=file`) or Pi Roam server-only `Secrets` |
| **InstaBox (`instabox-ui` & `fleet.instabox`)** | Run `instabox login` once as `piroam` **or** press **Sign in to instabox** inside `instabox-ui` | Shared authenticated `instabox` CLI session under `piroam` (optional `X-API-Key` in Pi Secrets for `fleet.instabox`) |
| **AmpCode (`amp`) & Capy (`capy`)** | Each plugin's **Connection** tab inside Pi Roam | Encrypted in Pi Roam's server-only `Secrets` vault |

---

## 4. Multi-Machine Linking (Tailscale SSH + InstaBox Fleet)

Pi Roam `1.10.0` natively lets any session or subagent target different execution machines from one central hub:

1. **Always-on workstations & VPS hosts (built-in `pi.ssh`):**
   - Join your Pi Roam host and target machines to the same Tailscale tailnet.
   - Add each machine under **Settings → Machines → Add → SSH Machine** using its MagicDNS hostname (e.g. `workstation.tailnet.ts.net`) and an SSH key stored in Pi Roam's Vault.
   - Pi Roam streams `@earendil-works/pi-env` over SSH automatically — no manual daemon setup needed on target machines.
2. **On-demand cloud sandboxes (`fleet.instabox`):**
   - Attach or create InstaBox sandboxes via **Settings → Machines → Add → InstaBox Machine**.
   - Sessions bound to an InstaBox machine execute natively in YOLO mode inside the disposable sandbox while keeping passive browsing non-waking.

---

## 5. Installing ACP Binaries on the Pi Roam Host (for `acp`)

Install both official binaries under the `piroam` user so `acp` can supervise them unmodified:

```sh
# 1. Mistral Vibe (vibe-acp) via uv
uv tool install mistral-vibe
vibe-acp --version

# 2. Google Antigravity CLI (agy) — install per official Antigravity Linux instructions
agy --version
```

Verify unauthenticated ACP readiness before creating providers in the Pi Roam UI. Keep Antigravity personal OAuth providers strictly single-owner (enforced automatically on the server; see [`docs/ACP-TOS-COMPLIANCE.md`](ACP-TOS-COMPLIANCE.md)).

---

## 6. `fleet.instabox` 1-Box SSH Canary Checklist (Before Arming Cloud Deletion)

`fleet.instabox` ships with **`deletionArmed: false` (audit-only mode)** by default so it will never delete a cloud VM automatically. Before enabling live cloud deletion on production:

1. **Authenticate `instabox` CLI** under `piroam` (or save an InstaBox API key in **Your preferences → InstaBox Fleet**).
2. **Attach one disposable sandbox** in Pi Roam (`+ New → InstaBox Machine`) with `deletionArmed: false`.
3. **Verify zero unintended wakes:** Pause the sandbox, open transcripts/files/location pickers/Git review, and restart `pi-roam` — confirm the sandbox stays `suspended`.
4. **Verify SSH gateway & `pi-env` execution:** Run a tool call from a bound session against the paused box — confirm single-flight resume (`POST /resume` with `Idempotency-Key`), `hostTrust` `known_hosts` verification succeeds with `StrictHostKeyChecking yes`, `pi-env` runs commands/files cleanly, and activity leases acquire & release.
5. **Verify fail-closed cleanup:** Leave an untracked file or unpushed commit in the box, click **Settle → Verify Cleanup**, and confirm it **quarantines** and refuses deletion. Clean the tree, re-run **Verify Cleanup** → `clean`, and only then consider arming deletion.
