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
- **`worker.ts`**: registers `thingTools` (`list`, `start`, `prompt`, `answer`, `status`, `history`, `stop`) behind Code Mode so native Pi sessions can delegate to ACP sessions (subject to the same single-owner Antigravity enforcement).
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

Context Hub can complete visible ACP session names here, in Global or in accessible projects as `@acp:<slug>` and Pi sessions across projects as `@session:<slug>`. These are draft labels, not transcript imports, permissions or commands.

### Mobile and references

In Ascend on phones, tap the thread name for navigation, the **model/status pill** for model, mode, folder and usage, or **+** for context, paste and attachments. Reading older messages folds an empty, idle composer when reading mode is enabled. Tap Reply to return. Thinking and individual tool calls start closed; expand them for streamed details and diffs. Permission and elicitation prompts remain separate and visible.

Type `@` and at least two characters of a title to find visible ACP sessions here, in Global or in accessible projects. The ACP composer also accepts `@acp:` prefixes. A completion inserts a plain `@acp:<slug>` reference, not the transcript, access rights or a command.

The rail reads a small `summary` under the same read permission instead of subscribing to every transcript. The page-to-Pi connection is separate from the CLI session. A disconnect can leave the outcome of an in-flight prompt unknown. Wait for reconnection and check the latest turn before resending. No prompt is automatically replayed by the UI.

### Activity, follow-ups and recovery

A single tool starts closed. Multiple calls in one assistant turn become a single activity group with counts by type, current activity and failures. Expand a group, then a tool for its complete streamed details. Approval prompts remain outside the group. Tap the model pill for supported controls, resume/fork, usage and diagnostics. Unsupported/unknown readings aren't treated as measured costs.

During a turn, **Queue** accepts up to 20 text follow-ups. Pause, remove, or move one back to the composer to edit. Files require a direct send. Automatic dispatch is local to the mounted chat, only after the expected successful assistant turn. Stop, failed or uncertain delivery and reconnect interruptions require review. A queue restored after navigating away always starts held. Check for duplicate delivery before resuming; after a cancelled/error turn use Edit in composer to send deliberately. Draft and queue snapshots are page-memory-only (20 recent threads, 30-minute expiry). Closing/reloading the page loses them. Files aren't cached. Scroll position is best-effort within the page. No simulated steering.

### Native Inbox

Eligible provider owners receive a Pi Roam approval request for live permission and elicitation prompts. A request expires after 15 minutes. Only the current provider owner with the operate permission can apply it. Live prompt identity and offered choices are rechecked, and superseded requests cannot grant anything. An already-handled card may remain in the Inbox until expiry. If the request can't be represented in full, use the live chat. An Inbox decline is not permission to act.

### Opt-in delegation from ACP

1. Save exact Pi or ACP model aliases in Composer. Use a provider and account whose terms permit external MCP servers and the intended delegation. This feature requires a supported local CLI with resumable ACP sessions and standard stdio MCP support, and a host supporting Unix sockets.
2. In a supported ACP chat as the provider owner, select **+ → Delegate** before sending. This arms **one turn**. While armed, picking a preset inserts the alias as text instead of changing the current model. Example: `Use roam_delegate to launch @research to review the proposal. Ask to read the final reply when done.` Merely pasting an alias or opening a draft cannot initiate delegation.
3. Review each proposal in that chat. **Approve once** rechecks permissions and the selected preset; **Deny** rejects it. The MCP server accepts no API key and has no general access to Pi. The local socket is only a proposal channel, not proof of who submitted a proposal. Treat prompts as untrusted; inspect the model, destination, folder and text. An ACP child uses this workspace and folder (workspace visibility applies); a native Pi child defaults to private scratch. Only the reviewing owner can select Fleet placement (below). A read shares status and up to 4,000 characters of the latest final answer with the calling ACP provider, not a transcript or reasoning. Open children from **Delegated threads**.
4. **Revoke** closes the bridge and blocks further launch steps after an in-flight check, provision, preparation or session creation. It cannot undo a call already sent. Stop running children separately. Proposals expire in 90 seconds. The bridge closes after the turn or 15 minutes, with at most 32 requests per turn, four simultaneous pending proposals and four children per parent registry. Handles are in server memory only; they don't survive a plugin reload. Only this parent's registered children can be listed, read, sent child follow-ups or stopped. A separate `existing` proposal can request a reviewed send to a native session UUID; it cannot read, list or stop the destination. The bridge does not arm children, grant Pi permissions, bypass native approvals, or expose a global thread directory. Children retain their own configured tools. Native Pi → ACP delegation still uses `acp.session` worker tools.

No changes to Pi, Pi Roam or agent binaries. Support depends on each installed CLI honoring `mcpServers` on new/resumed sessions. Disabling or ignoring an MCP server does not trigger any alternate credential path. Mock tests are not certification of provider terms or live support.

### Native Pi working environment

On **+ → Delegate** launch approval for a native preset, or **+ → Send to Pi → New private Pi thread**, review the prompt and **Pi working environment** before approving. The signed-in ACP provider owner must also own Pi to use Fleet. No Local tools grant is needed. The ACP runtime and ACP children stay on the host. Neither prompt text nor a model proposal can select placement.

- **Private scratch** is the default. Send to Pi also retains the separate current host folder option.
- **New dedicated InstaBox** provisions a VM using Fleet’s default snapshot or template and auto-suspend interval. This may incur charges.
- **Existing shared InstaBox** requires an existing shared VM and an absolute Git repository path inside its configured workspace (default `/data/workspace`). The repo must have a commit and a writable parent. Fleet wakes the VM if needed and prepares a unique worktree. The Pi conversation stays private, but files are accessible to other threads on the VM.

- **New shared InstaBox** provisions a billable shared VM for the first child from the Fleet default snapshot. It must contain a committed checkout under `/data/workspace`. Nothing is cloned from the host. For subsequent children choose **Existing shared InstaBox** and select that same VM.

Selection and discovery do not wake or create anything. Deny rejects the request. No fallback to another VM or the host occurs on failure. If provisioning, preparation or delivery fails or is interrupted, inspect Fleet, worktrees and created threads before retrying; resources may remain. This is a launch choice, not a Context Hub reference or a grant to the ACP agent.

### CLI tools, delegation and thread links

- If the host PATH uses `~/.local/share/mise/shims`, ACP puts the host's global Node and GitHub CLI executable directories just before those shims. Start a new harness process after updating. By default HOME and XDG are isolated; no login or Pi API key is copied. Test with `gh --version`, `node --version`, and `roam --help`. Use Local tools below to reuse host CLI sign-ins on trusted work. For isolated work use only a separately authorized, least-privilege login. All sessions sharing that provider may use its credentials. Do not sign a shared profile into a personal account.
- Typing `@roam ` in a supported ACP session offers **Enable delegation**. It does not launch anything. Enabling adds a routing instruction for the next send; review each proposal as described above.
- In native Pi, `acp__session__history({session: link})` reads the latest ten turns of an authorized ACP session. Use `before` from the result for earlier pages. The reader uses only the local ID, not a network request. It requires Read (Viewer); a pasted URL does not confer a role. The existing Context Hub session picker remains a plain reference. Turn previews stop at 2,000 characters; raw tool payloads, attachments and thinking are not included.

### Local tools (one send or this thread)

Use **+ → Local tools** in an idle private ACP thread. Review the installation, working directory and any optional MCP commands, then check **Allow host account access**. Send directly for one turn, or select **Keep on for this thread**. The visible **Local tools on** banner has a **Turn off** button; using it during a local turn also stops that process. Only the signed-in machine owner using their own provider on This device is eligible. The session must have no other party, including inherited grants. A shared workspace may require starting a separate private thread. Don't remove other people's access merely to run a test.

- **Trust boundary:** the provider, project, tools and subprocesses can act as the host Unix account, including reading and copying its credentials. Use only trusted models, history and code. Ordinary profile isolation is not an OS sandbox either. Never ask tools to dump secrets. Normal sandbox/network approvals are still required. Stopping a process cannot revoke copied data, external actions or detached processes. Output may remain in the provider and ACP histories and be visible after future sharing. Known token patterns are masked on local snapshots, not arbitrary secrets.
- An unclaimed review expires in five minutes. Thread mode stays in server memory across navigation and browser reloads, not in drafts, browser storage or SQLite. Only deliberate signed-in owner sends with the current thread selection use it. Queued messages, worker prompts, API callers and other threads never inherit it. Off, a sharing change, a plugin reload or server restart clears the grant. A changed executable, folder or selected MCP configuration requires review again. Sandbox decisions and Delegate remain separate. Local mode starts a fresh process and closes it after this prompt. Changes to session sharing or owner access stop the local process. A later turn with local access off uses isolated roots; it may resume the same conversation. No changes to provider setup, OAuth or discovery. Do not combine with the one-turn GitHub token.
- Supported installations: standard `agy` or `vibe-acp` in `~/.local/bin`, `/usr/local/bin` or `/usr/bin`, with a private owner profile. No arbitrary binary override or custom harness. `acp/harness.ts` keeps the process environment allowlist but restores host HOME and absolute XDG roots, so `gh`, `executor` and `instabox` can use their existing file-backed sign-ins. Antigravity login, isolated turns and Local tools use the same private `<profile>/.gemini/antigravity-cli` directory. With host HOME restored, `--gemini-dir` must point to `<profile>/.gemini`, not `<profile>`. No login files are migrated. Local tools grants do not sign in to the ACP provider. If startup reports “Not sent: ACP authentication required”, check provider sign-in before resending the restored draft. Keep `GEMINI_HOME` and `VIBE_HOME` private. Host shell tokens, keychains and arbitrary environment variables are not imported. New harnesses must implement and test profile isolation before opting in.
- **Optional MCP:** select Executor to run `executor mcp` with the host CLI sign-in, scopes and upstream approvals, not an extra Pi per-call gate. Separately opt in to read eligible machine definitions from `~/.config/pi/mcp.json` on Linux. This is independent of native worker settings, not a grant of `pi.mcp.server.use`. Only selected literal root-managed `/usr/[local/]bin/mcp-*` or `*-mcp` commands with no arguments or `--stdio` qualify. No project configuration, HTTP, stored Pi OAuth, arbitrary args, headers, env or shell expansion. Commands use a clean environment in `/`; only Executor gets HOME/XDG. The reviewed subset is checked for changes before passing standard stdio descriptors on new/resume/load. Actual tool support depends on the client.
- **Optional local Roam command:** enable **Delegate** as well. In that turn, the first `roam` on PATH is a temporary proposal command, not the full REST CLI. `roam threads send <native-session-uuid> --prompt 'message'` asks for owner review. Alternatively propose `roam_delegate` action `existing` with `child` set to the same UUID and `text` to the message. Review the resolved destination and exact message before approving. The command never loads a Roam key or contacts a URL; other REST commands are unsupported. If the client filters PATH, denies the socket or ignores MCP, use Send to Pi directly instead. Do not grant broader credentials.

For live acceptance, check an authorized read-only operation on each intended account, then repeat after resume. Verify the provider account didn't switch, check one approved and one denied send to a disposable Pi thread, and check that the following unarmed turn has no local grant. A version string, mock transport or accepted submit alone does not prove provider execution.

### Operator controls in the ACP composer

- **+ → Send to Pi → Existing Pi thread**: paste a same-origin `/-/session/<uuid>` main thread URL (optional `?app=ascend.app`), review the thread, visibility and exact message, then send as yourself. Only a signed-in provider owner with native submit access can send. Review is bound to this sign-in, source, destination, visibility and message for five minutes. Busy destinations queue the text as a follow-up. Accepted means submitted, not completed. If delivery is uncertain inspect the destination before retrying. No agent gains access to its history.

- **+ → Send to Pi → New private Pi thread** works without an ACP turn, external MCP support, a `roam` API key or a `@roam` alias. The signed-in provider owner selects a saved native preset and reviews the draft. **Include recent text for review** adds up to six completed user/assistant texts (1,500 characters each). It excludes structured thought, system messages, attachments and raw tool records. Text itself may contain sensitive data; review and edit before **Create and send**. The private Pi session starts in scratch unless you select the current working folder or a Fleet placement above. The server checks the saved preset, model availability and any requested folder again. No thread role or automatic return channel is created.
- **+ → Share thread → Add access** opens Pi's standard per-thing Share controls. Select the receiving Pi session's agents and explicitly choose **Viewer**, not the default Participant. Viewer allows reading the session and **Stop**, not just viewing a filtered excerpt. This can make the receiving session private. Revoke the grant in the same dialog. A previous recipient may retain anything already read. Prefer the reviewed excerpt if ongoing access isn't needed.
- **+ → GitHub** (supported resumable providers, signed-in provider owner): provide a dedicated, short-lived, fine-grained token in the password field only. Select just the intended repositories and required permissions at GitHub. Start with read-only access. The plugin checks token format, not its scopes. **Send** supplies `GH_TOKEN` to a fresh harness process for this turn; login, discovery, delegation, queued and subsequent turns do not inherit this grant. Closing the turn shuts down that harness, not the credential at GitHub. Revoke at GitHub to invalidate it. The harness, its subprocesses, project code and external services may read or retain it. Do not use untrusted binaries, projects or shared sessions. The plugin does not save the field to drafts or the transcript; masking accidental echoes is not a security boundary. A CLI may filter environment variables before executing commands. Check an authorized read-only operation on the intended repository before relying on it; never print the token.

These controls are not Context Hub providers: selecting a reference must not initiate a launch, transfer content, grant access or inject credentials.
