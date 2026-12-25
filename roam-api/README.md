# Roam API

Authenticated REST JSON orchestration API mounted on Pi Roam's native HTTP server at `/x/roam-api/v1`.

- **Owner-only key management UI:** Mint, scope, inspect, and revoke API keys (`piroam_<id>_<secret>`) strictly from **Global Settings → API (v1)**, **Views → API (v1)**, or **Your Preferences → API (v1)** inside Pi Roam. Keys are stored only as SHA-256 digests and verified with constant-time comparison. External keys can never call key management, sign-in/OAuth, secrets vault, or destructive deletion endpoints.
- **Full Phase 1 surface:** Catalog (`workspaces`, `projects`, `machines`, `models`, `presets`), Pi threads (create, send/steer, stop, model + reasoning, location, compaction, auto-continue, export, transcript, long-poll events), ACP threads (Antigravity & Mistral Vibe providers, start, prompt, cancel, resume, fork, model + reasoning + mode), Ascend triage (groups, labels, settle, snooze, pin, unread, parent nesting, PR pills), Automations (24/7 host schedules, Sydney/IST, run now, runs), InstaBox Fleet (list, create, wake, pause), Guardrails (presets, thread policy + lock), Checkpoints (list), and Stats.
- **Zero-dep clients & Executor app:** `roam-api/clients/piroam-api.mjs` (CLI), `roam-api/clients/piroam-mcp.mjs` (stdio MCP server dynamically filtered by `/capabilities`), and the companion [Executor `pi-roam` app](https://github.com/thelaggingway/executor-apps/tree/main/apps/pi-roam) (shipping bundled `pi-roam` and `pi-roam-api` agent skills).

## Connect a client

Create a read-only key first. Set `PIROAM_API_URL` to the host’s HTTPS origin and supply `PIROAM_API_KEY` through your client’s secret settings. Run the CLI from the repository root to check which operations the key can use.

```sh
node roam-api/clients/piroam-api.mjs capabilities
```

For MCP, configure your client to launch `node` with the absolute path to [piroam-mcp.mjs](clients/piroam-mcp.mjs) as its argument. Pass the same two environment variables to that process. It communicates over stdio.

The [Executor pi-roam app](https://github.com/thelaggingway/executor-apps/tree/main/apps/pi-roam#setup) calls Pi Roam from Executor. Connect it with the HTTPS URL and a dedicated scoped key. The [Executor plugin](../executor/README.md) works in the other direction, letting Pi sessions use the host’s Executor CLI.

## Persistent host CLI setup

Run `roam config set-url https://roam.example.org` once. `roam config url` prints the saved origin (`$XDG_CONFIG_HOME/roam/origin`, default `~/.config/roam/origin`). This profile contains **no key** and survives CLI and plugin upgrades. The standalone CLI is installed separately from the plugin. Existing `--url` and `PIROAM_API_URL` clients still work with `PIROAM_API_KEY`.

For agents, mint a **dedicated limited key** in API (v1), e.g. just `threads:read` for thread search. Save `PIROAM_API_KEY` using the Roam Secrets dialog, choosing the narrowest appropriate scope and lifetime. Verify the saved origin before use. On the trusted host only, run `roam capabilities` or other approved commands via `roam__secrets__secret__run` with that name. The CLI recognizes only the named secret, not a generic `ROAM_SECRET`. URL or key overrides are rejected in this mode. A plain shell still cannot read the vault. Revoke the key and forget the saved secret before switching servers. Never share a key across untrusted sessions or forward it to a remote machine.

## Local CLI and @ references

The suite's npm `roam` executable points directly at this plugin's CLI. From a trusted checkout, `npm link --ignore-scripts` at the suite root exposes it in the current npm prefix (put its bin directory on PATH). Pi plugin loading alone does not install shell commands. `roam --help` works offline; `roam capabilities` requires the scoped client configuration above. Do not put an owner key in a shared shell profile.

On Home, in a Pi session or in ACP, type `@roam` and pick Roam API or a topic: `@roam:threads`, `@roam:acp`, `@roam:automations`, `@roam:fleet`, `@roam:stats`. Search by topic or e.g. `@roam-threads`. Context Hub inserts editable text only, not a live resource, command or permission grant. Suggestions describe the CLI, not the current key's access. Without Context Hub the CLI and API panel still work.

The Pi worker facet supplies a tool guide for `@roam` to local and remote Pi workers. Use the main thread's native tools for authenticated orchestration. This keeps native permissions, approval and tool switches in force; an OS shell sharing a Unix account is not proof of a thread identity. No owner credentials are injected into shells, VMs or ACP. External REST clients (including shell commands such as `roam stats summary`) still require scoped credentials.

`GET /presets` returns an additive `modelName` display field, resolved from currently visible new-session providers at the root. If unavailable, it falls back to the saved `model` ID. Always use `model` (not `modelName`) for routing and `alias` for preset references.
