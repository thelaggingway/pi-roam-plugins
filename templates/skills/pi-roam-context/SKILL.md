---
name: pi-roam-context
description: Add or review a Pi Roam Context Hub provider without changing Pi core, ACP agents or the central picker.
---

1. Confirm the active source revision. Read `AGENTS.md`, `docs/CONTEXT-PROVIDER-GUIDE.md` and `context-hub/contract.web.ts` in `thelaggingway/pi-roam-plugins` at that revision. The public registry is `ContextProviders` v1.
2. Decide whether this belongs to Pi's existing typed mentions, a bounded draft reference, or navigation to an existing confirmation screen. Do not build an action dispatch API. If no safe integration exists, document why.
3. Register only in the owning plugin's web facet. Use its existing authorized API. Mount external/privileged providers only with explicit selection; use a separate Search click before external calls. Reject ambiguous accounts, stale results and secrets. Check the contract's namespace and surface rules.
4. Test separately on native Home, native sessions and mock Antigravity and Mistral Vibe where supported. Exercise denied access, provider removal, hub removal and preservation of the draft. Add automated tests, run the repository checks, update the inventory and report limitations.
5. Obtain approval before shipping. Use the source-specific plugin manager only. Verify commit, loaded state, PID, service response and no restart. Follow the current Executor boot and project write-back policy; do not redeploy an Executor service just to expose a Pi web provider.
