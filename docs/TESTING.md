# Testing and audit history

## 1. Current checks

Run these commands at the repository root with the installed Pi Roam 1.10.0 release linked. See [development setup](../README.md#development--local-checks).

| Command | Result on 2026-12-23 |
| --- | --- |
| `npm run format` | Biome checked 341 files without changes |
| `npm run check` | TypeScript and Biome passed. Pi Roam checked 19 manifests with no errors or README heading warnings |
| `npm test` | 160 passed across 44 suites, none skipped |
| `npm run test:navigation` | 14 passed across 3 suites, none skipped. Includes Chromium and supporting logic tests |

Pi Roam flags hyphenated tool namespaces for `auto-continue`, `instabox-ui` and `roam-api`. It also flags the release package because the repository links it locally and declares it as a peer dependency.

The suite covers Ascend triage and PR status, Feed, Swarm, the model picker, Stats, account integrations, ACP and Fleet machine behavior. It also exercises scheduling, policy locks, Git snapshots, retry limits, Executor, vision model selection and the v1 HTTP API and MCP client. See the [gallery](SCREENSHOTS.md) for the disposable Chromium walkthrough. No paid VM, real API key or signed-in service was needed for those captures.

The audit and live service results below are historical. Running the commands above does not repeat those external checks.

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

### Context Hub v1 — 2026-12-24

`npm run test:context` exercises the registry, owner connector parsers, native Home and session `@` completions, real session chip insertion, favorite persistence, explicit presets and workflow drafts. In Chromium, set `CHROMIUM_BIN` to the browser executable.

Release gate: 184 passed across 45 suites in an isolated source copy with the development `node_modules` linked from outside the copy. The original working tree layout produced a Stats test-plugin package-resolution error; no changes to Stats, Pi or dependencies. The run included `*/test/*.test.ts`, `shared/*/test/*.test.ts`, `context-hub/test/hub.browser.ts` and `composer/test/inline.browser.ts`, excluding tests named `against installed` (real ACP binaries). Additional disposable Pi walkthroughs with mock Antigravity and Mistral Vibe exercised the browser, `@devices`, explicit ACP model references, mobile bounds, provider removal and disabling Context Hub while keeping aliases working. Owner connector checks used live discovery and read-only searches plus sanitized response replay, not real agent prompts.

### Context Hub v1.1 — Executor app directory

Run the Executor tests with `node --import @earendil-works/pi-roam/v1/testing/register --test --test-force-exit executor/test/*.test.ts`. The mock CLI covers owner denial, filtering, bounded pagination, cache expiry, profile isolation and stale refresh/inspection races. Do not supply actual account data as fixtures.

Release validation: 202 checks passed in an isolated source copy, including a temporary Chromium walkthrough with a mock CLI (installed ACP probes excluded). The walkthrough verified no CLI calls on opening the directory, explicit Load, local filtering, Inspect, preview/insert and cached inline matching. After the last selection UI adjustment, the walkthrough passed again. A separate metadata-only replay of the live inventory parsed 56 of 56 entries; this is a snapshot, not a fixed catalog size.

### Inline Executor references — v1.2

`context-hub/test/auto-apps.browser.ts` uses a temporary mock CLI: a cold owner lookup with both preferences enabled loads one inventory, two typed queries select slug-only references, and neither query reaches the CLI. `executor/test/apps-server.test.ts` checks that a failed refresh blocks further automatic retries. Disposable Antigravity and Mistral Vibe mock sessions exercised Settings and Tab completion of `@firecrawl` → `@executor:firecrawl` without opening the directory.

### Inline InstaBox references — v1.2

`context-hub/test/fleet.browser.ts` creates a suspended mock registration, completes `@sleeping-box` and checks that VM resume, start and SSH-token counters remain zero. `fleet-instabox/test/references.test.ts` covers hidden records, name normalization, collisions and filtering before result limits. No production VM is used.

Combined release gate: 208/208 checks passed across 46 suites in an isolated source copy, including the native inline browser tests. As with v1.1, installed ACP binary probes were excluded.

### Session references — v1.3

`context-hub/test/places.browser.ts` creates a project and a named Pi session, then inserts `@session:deploy-fix` on Home. `hub.browser.ts` checks native chips separately. `named.test.ts` covers Unicode, collisions and filtering beyond 80 entries. Both disposable ACP mock walkthroughs selected a workspace session with `@acp` and verified slug-only insertion without sending. Isolated `npm run test:context`: 16/16 passed. The Executor inventory browser test also passed separately after stalling in the first parallel run.

### Project references — v1.3

The expanded `context-hub/test/places.browser.ts` uses a temporary project with a session, plus mock Antigravity and Mistral Vibe providers. It checks both `@project:shop-portal` and `@session:deploy-fix` in all three editors. The native test explicitly selects the Context group, not the built-in workspace chip of the same name. Full isolated suite: 211/211 across 46 suites, excluding installed-binary probes. No live prompts.

### Continuing after inline completion

`context-hub/test/auto-apps.browser.ts` presses Tab on Firecrawl and immediately types `and` without clicking or adding whitespace. The draft must read `Use @executor:firecrawl and`. `places.browser.ts` checks immediate typing after click and Tab in both mock ACP editors, including reuse of an existing trailing space.

### GitHub repository directory — v1.4

`github/test/*.test.ts` covers owner admission, denial to an editor, metadata filtering, limits, pagination, partial failure, single-flight, clearing, expiration and retry gating. `context-hub/test/places.browser.ts` uses a disposable `gh` on the test process PATH: no call on browsing, one fixed GET for the first opted-in lookup, no typed text in CLI arguments, matching local project and repository results, preview, Home and session insertion, both mock ACP agents, and clearing through Settings. No live GitHub data or model prompts required.

Release checks: `npm run check`, 225 non-browser tests (installed-agent probes excluded) and `npm run test:context` 16/16 passed. The initial parallel UI run timed out; the rerun waits for navigation and both same-name sources before selection.

### Knowledge

`npm run test:knowledge` uses a disposable server, loopback mock and Chromium (set `CHROMIUM_BIN` as for the other browser suites). Checks owner/private-session access, one-time owner reconciliation, linked updates, search, restart persistence, and desktop/phone editing. Does not require WeKnora or any production credential.

Knowledge API isolation: the disposable suite issues genuine keys in both namespaces, requires mutual rejection, checks signed-in owner management, stale revisions, secret filtering, legacy isolation, scoped writes, mock ingestion and ranking, revocation and archive approval. The browser test creates and dismisses a disposable read-only key on a phone. Never use production keys for these tests.
