# ACP Agents

`acp` is a standalone, zero-fork Pi Roam 1.10.0 plugin that runs **Google Antigravity (`agy acp`)** and **Mistral Vibe (`vibe-acp`)** (plus custom ACP binaries) as first-class Pi Roam things (`acp.provider` and `acp.session`) without modifying Pi Roam or registering them under `pi.providers.model-provider`.

## Architecture

- **`contract.ts`** (exported as `./contract` for embedding by downstream plugins such as `ascend`):
  - `AcpProviderKind` (`acp.provider`): harness config (`antigravity | mistral-vibe | custom`), local `ThisDevice` target, binary override, isolated `0700` `profileDir`, safe auth summary (zero secrets), cached models/modes/configOptions.
  - `AcpSessionKind` (`acp.session`): live streaming transcript, thinking, tool call/diff cards, permission & elicitation dialogs, model / `thought_level` / mode pickers, `Enter`-to-send (`Shift+Enter`/`Ctrl+Enter` for newlines), cancel, resume, fork, and usage/speed metrics.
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

### 2. Install and apply `acp`

```bash
# Install the plugin suite (then keep only `acp` enabled if desired):
pi-roam plugin install git:github.com/thelaggingway/pi-roam-plugins
pi-roam apply
```

### 3. First-time headless authentication

1. Open **Settings → Global Settings → `+ New here` → ACP Provider** (or from Stock Pi's sidebar **New → ACP Provider**).
2. Choose **Google Antigravity (`agy acp`)** or **Mistral Vibe (`vibe-acp`)** (leave profile directory blank to auto-create an isolated `0700` directory under Pi's data dir) and click **Make**.
3. Open the newly created provider directly in **Global Settings** (the full auth & catalog controls render right on its Settings face):
   - **Antigravity headless OAuth:** click **Start Headless OAuth Login**, open the generated `https://...` URL in your browser, sign in with your personal Google account, paste the authorization code into the input, and click **Submit Code** → **Refresh Models**.
   - **Mistral Vibe:** click **Start Vibe Setup** for official ACP `browser-auth-delegated` OIDC device sign-in (open the `https://auth.mistral.ai/oauth2/device/verify?user_code=...` link, approve in your browser, then click **Check Sign-In**), OR paste a Mistral API key in the **API key** box (stored encrypted in Pi Roam `Secrets`, never plaintext in SQLite) → **Refresh Models**.
4. Create an **ACP Session** (via Ascend's Home ACP tab or `+` → **ACP Session**), pick your provider and working folder, and start prompting.

## Development & Verification

```bash
npm run format      # Biome format
npm run check       # tsc --noEmit + Biome (--error-on-warnings) + pi-roam plugin check .
npm test            # Unit, supervisor, real CLI handshakes, server security, and Code Mode worker tests
node test/e2e-playwright.mjs  # Live Playwright Firefox E2E against a throwaway Pi Roam 1.10.0 server
```

### Session discovery

Context Hub can complete visible ACP session names in this workspace as `@acp:<slug>` and Pi sessions across projects as `@session:<slug>`. These are draft labels, not transcript imports, permissions or commands.

### Mobile and references

In Ascend on phones, tap the thread name for navigation, **Settings** for model, mode, folder and usage, or **+** for context, paste and attachments. Reading older messages folds an empty, idle composer when reading mode is enabled. Tap Reply to return. Thinking and individual tool calls start closed; expand them for streamed details and diffs. Permission and elicitation prompts remain separate and visible.

Type `@` and at least two characters of a title to find visible ACP sessions here, in Global or in accessible projects. The ACP composer also accepts `@acp:` prefixes. A completion inserts a plain `@acp:<slug>` reference, not the transcript, access rights or a command.

The rail reads a small `summary` under the same read permission instead of subscribing to every transcript. The page-to-Pi connection is separate from the CLI session. A disconnect can leave the outcome of an in-flight prompt unknown. Wait for reconnection and check the latest turn before resending. No prompt is automatically replayed by the UI.
