# Swarm

Spaces-inspired multi-worker orchestration for Pi Roam: talk to one Lead orchestrator while workers execute in parallel, each with its own model, reasoning level, machine/VM, tool scope (`All`, `Read-only`, `Chat only`), `Fresh`/`Fork` context mode, and optional Architecture-C ACP worker lane.

- Enabled by default (`yash.swarm`); accessible from **Views → Swarm** or `Alt+T`.
- Workers are real Pi subagents (`pi.subagents`) visible side by side beside the Lead's conversation.
