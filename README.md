# pi-roam-plugins

A zero-fork plugin suite for **Pi Roam `1.10.0`** (build `202612211633`), organized as independent plugins in one repository so each plugin can be enabled, disabled, tested, and upgraded on its own without patching Pi Roam core.

## Plugins (11 total)

| Folder | Plugin ID | Role | Depends on |
| --- | --- | --- | --- |
| [`ascend/`](ascend/README.md) | `yash.ascend` | Unified workspace shell: Home, sidebar (filters, subagent & 1-level session nesting, right-click menu, flat colored groups, hidden-when-empty pinned tabs), five layouts, seven backgrounds, Views switcher with 3-column Settings grid | — |
| [`feed/`](feed/README.md) | `yash.feed` | Action-first triage feed (sessions waiting on you first) | `yash.ascend` |
| [`canvas/`](canvas/README.md) | `yash.canvas` | Spatial board showing every session and its subagents | `yash.ascend` |
| [`teams/`](teams/README.md) | `yash.teams` | Multi-model councils and swarms | `yash.ascend` |
| [`composer/`](composer/README.md) | `yash.composer` | One-press `@alias` model presets beside Pi's model picker + native `preferenceSection` | — |
| [`stats/`](stats/README.md) | `yash.stats` | Per-session speed/TTFT/context breakdown chip + cross-session usage & cost history charts (intentionally separate from Ascend so UI changes cannot disrupt usage recording) | — |
| [`instabox-ui/`](instabox-ui/README.md) | `yash.instabox-ui` | InstaBox fleet management UI backed by the local authenticated `instabox` CLI (sandboxes, snapshots, ports, secrets, and read-only `instabox help` command catalogue with secret redaction) | — |
| [`amp/`](amp/README.md) | `yash.amp` | Live AmpCode threads via server-side Secrets vault & cursor-paginated ETag streaming | — |
| [`capy/`](capy/README.md) | `yash.capy` | Live Capy folders, needs-you queue, captain SSE chat (with directional cursor pagination), and usage | — |
| [`acp/`](acp/README.md) | `yash.acp` | Standalone **Agent Client Protocol (ACP v1)** plugin supervising unmodified `agy acp` (Google Antigravity) and `vibe-acp` (Mistral Vibe) subprocesses, with strict single-owner Antigravity TOS enforcement and Code Mode `thingTools` delegation | — |
| [`fleet-instabox/`](fleet-instabox/README.md) | `fleet.instabox` | Native Pi Roam `Machine` v1 execution provider for ephemeral InstaBox cloud sandboxes (strictly non-waking passive reads, `beforeTool` single-flight wake + activity leases, `0600` SSH launcher with `hostTrust` `known_hosts`, fail-closed 48h deletion gate in audit-only default) | — |

### Shared Modules
- `shared/service/` — server-side Secrets vault, `admitOwner` admission, cursor-paginated ETag polling, and SSE relay shared by `yash.amp` and `yash.capy`.
- `shared/sessions/` — shared session-list helpers used by `yash.ascend`, `yash.feed`, `yash.canvas`, and `yash.teams`.

## Documentation

- [**ACP & Terms of Service Posture (`docs/ACP-TOS-COMPLIANCE.md`)**](docs/ACP-TOS-COMPLIANCE.md) — Why `yash.acp` uses Architecture C (unmodified official ACP subprocesses, never `ModelProvider`), technical safeguards against credential sharing/extraction, and principles for adding future ACP clients.
- [**Testing & Independent Audit Ledger (`docs/TESTING.md`)**](docs/TESTING.md) — Complete record of static checks, unit/integration suites, live CLI handshakes, Playwright Firefox E2E walkthroughs, and all three independent Codex Astra security/OpenAPI audits and fixes.
- [**Production Deployment & Operations (`docs/DEPLOYMENT.md`)**](docs/DEPLOYMENT.md) — Step-by-step setup on a Pi Roam `1.10.0` host, native vs. ACP vs. CLI authentication flows, SSH canary verification for `fleet.instabox`, and upgrade checklist.

## Quickstart (Development & Local Checks)

Types and test helpers come directly from the locally installed Pi Roam `1.10.0` release (npm carries other versions only).

```sh
# 1. Install dev dependencies (without pulling mismatched peer packages) and link installed Pi Roam 1.10.0
npm install --ignore-scripts
npm run link

# 2. Run strict TypeScript, Biome lint/format, and Pi Roam manifest checks across all 11 plugins
npm run check

# 3. Run all server, supervisor, security, pagination, CLI, and pi-env integration tests
npm test
```

Run `npm run link` again after every Pi Roam upgrade.

## Installing on a Pi Roam Server

```sh
ln -sfn "$PWD" ~/.config/pi/server/default/plugins/pi-roam-plugins
pi-roam plugin check "$PWD"
pi-roam apply
pi-roam plugin list
```

Disable any individual plugin at any time without affecting unrelated plugins:

```sh
pi-roam plugin off yash.<name>
```

## Security Principles

- **Zero secrets in git, SQLite, browser state, or logs:** External API keys (`amp`, `capy`, `vibe` API key, optional `fleet.instabox` API key) live exclusively in Pi Roam's server-only `Secrets` vault; CLI sessions stay in each official CLI's own `0700`/`0600` files.
- **Owner-only administrative surfaces:** Control planes, CLI runners, ACP provider login challenges, and cloud VM lifecycle mutations enforce server-side owner checks (`admitOwner` / `requireOwner`).
- **Fail-closed defaults:** `fleet.instabox` defaults to `deletionArmed: false` (audit-only mode) and never cascades a Pi Roam deletion directly to a cloud VM `DELETE`.
