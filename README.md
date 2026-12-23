# pi-roam-plugins

A modular, zero-fork plugin suite for **Pi Roam `1.10.0`** (build `202612211633`).

**One repository, 19 independent plugins:** install the repository once, then **pick and choose** whichever plugins you want directly from Pi Roam's **Settings → Plugins** page (live toggle, zero server restart) or via `pi-roam plugin on/off <name>`. Every standalone plugin works on its own even if you keep Ascend disabled.

![Ascend Home](docs/screenshots/ascend-home-desktop.png)

> See Desktop & Smartphone screenshots across the core suite in [**`docs/SCREENSHOTS.md`**](docs/SCREENSHOTS.md).

## Plugins (19 total)

### Core Shell, Productivity & Orchestration (Default On)

| Folder | Plugin ID | Role | Depends on |
| --- | --- | --- | --- |
| [`ascend/`](ascend/README.md) | `ascend` | Streamlined ADE shell: single Ridge sidebar (highlighted category headers, `Pinned` / `Working` / `Recent` / `Settled` / `Archived`, 1-click hover quick-actions for `Snooze`/`Settle`, automatic GitHub PR status pills via local read-only `gh`, smarter snooze wake & settle auto-unpin, leading-emoji project/machine badges, auto-collapsing on custom views & `≤ 1024 px` half-screen with `Alt+Shift+B` pop-out), always-visible top-left `Home` button, 1-click **Stock Pi ↔ Ascend** switch preserving the active session, clean Home composer (Pi + ACP launch) + Activity strip & Spaces cards, unified Pi + ACP session list & synchronized filters shared across Sidebar / Feed / Canvas, 8 non-destructive native agent code-mode triage tools (`ascend__triage__*`), native per-thread `Share…` / `Move to project…` / `Session settings…` + `<SessionHere>` presence chip, **Markdown & standalone HTML transcript export** (Pi & ACP), **Side chat (BTW)** & **Live Preview (`pi.ports`)** side panes, top-left `+` Create menu, 12 adaptive Light/Dark presets + custom colors & wallpaper, live Fleet VM & Host Resources footer chips, searchable Views + Settings grid | `pi.coding` |
| [`feed/`](feed/README.md) | `feed` | Single action-first triage queue (`All` / `For you` / `Working` / `Settled`) synchronized with Ascend's shared Filter dropdown, next-action cues, flanking desktop navigation arrows, mobile-fit layout, and Settle/Unsettle & Archive integration | `ascend` |
| [`swarm/`](swarm/README.md) | `swarm` | Spaces-inspired Lead + parallel workers orchestration with per-worker model, reasoning, machine/VM, tool scope (`All` / `Read-only` / `Chat only`), `Fresh`/`Fork` context, **Shared box + parallel git worktrees** (incl. 1-click sized InstaBox VM provisioning), and **ACP Brains-on-Host / Hands-in-InstaBox VM** lanes | `ascend` |
| [`composer/`](composer/README.md) | `composer` | Horizontal provider-tabbed `ModelPicker` with incremental batch rendering for large catalogs (★ Favorites, native/Bifrost provider tabs, `+` Add Model Provider trigger, ACP launch tabs on Home, cross-provider search, inline reasoning levels), terminal-style `↑`/`↓` composer prompt history, and `@alias` quick presets (model + thinking + compaction) | — (standalone) |
| [`stats/`](stats/README.md) | `stats` | Per-turn **`TTFT · tok/s`** inline readout under every finished assistant answer (`AnswerFoot`), ACP turn telemetry ingestion, radial **Context & Compaction** composer popover (`Compact at` threshold controls, global default compaction via `HarnessSettings`, session TTFT/TPS averages, 1-click `Compact now`), **Session Telemetry Dashboard** side pane, cross-session usage & cost history charts, and on-demand host CPU/memory/disk monitor | — (standalone) |
| [`instabox-ui/`](instabox-ui/README.md) | `instabox-ui` | InstaBox fleet management UI backed by the local authenticated `instabox` CLI (`universal`-preferred creation, labels/metadata, snapshots, ports, secrets, read-only `instabox help` command catalogue with secret redaction; API key management intentionally excluded so keys stay on the official InstaBox dashboard) | — (standalone) |
| [`acp/`](acp/README.md) | `acp` | Standalone **Agent Client Protocol (ACP v1)** plugin supervising unmodified `agy acp` (Google Antigravity headless OAuth) and `vibe-acp` (Mistral Vibe delegated OIDC device auth or API key), with Enter-to-send composer, full Settings-face auth & model/reasoning controls, Stats telemetry recording, and Ascend sidebar/triage parity while preserving strict single-owner Antigravity TOS enforcement | — (standalone) |
| [`fleet-instabox/`](fleet-instabox/README.md) | `fleet.instabox` | Native Pi Roam `Machine` v1 execution provider for ephemeral InstaBox cloud sandboxes (`universal` default + preset picker + labels, **Shared multi-thread / child-thread** & Dedicated modes, live **Fleet** Ascend dashboard `Alt+B`, non-waking passive reads, `beforeTool` wake + periodic activity leases, `0600` CA-verified SSH launcher with automatic `pi-env` deploy, fail-closed 48h deletion gate in audit-only default) | — (standalone) |
| [`executor/`](executor/README.md) | `executor` | CLI + skills plugin exposing the local WyrdWerk `executor` CLI (`boot`, `guide`, `memory`, `tasks`, `workspace`, and all Executor apps) cleanly to both Pi and ACP threads without duplicating MCP servers | — (standalone) |
| [`vision/`](vision/README.md) | `vision` | Automatic image-analysis vision bridge (`vision__analyze_image`) allowing text-only models to inspect local images via a configured vision-capable provider/model | — (standalone) |
| [`checkpoints/`](checkpoints/README.md) | `checkpoints` | Automatic per-turn lightweight git-object workspace checkpoints and safe rewind controls inside a thread's session pane | — (standalone) |
| [`auto-continue/`](auto-continue/README.md) | `auto-continue` | Opt-in per-thread (OFF by default) host-side automatic recovery/continuation on transient provider drops (`429`, `502`, `503`, `overloaded_error`, network resets) with exponential backoff and retry caps | — (standalone) |
| [`guardrails/`](guardrails/README.md) | `guardrails` | Opt-in per-thread (OFF by default) declarative pre-tool permission rules (`read-only`, `safe-dev`, `no-destructive`, custom JSON rules) with parent-locked policies for delegated child/VM threads | — (standalone) |
| [`automations/`](automations/README.md) | `automations` | 24/7 host-scheduled task runner & Ascend view (`Views → Automations`, `Alt+S`) with DST-aware dual-timezone scheduling & live bi-directional time conversion (e.g. `Australia/Sydney` ↔ `Asia/Kolkata`), model/provider/thinking selection, folder or fresh InstaBox VM targeting, run history, and `automations__*` agent tools | — (standalone) |
| [`roam-api/`](roam-api/README.md) | `roam-api` | Standalone authenticated REST JSON orchestration API mounted on Pi Roam's native HTTP server at `/x/roam-api/v1/*` with owner-only key management (**Global Settings → API (v1)** & **Views → API (v1)**), SHA-256 hashed scoped keys (`read-only` / `orchestrator`), rate limiting, redacted audit log, zero-dep CLI ([`piroam-api.mjs`](roam-api/clients/piroam-api.mjs)), zero-dep stdio MCP server ([`piroam-mcp.mjs`](roam-api/clients/piroam-mcp.mjs)), and companion [Executor `pi-roam` app](https://github.com/thelaggingway/executor-apps/tree/main/apps/pi-roam) | — (standalone) |

### Optional Plugins (Default Off — Toggle Live Anytime)

| Folder | Plugin ID | Role | Depends on |
| --- | --- | --- | --- |
| [`council/`](council/README.md) | `council` | Multi-model council with enforced read-only advisors debating up to two rounds before the Chair decides | `ascend` |
| [`canvas/`](canvas/README.md) | `canvas` | Spatial board showing every session and its subagents, grouped by state or project | `ascend` |
| [`amp/`](amp/README.md) | `amp` | Live AmpCode threads via server-side Secrets vault & cursor-paginated ETag streaming | — (standalone) |
| [`capy/`](capy/README.md) | `capy` | Live Capy folders, needs-you queue, captain SSE chat (with directional cursor pagination), and usage | — (standalone) |

### Shared Internal Modules
- `shared/acp-bridge.ts` — lightweight cross-bundle React context bridge letting Ascend's Home/New composer surface ACP provider tabs inside `composer`'s tabbed `ModelPicker` without violating Architecture C.
- `shared/service/` — server-side Secrets vault, `admitOwner` admission, cursor-paginated ETag polling, and SSE relay shared by `amp` and `capy`.
- `shared/sessions/` — shared session-list helpers used by `ascend`, `feed`, `canvas`, `swarm`, and `council`.

---

## Install & Pick Which Plugins You Want

### Option 1: Install from Git (Recommended)

From a terminal on your Pi Roam host:

```sh
pi-roam plugin install git:github.com/thelaggingway/pi-roam-plugins
pi-roam apply
```

Or from the Pi Roam web UI: open **Settings → Plugins → Add plugin**, paste `git:github.com/thelaggingway/pi-roam-plugins`, click **Look up**, review the 12 plugins, and click **Install**.

### Option 2: Install from a Local Checkout

```sh
git clone https://github.com/thelaggingway/pi-roam-plugins.git ~/code/pi-roam-plugins
cd ~/code/pi-roam-plugins
pi-roam plugin install "$PWD" --yes
pi-roam apply
```

### Pick and Choose Individual Plugins (Zero Restart)

Because this repository follows Pi Roam's multi-plugin suite layout (`package.json` `chord.plugins`), every plugin appears independently under **Settings → Plugins**:

- **In the UI:** Toggle any plugin **On** or **Off** in **Settings → Plugins** — Pi Roam hot-reloads affected facets live across open tabs with zero server restart.
- **From the CLI:**

```sh
# See every installed plugin and its state
pi-roam plugin list

# Example: use ONLY the tabbed Model Picker, Stats, and InstaBox Fleet on stock Pi Roam
pi-roam plugin off ascend feed swarm instabox-ui acp
pi-roam plugin on composer stats fleet.instabox
pi-roam apply

# Example: turn on optional plugins anytime
pi-roam plugin on council canvas amp capy
pi-roam apply
```

> **Dependency note:** Only `feed`, `swarm`, `council`, and `canvas` require `ascend` (they render as Ascend views). All other plugins (`composer`, `stats`, `instabox-ui`, `acp`, `fleet.instabox`, `amp`, `capy`) are **100% standalone** and work cleanly on stock Pi Roam (`/?app=pi.coding.app`).

### Per-Plugin Keyboard Shortcuts (Native Pi Roam Commands)

Every plugin bundles its own shortcuts via Pi Roam's native `command(self, ...)` API — installing only a subset of plugins registers **only** those plugins' shortcuts, and disabling a plugin removes its shortcuts immediately. View or rebind any shortcut live in **Settings → Keybindings** (or `keybindings.json`):

| Plugin | Default Shortcuts |
| --- | --- |
| `ascend` | `Alt+H` Home · `Alt+N` New session · `Alt+Shift+B` Toggle sidebar · `Alt+Z` Zen mode · `Alt+W` Close tab · `Alt+[` / `Alt+]` Prev/Next tab · `Alt+/` Search sessions · `Alt+,` Settings |
| `feed` | `Alt+F` Open Feed · `Alt+←` / `Alt+→` Previous/Next card |
| `swarm` | `Alt+T` Open Swarm |
| `council` | `Alt+O` Open Council |
| `canvas` | `Alt+C` Open Canvas |
| `composer` | `Alt+M` Open Model Picker |
| `stats` | `Alt+U` Open Stats |
| `instabox-ui` | `Alt+I` Open InstaBox |
| `acp` | `Alt+G` New ACP session |
| `fleet.instabox` | `Alt+B` Open InstaBox Fleet dashboard |
| `automations` | `Alt+S` Open Automations |
| `amp` | `Alt+A` Open Amp Threads |
| `capy` | `Alt+Y` Open Capy |

---

## Documentation

- [**ACP & Terms of Service Posture (`docs/ACP-TOS-COMPLIANCE.md`)**](docs/ACP-TOS-COMPLIANCE.md) — Why `acp` uses Architecture C (unmodified official ACP subprocesses, never `ModelProvider`), technical safeguards against credential sharing/extraction, and principles for adding future ACP clients.
- [**Testing & Independent Audit Ledger (`docs/TESTING.md`)**](docs/TESTING.md) — Complete record of static checks, unit/integration suites, live CLI handshakes, Playwright Firefox E2E walkthroughs, and independent Codex Astra security/OpenAPI audits and fixes.
- [**Production Deployment & Operations (`docs/DEPLOYMENT.md`)**](docs/DEPLOYMENT.md) — Step-by-step setup on a Pi Roam `1.10.0` host, native vs. ACP vs. CLI authentication flows, multi-machine linking via Tailscale SSH (`pi.ssh`) + `fleet.instabox`, SSH canary verification, and upgrade checklist.
- [**Starter Prompt Templates (`docs/PROMPT-TEMPLATES.md`)**](docs/PROMPT-TEMPLATES.md) — Four reusable native `pi.prompt` `/` templates (`/audit`, `/parallel-review`, `/handoff`, `/release-check`) ready to copy into `~/.config/pi/prompts/`.
- [**Screenshots Gallery (`docs/SCREENSHOTS.md`)**](docs/SCREENSHOTS.md) — All 41 Desktop (`1440×900`) and Smartphone (`390×844`) screenshots covering all 12 plugins.

---

## Development & Local Checks

Types and test helpers come directly from the locally installed Pi Roam `1.10.0` release (npm carries other versions only).

```sh
# 1. Install dev dependencies and link the installed Pi Roam 1.10.0 release
#    IMPORTANT: If node_modules/@earendil-works is already linked, remove it before running npm install
#    so npm does not prune the symlinked Pi Roam installation!
rm -rf node_modules/@earendil-works
npm install --ignore-scripts --legacy-peer-deps
npm run link

# 2. Run strict TypeScript, Biome lint/format, and Pi Roam manifest checks across all 12 plugins
npm run check

# 3. Run all server, supervisor, security, pagination, CLI, UI logic, worker, and pi-env tests
npm test

# 4. Run real-browser navigation, filter-parity, and warm-switch regression checks
npm run test:navigation
```

Run `npm run link` again after every Pi Roam upgrade.

---

## Security Principles

- **Zero secrets in git, SQLite, browser state, or logs:** External API keys (`amp`, `capy`, `vibe` API key, optional `fleet.instabox` API key) live exclusively in Pi Roam's server-only `Secrets` vault; CLI sessions stay in each official CLI's own `0700`/`0600` files.
- **Owner-only administrative surfaces:** Control planes, CLI runners, ACP provider login challenges, and cloud VM lifecycle mutations enforce server-side owner checks (`admitOwner` / `requireOwner`).
- **Fail-closed defaults:** `fleet.instabox` defaults to `deletionArmed: false` (audit-only mode) and never cascades a Pi Roam deletion directly to a cloud VM `DELETE`.
