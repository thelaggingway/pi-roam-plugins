# Testing & Independent Audit Ledger

Every plugin in this repository is verified against **Pi Roam `1.10.0` (build `202612211633`)** through static checks, automated unit/integration tests, real CLI handshakes where applicable, live Playwright Firefox end-to-end walkthroughs, and independent read-only security/OpenAPI audits by **Codex (`gpt-6.3-astra`)**.

---

## 1. Automated Verification Summary

| Plugin Group | Static Checks (`tsc`, Biome, `pi-roam plugin check`) | Automated Tests (`npm test`) | Live / E2E Checks | Independent Audit |
| --- | --- | --- | --- | --- |
| **Core Shell & UI Suite (10 plugins):** `ascend`, `feed`, `swarm`, `council`, `canvas`, `composer`, `stats`, `instabox-ui`, `amp`, `capy` | `tsc` 0 errors · Biome 0 errors · `pi-roam plugin check` 0 errors | **67/67 pass** (14 suites: triage, labels, BTW context digest, custom appearance, sidebar tree/multi-select statuses/time filters/bulk eligibility, Swarm brief, Model Picker tabs/search/favorites, Feed deck, Stats, Instabox CLI & redaction, Amp/Capy pagination & SSE relay) | Live preview VM (`pi-roam apply` + Firefox walkthrough across Ascend Ridge shell, Home Pi+ACP launch, Feed single-row switcher & empty states, Swarm/Council split, Side chat BTW, custom colors & wallpaper, T3-style sidebar filters & Saved Lenses, tabbed Model Picker + `+` Add Provider, real `instabox` CLI catalogue, live Bifrost sessions in `stats`) | Codex Astra Audit #1 completed (4 findings fixed); Audit #4 covering streamline/Swarm/BTW/filters/picker/rename |
| **`acp`** (`acp/`) | `tsc` 0 errors · Biome 0 errors / 0 warnings · `pi-roam plugin check` **0 findings** | **16/16 pass** (6 suites) | Real unauthenticated ACP v1 `initialize` handshakes against **`agy 1.6.1`** and **`vibe-acp 3.2.7`**; live Pi Roam `1.10.0` apply + Playwright Firefox E2E (provider create, model refresh, rail row, streaming thinking + tool diff + live permission approval, usage footer, model/`thought_level` switch) — **0 console/page errors** | Codex Astra Audit #2 completed; all 9 security & ACP protocol findings fixed & regression-tested |
| **`fleet.instabox`** (`fleet-instabox/`) | `tsc` 0 errors · Biome 0 errors / 0 warnings · `pi-roam plugin check` **0 findings** | **14/14 pass** (7 suites, incl. **5/5 official `machineConnectorCases`**) | Real bundled `@earendil-works/pi-env` stdio loopback execution; live Pi Roam `1.10.0` apply + Playwright Firefox E2E (owner sign-in, controller config, attach paused box with `resumeCount === 0`, Wake → Pause → Wake → Settle → Verify Cleanup → audit-only Delete blocked with `deleteCount === 0`) — **0 console/page errors** | Codex Astra Audit #3 completed against live InstaBox OpenAPI v1 spec; all P0 & P1 findings fixed & regression-tested |

**Combined automated test suite:** **97/97 tests passing across 27 suites** against Pi Roam `1.10.0` (`npm run check && npm test`).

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

---

## 3. What Remains Untested Until Live Production Account Sign-In

- **Real paid InstaBox cloud lifecycle & SSH gateway canary (`fleet.instabox`):** All `fleet.instabox` tests ran against the OpenAPI-strict mock API + real local bundled `pi-env` stdio loopback. Before arming cloud deletion (`deletionArmed: true`), run the 1-box SSH canary checklist in [`docs/DEPLOYMENT.md`](DEPLOYMENT.md).
- **Real signed-in `agy acp` and `vibe-acp` turns (`acp`):** Real binaries were verified through unauthenticated `initialize` handshakes; full signed-in turns run once authenticated on your Pi Roam host.
- **Real AmpCode & Capy accounts (`amp`, `capy`):** Verified against real endpoints rejecting a fake key + mock pagination/SSE; live data verification happens once you add your real API keys in Pi Roam's Connection tab. Note that Amp's thread usage endpoint requires M2M OAuth (personal tokens won't populate that tab).
