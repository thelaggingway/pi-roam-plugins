# Testing & Independent Audit Ledger

Every plugin in this repository is verified against **Pi Roam `1.10.0` (build `202612211633`)** through static checks, automated unit/integration tests, real CLI handshakes where applicable, live Playwright Firefox end-to-end walkthroughs, and independent read-only security/OpenAPI audits by **Codex (`gpt-6.3-astra`)**.

---

## 1. Automated Verification Summary

| Plugin Group | Static Checks (`tsc`, Biome, `pi-roam plugin check`) | Automated Tests (`npm test`) | Live / E2E Checks | Independent Audit |
| --- | --- | --- | --- | --- |
| **Core Shell & UI Suite (10 plugins):** `ascend`, `feed`, `swarm`, `council`, `canvas`, `composer`, `stats`, `instabox-ui`, `amp`, `capy` | `tsc` 0 errors · Biome 0 errors · `pi-roam plugin check` 0 errors | **115/115 pass** (22 suites: triage, hover quick-actions, GitHub PR link capture & owner-gated `gh` status pills, smarter snooze wake & settle auto-unpin, leading-emoji badges, labels, BTW context digest & handoff draft, Preview URL validation, custom appearance, host resource monitor, compaction budget/live transcript fallback/radial fill math, global default compaction `HarnessSettings` worker integration, per-turn `AnswerFoot` TTFT/TPS matching, `@preset` compaction, sidebar tree/multi-select statuses/time filters/bulk eligibility, `ascend__triage__*` non-destructive worker tools & dual-principal auth, Swarm brief incl. Shared Box worktrees & ACP Brains/Hands, Model Picker 5,000-model pagination/search/favorites, Feed deck & next-action cues, Stats history refresh coalescing + slow-op tool timing, Instabox CLI/redaction/blocked `keys`, Amp/Capy pagination & SSE relay) + **14/14 real Chromium navigation, triage, & filter-parity checks (`npm run test:navigation`)** | Matched 5-arm Firefox VM benchmark (`4d0d779` BEFORE vs `cbaff15` AFTER: sidebar kept `0% → 100%`, sidebar blank `24–80 ms → 0 ms`, 362-model picker open `165 → 50 ms` with `145 → 0 ms` freeze, provider tab `78 → 8 ms`, console warnings `12 → 0`) + full 12-plugin Desktop (`1440×900`), half-screen (`900×900`), and Smartphone (`390×844`) Playwright Firefox checks — 0 page/console errors | Codex Astra Audits #1, #4, & #5 (perf/responsiveness + `ascend__triage` security) completed; all P0, P1 & P2 findings fixed & regression-tested |
| **`acp`** (`acp/`) | `tsc` 0 errors · Biome 0 errors / 0 warnings · `pi-roam plugin check` **0 findings** | **16/16 pass** (6 suites) | Live production signed-in ACP v1 E2E prompts passed against **`agy 1.6.3`** (Google Antigravity headless OAuth, 23 models, `ANTIGRAVITY_OK`) and **`vibe-acp 3.2.8`** (Mistral Vibe delegated OIDC `browser-auth-delegated`, `MISTRAL_OK`) + Playwright Firefox E2E — **0 console/page errors** | Codex Astra Audit #2 completed; all 9 security & ACP protocol findings fixed & regression-tested |
| **`fleet.instabox`** (`fleet-instabox/`) | `tsc` 0 errors · Biome 0 errors / 0 warnings · `pi-roam plugin check` **0 findings** | **16/16 pass** (7 suites, incl. **5/5 official `machineConnectorCases`**, OpenAPI `universal` default + `vcpus`/`memMiB`/labels, CA `HostKeyAlias` verification, and concurrent multi-thread shared-box `*` mode) | Live production 1-box InstaBox SSH canary passed (`resume` → `connection-info` `@cert-authority` `ssh.instabox.sh` strict verification → automatic `pi-env` upload & SHA-256 verify → `hello` → clean `suspend`) + Playwright Firefox E2E — **0 console/page errors** | Codex Astra Audit #3 completed against live InstaBox OpenAPI v1 spec; all P0 & P1 findings fixed & regression-tested |

**Combined automated test suite:** **147/147 unit & integration tests passing across 35 suites** (`npm test`) + **14/14 real-browser navigation, triage, & filter-parity checks** (`npm run test:navigation`) against Pi Roam `1.10.0` (`npm run check && npm test && npm run test:navigation`).

---

## 2. Independent Codex Astra Audits & Fixes Applied

### Audit 1 — Initial UI Suite (`ascend`, `instabox-ui`, `amp`, `capy`, `stats`, `composer`, `feed`, `canvas`, `swarm`/`council`)
- **Verified clean:** All 22 distinct Pi Roam `1.10.0` import paths resolved cleanly; `admitOwner`, `untraced`, SSE admission checks, server-only `Secrets` vault, `MeModalRoute`, `PreferenceSections`, and `HarnessPlugins` `afterResponse` hooks all matched installed Pi Roam docs.
- **Removed:** Unverified `hoplite` prototype (no public API spec; removed cleanly with zero remaining references).
- **Fixed (4 findings):**
  1. **Critical — Unsafe Instabox command discovery (`instabox-ui/cli.server.ts`, `cli-help.ts`):** Replaced shell-completion walking (`__complete ... <cmd>` + `-h`, which on a signed-in account could execute `instabox ssh <machine> -h`) with read-only `instabox help <group>` parsing (`Commands:` blocks). Added regression test where `__complete` returns live sandbox names and `ssh` fails loudly if ever invoked.
  2. **High — Secret retention in CLI run history (`instabox-ui/cli.server.ts`, `cli-help.ts`):** Added `redactArgv` and `redactOutput` scrubbing `secrets set NAME=VALUE`, sensitive flags, `ibk_*`, `whsec_*`, `sk-*`, `_token=`, Bearer headers, JSON secret fields, and PEM private keys before storing/broadcasting runs.
  3. **High — Amp live chat pagination (`shared/service/upstream-service.server.ts`):** Updated `followed()` to walk Amp's `nextCursor` (`limit=100`, up to 50 pages) and drop stale page-1 ETags on multi-page threads so messages past #50 stream live.
  4. **Medium — Capy transcript pagination (`capy/views.tsx`):** Updated `Conversation` to walk Capy's directional `after` cursor (`limit=200`, up to 25 pages) before merging live SSE events.

### Audit 2 — `acp` (`acp/`)
- **Verified clean:** Zero Pi Roam API fabrications and zero Architecture C / TOS design violations.
- **Fixed (9 findings):**
  1. **Critical — Unprobed `custom` Antigravity wrapper bypass:** `supervisor.ts` now checks `initialize` `agentInfo` on every live session startup *before* `session/new`/`session/resume`, persists detection, and tears down immediately if caller is not the owner.
  2. **Critical — ACP v2 incompatibility:** Switched `acp/client.ts` to explicit, spec-accurate **ACP v1** negotiation (matching both real `agy 1.6.1` and `vibe-acp 3.2.7`) and rejects unsupported protocol versions.
  3. **High — Fail-open folder authorization:** Removed `"this-device"` sentinel and raw `fs.stat` fallback; `server.ts` fails closed whenever `ThisDevice`/`placeReachNow`/`reachMachine` cannot authorize the folder.
  4. **High — Persisted login URLs/device codes:** Removed `loginUrl`/`userCode` from SQLite and viewer-readable state; kept active challenges strictly in server memory behind owner-gated `startLogin`/`getLoginChallenge`.
  5. **High — Secret leakage in stderr & React state:** Added `acp/redact.ts` scrubbing tokens/keys/OAuth URLs from all stderr tails and probe errors; converted API key & auth code inputs in `web-provider.tsx` to uncontrolled `useRef` cleared on submit.
  6. **High — Non-atomic `profileDir` check & blind `chmod 0700`:** Serialized overlap check + insert inside one SQLite `self.tx(...)`, refused system/`$HOME` roots, and applied `0700` only to newly created directories.
  7. **High — Session maker provenance:** Tightened `resolveSessionMakerOnServer` to require an exclusive single-person session (zero groups, single person in `ShareList`, verified maker/owner row).
  8. **Medium — Login cleanup & pre-dispatch NDJSON cap:** Escalated `stopLogin` `SIGTERM → SIGKILL` on `-pid`; checked `rawLine.length > maxLineBytes` before decoding/dispatching.
  9. **Medium — Concurrent permissions/elicitations:** Replaced single pending resolver slots with `Map<requestId, PendingResolver>` + FIFO display queues.

### Audit 3 — `fleet.instabox` (`fleet-instabox/`)
- **Verified clean:** Pi Roam `Machine` v1, `MachineHosts`, `MachineEnvs`, `HarnessPlugins`, `Secrets`, and owner authorization (`requireOwner`, `admitOwner`, non-cascading `deleted` hook) all matched installed Pi Roam `1.10.0` contracts.
- **Fixed (P0 & P1 findings against live `https://api.instabox.sh/v1/openapi.json`):**
  1. **P0 — Real OpenAPI schemas:** `POST /v1/machines` sends `templateId` and `autoSuspendAfterSeconds`; suspend/resume/start/delete send `Idempotency-Key`; `/start` is used for `stopped` sandboxes; operations parse top-level `state` (`queued`/`running`/`succeeded`/`failed`); `DELETE` polls HTTP 202 operations to `succeeded` before marking deleted. Mock API updated to strictly enforce these shapes.
  2. **P0 — Stale cleanup invalidation:** Any `wake()` or `acquireWorkLease()` resets `cleanupStatus = "unverified"` and `verifiedGeneration = 0`; `requestDelete()` rechecks `clean` + matching `verifiedGeneration` + zero active leases and fences generation before `DELETE`; `cleanup.ts` fails closed on git branch enumeration errors.
  3. **P1 — CLI auth (`Bearer` + 401 refresh):** Sends `Authorization: Bearer` for local CLI session tokens (keeping `X-API-Key` for `ibk_*` keys), respects stored `serverUrl`, and refreshes once via `instabox whoami --json --quiet` on HTTP 401.
  4. **P1 — SSH caching, `hostTrust`, and `backgroundActive`:** Single-flight caches minted SSH token + `0600` temp SSH config + `known_hosts` per `(machine, generation)`, unlinks stale files on rotation/pause/delete/shutdown, populates `known_hosts` from `hostTrust` (failing closed if missing), and requires `backgroundActive === true` for passive connections.
  5. **P1 — Periodic lease renewal & startup reconciliation:** Renews active leases periodically (~120s for 300s TTL) for >5 min tools, releases on worker shutdown, and reconciles stale non-zero lease counts on server startup.
  6. **P1 — Pause generation order & secret scrubbing:** Bumps and persists `generation` + disconnects keeper *before* `/suspend`; scrubs `ibk_*`/`ibssh_*`/Bearer/token usernames from stderr/errors; switched API key input to uncontrolled `useRef`.

### Audit 4 — Diff Audit (`0c41e40^..a20ddd8`: Ascend Streamline, Swarm/Council Split, BTW, T3 Filters, Tabbed Model Picker, `yash.` Prefix Removal)
- **Verified clean:** Zero P0 issues, zero CSS injection in custom appearance/wallpaper, zero stale `yash.`/`yash__` references, and zero Architecture C / Antigravity TOS bypasses across `shared/acp-bridge.ts`, `composer/model-picker.tsx`, `ascend/home.tsx`, `swarm/brief.ts`, and `acp/`.
- **Fixed (2 P1 + 5 P2 findings):**
  1. **P1 — Bulk action candidate scoping & working-child protection (`ascend/tree.ts`, `ascend/session-list.tsx`):** Added `matchedSessionsOf` so bulk Settle/Archive operates strictly on directly matching sessions (never sweeping in a non-matching parent displayed only for a matching child), and passed all live sessions into `filterBulkEligibleSessions` so filtered-out working/waiting children always protect their parent.
  2. **P1 — Unsupported controls on Swarm ACP lanes (`swarm/swarm.tsx`):** Disabled/hid Tools, Context, and Machine controls when an ACP runtime is selected (resetting to `all`/`fresh`/local and explaining clearly that ACP lanes use the ACP provider's own tools, fresh context, and local host).
  3. **P2 — Live eligibility re-check & explicit archive permission errors (`ascend/session-list.tsx`):** `BulkConfirmSheet` now recomputes eligibility live at confirm time and throws a clear error instead of silently skipping when project archive permissions are still loading or missing.
  4. **P2 — BTW link failure cleanup & initial submit retry (`ascend/btw-pane.tsx`):** Checks `setBtw()` return value (preserving draft + archiving orphaned BTW workspace on failure) and adds a **Retry sending** button if the initial seeded prompt fails.
  5. **P2 — BTW digest 8,000-char ceiling (`ascend/btw-digest.ts`):** Bounded tool paths (`120` chars), tool hint suffixes (`300` chars), and enforced the `8,000`-char ceiling strictly even on a single oversized turn.
  6. **P2 — Archived view filter clarity (`ascend/session-list.tsx`):** Applied `filter.projects` alongside `filter.query` in `Archived` and surfaced a clear note whenever live-only filters (time, group, label, machine) are active alongside Archived.
  7. **P2 — Plugin rename upgrade guidance (`docs/DEPLOYMENT.md`):** Documented table/preference/ACP profile path migration notes for hosts upgrading from pre-rename `yash.*` IDs.

---

## 3. Live Production Verification (2026-12-23)

- **Real paid InstaBox cloud lifecycle & SSH gateway canary (`fleet.instabox`):** Verified live on `pi-roam` against a real InstaBox sandbox (`resume` → `connection-info` `@cert-authority` `ssh.instabox.sh` strict OpenSSH verification → automatic `pi-env` binary deploy & SHA-256 verification → `hello` → clean `suspend`). Cloud deletion remains in audit-only mode (`deletionArmed: false`) by default until explicitly armed.
- **Real signed-in `agy acp` and `vibe-acp` turns (`acp`):** Verified live end-to-end on production against `agy 1.6.3` (23 models, `ANTIGRAVITY_OK`) and `vibe-acp 3.2.8` (delegated OIDC `browser-auth-delegated`, `MISTRAL_OK`).
- **Real AmpCode & Capy accounts (`amp`, `capy`):** Vault keys configured and plugins enabled live; note that Amp's thread usage endpoint requires M2M OAuth (personal tokens won't populate that tab).
