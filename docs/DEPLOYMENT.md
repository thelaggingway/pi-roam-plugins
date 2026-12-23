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
npm install --ignore-scripts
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
# Default OFF: council, canvas, amp, capy

pi-roam plugin on council canvas amp capy
pi-roam plugin off <plugin-id>
pi-roam apply
```

`feed`, `swarm`, `council`, and `canvas` require `ascend`. Every other plugin (`composer`, `stats`, `instabox-ui`, `acp`, `fleet.instabox`, `amp`, `capy`) runs completely standalone on stock Pi Roam.

---

## 3. Authentication Matrix (One-Time Setup on the Pi Roam Host)

Nothing needs to be logged in on your laptop, phone, or individual InstaBox VMs — all provider auth lives once on the Pi Roam host:

| Provider / Service | Where to sign in | Custody |
| --- | --- | --- |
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
