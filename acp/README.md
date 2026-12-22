# ACP Agents

`yash.acp` is a standalone, zero-fork Pi Roam 1.10.0 plugin that runs **Google Antigravity (`agy acp`)** and **Mistral Vibe (`vibe-acp`)** (plus custom ACP binaries) as first-class Pi Roam things (`yash.acp.provider` and `yash.acp.session`) without modifying Pi Roam or registering them under `pi.providers.model-provider`.

## Architecture

- **`contract.ts`** (exported as `./contract` for embedding by downstream plugins such as `yash.ascend`):
  - `AcpProviderKind` (`yash.acp.provider`): harness config (`antigravity | mistral-vibe | custom`), local `ThisDevice` target, binary override, isolated `0700` `profileDir`, safe auth summary (zero secrets), cached models/modes/configOptions.
  - `AcpSessionKind` (`yash.acp.session`): live streaming transcript, thinking, tool call/diff cards, permission & elicitation dialogs, model / `thought_level` / mode pickers, cancel, resume, fork, and usage/speed metrics.
- **`acp/transport.ts`**: abstract NDJSON `AcpTransport` + `LocalSpawnTransport` (`detached: true`, `shell: false`, bounded line buffer, stderr tail, process-group kill `-pid`). Remote machine targets are explicitly refused on Pi Roam 1.10.0 because `MachineHost` does not yet expose remote `openProcess`, leaving a clean transport seam for a future `PiEnvProcessTransport`.
- **`acp/harness.ts`**: minimal allowlisted environments per harness (`GEMINI_HOME`, `SSH_CONNECTION` fallback, file token storage flags for `agy acp`; `VIBE_HOME`, file token store, optional `MISTRAL_API_KEY` from Pi Roam `Secrets` only for `vibe-acp`).
- **`acp/client.ts`**: JSON-RPC 2.0 ACP v1 client (`protocolVersion: 1`, matching both `agy 1.6.1` and `vibe-acp 3.2.7`), advertising `{ fs: { readTextFile: false, writeTextFile: false }, terminal: false, elicitation: { form: {} } }`, replying `-32601` to unknown agent requests, never auto-approving permissions, supporting concurrent permission/elicitation requests, `interaction_*` questions, `elicitation/create` (`qN` + `qN_other`), `thought_level` & legacy `thinking` / `field_meta.thinking_levels`, `usage_update`, `_session/retrying`, `-31001` rate limits, and `session/resume` over `session/load`.
- **`acp/redact.ts` & `store.ts` & `supervisor.ts` & `server.ts`**: SQLite persistence (zero plaintext secrets; active login URLs & device codes stay strictly in ephemeral server memory via owner-gated methods), secret scrubbing on subprocess stderr & persisted errors, startup recovery for interrupted turns, 40ms chunk batching, idle shutdown + transparent `session/resume` reconnect, crash mid-turn recovery, atomic canonical `profileDir` non-overlap check, fail-closed folder reachability check (`placeReachNow` + `reachMachine` + `reachablePath`), and strict single-owner enforcement for Antigravity (including live `initialize` `agentInfo` verification on unprobed `custom` wrappers before `session/new` or `session/resume`).
- **`worker.ts`**: registers `thingTools` (`list`, `start`, `prompt`, `answer`, `status`, `stop`) behind Code Mode so native Pi sessions can delegate to ACP sessions (subject to the same single-owner Antigravity enforcement).
- **`web.tsx`**: `thingPage` views and make forms for providers and sessions, plus `CodingRailSections`, `CodingRailRows`, and `Recommended` integration.

## Strict Single-Owner Antigravity Policy (TOS Compliance)

Personal Google Antigravity OAuth logins (`harness === "antigravity"`, any `custom` provider whose binary basename is `agy`, or any provider whose `initialize` `agentInfo` identifies Antigravity) are restricted strictly to the person who created the provider:

- Direct calls (`person`): allowed only when `caller.person === provider.ownerPerson`.
- Agent delegation (`agent`): requires an exclusive single-person Pi session (zero groups, and only `provider.ownerPerson` across both direct and inherited roles in `ShareList`, with `rowHere: true` system maker/owner provenance). Shared sessions and another person's Pi sessions are refused.
- `server` or unresolvable callers: refused.
- `cancel` remains open to anyone holding the session's `stop` tick.
- Overlapping or identical canonical `profileDir` paths on the same machine are refused.

## Production Deployment on Pi Roam (`piroam` user)

### 1. Install `agy` and `vibe-acp` under the `piroam` service user

```bash
# Switch to the piroam service user
sudo -u piroam -H bash

# Install Google Antigravity CLI (`agy`) per Google's installer (verify `agy --version`)
agy --version

# Install Mistral Vibe (`vibe-acp`) via uv or a dedicated Python venv
uv tool install mistral-vibe
# (Or if uv hits a TLS middlebox, use Python venv:)
# python3 -m venv ~/.local/share/mistral-vibe-venv && \
#   ~/.local/share/mistral-vibe-venv/bin/pip install mistral-vibe && \
#   ln -sf ~/.local/share/mistral-vibe-venv/bin/vibe-acp ~/.local/bin/vibe-acp

vibe-acp --version
```

Ensure `~/.local/bin` is on the `PATH` of the `pi-roam` service environment.

### 2. Install and apply `yash.acp`

```bash
# From a local checkout:
pi-roam plugin check /path/to/pi-roam-acp
pi-roam plugin install /path/to/pi-roam-acp --yes
pi-roam apply
```

### 3. First-time headless authentication

1. Open Pi Roam's **Coding** app (`/?app=pi.coding.app`) and click **New -> ACP Provider**.
2. Choose **Google Antigravity (`agy acp`)** or **Mistral Vibe (`vibe-acp`)** (leave profile directory blank to auto-create an isolated `0700` directory under Pi's data dir).
3. **Antigravity headless OAuth:** click **Start Headless OAuth Login**, open the generated `https://...` URL in your browser, sign in with your personal Google account, paste the authorization code into the input, and click **Submit Code**. Then click **Refresh Models**.
4. **Mistral Vibe:** either enter your Mistral API key in the **API key** box (stored encrypted in Pi Roam `Secrets`, never plaintext in SQLite) or click **Start Vibe Setup** for device-code login. Then click **Refresh Models**.
5. Click **New -> ACP Session**, pick your provider and working folder, and start prompting.

## Development & Verification

```bash
npm run format      # Biome format
npm run check       # tsc --noEmit + Biome (--error-on-warnings) + pi-roam plugin check .
npm test            # Unit, supervisor, real CLI handshakes, server security, and Code Mode worker tests
node test/e2e-playwright.mjs  # Live Playwright Firefox E2E against a throwaway Pi Roam 1.10.0 server
```
