# Swarm

Spaces-inspired multi-worker orchestration for Pi Roam: talk to one Lead orchestrator while workers execute in parallel, each with its own model, reasoning level, machine/VM, tool scope (`All`, `Read-only`, `Chat only`), `Fresh`/`Fork` context mode, and optional Architecture-C ACP worker lanes.

## Key Capabilities

- **Shared box + parallel git worktrees:** Toggle **Shared box + parallel git worktrees** to run all parallel workers on a single machine (for example, one 8 vCPU / 16 GB InstaBox VM) instead of spinning up one VM per worker. Each worker gets its own isolated git worktree and branch, and the Lead integrates verified work back cleanly. When `fleet.instabox` is active, you can provision a fresh sized InstaBox VM (`4/8 GB`, `8/16 GB`, `16/32 GB`) directly from the Swarm form.
- **ACP Brains on Host, Hands in InstaBox VM:** For any ACP worker lane (Google Antigravity `agy acp` or Mistral Vibe `vibe-acp`), credentials and the ACP process (**Brains**) stay strictly on **This device** (zero credential copying, full Architecture-C compliance), while **Hands** (edits, builds, tests) can target the Swarm's shared InstaBox VM worktree, any registered `fleet.instabox` VM, or an on-demand InstaBox sandbox via the host's authenticated `instabox` CLI.
- **Live parallel visibility:** Enabled by default (`swarm`); accessible from **Views → Swarm** or `Alt+T`. Workers are real Pi subagents (`pi.subagents`) visible side by side beside the Lead's conversation.
