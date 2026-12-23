# Roam API

Authenticated REST JSON orchestration API mounted on Pi Roam's native HTTP server at `/x/roam-api/v1`.

- **Owner-only key management UI:** Mint, scope, inspect, and revoke API keys (`piroam_<id>_<secret>`) strictly from **Settings → API (v1)** inside Pi Roam. Keys are stored only as SHA-256 digests and verified with constant-time comparison. External keys can never call key management, sign-in/OAuth, secrets vault, or destructive deletion endpoints.
- **Full Phase 1 surface:** Catalog (`workspaces`, `projects`, `machines`, `models`, `presets`), Pi threads (create, send/steer, stop, model + reasoning, location, compaction, auto-continue, export, transcript, long-poll events), ACP threads (Antigravity & Mistral Vibe providers, start, prompt, cancel, resume, fork, model + reasoning + mode), Ascend triage (groups, labels, settle, snooze, pin, unread, parent nesting, PR pills), Automations (24/7 host schedules, Sydney/IST, run now, runs), InstaBox Fleet (list, create, wake, pause), Guardrails (presets, thread policy + lock), Checkpoints (list), and Stats.
- **Zero-dep clients included:** `roam-api/clients/piroam-api.mjs` (CLI) and `roam-api/clients/piroam-mcp.mjs` (stdio MCP server).
