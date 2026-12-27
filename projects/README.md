# Projects

Claude-style Projects hub built as a zero-core-fork plugin over Pi Roam's native `Project` workspaces.

## Features
- **Sidebar `Projects` hub** with search, sort, pin toggles, and **`New project`** modal.
- **General:** Project icon/name, instructions (up to 32,768 chars), Coordinator (Brain: ACP or native Pi) and Execution (Hands: native Pi/Bifrost) model defaults, auto-continue and cross-project policies, and native archive.
- **Memory:** Initial goal, `MEMORY.md` summary, project memory notes with quick bottom capture bar, and shared Knowledge context.
- **Environment:** Supports `Local`, `InstaBox VM`, and `Hybrid (Brains on Server + Hands in InstaBox)` — keeping unmodified ACP clients (`agy acp`, `vibe-acp`) strictly on the owner's host while executing native Pi worker threads in per-repo Git worktrees inside the project's Shared InstaBox VM, with multi-repo GitHub cloning via InstaBox Org Secrets.
- **Usage:** Per-project thread counts, stacked Input / Output / Cache write / Cache read token bar, and per-thread share breakdown.
