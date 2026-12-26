# Context Hub v1.4 — architecture and inventory (registry v1)

`context-hub/web.tsx` serves the versioned `ContextProviders` web registry, contributes controls and a local text source via `composerPart`, and supplies two optional web components for the ACP textarea. No plugin loader or standalone service is involved. The server facet declares only a per-person preference. The picker uses a plugin-owned modal, not a replacement for Pi's suggestion list. Typed Pi mentions remain in Pi's own source and expansion pipeline.

| Contributor | Provider IDs (prefix + suffix) | Scope and behavior |
| --- | --- | --- |
| composer | `composer.presets` | Native Home/session: alias then explicit apply. ACP keeps its own matching-provider presets. |
| acp | `acp.sessions`, `acp.models` | Visible sessions here, in Global and in accessible projects as `@acp:<slug>`; selected category for cached authenticated model metadata, not a model switch. Sharing, direct Pi handoff and one-turn GitHub access are explicit ACP controls, never picker actions. |
| ascend | `ascend.sessions`, `ascend.projects`, `ascend.devices`, `ascend.linked-pulls` | Named Pi sessions across accessible projects as `@session:<slug>` (native inline chips take precedence for siblings), accessible projects as `@project:<slug>` alongside native workspace chips, ready machines, and local session-linked PR/repository URLs. No GitHub refresh. |
| github | `github.repositories` | Owner-only GitHub.com `gh api` directory from [Settings → GitHub](../github/README.md). Manual load, optional cached autocomplete and separate first-lookup refresh. Name matches insert `@github:owner/repo`; no checkout, PR or issue fetch. |
| checkpoints | `checkpoints.snapshots`, `checkpoints.revisions` | Native session snapshot/tree references; explicit Pi VCS lookup for current conversation branch, up to 40 stack entries and working paths. No patches or file content. |
| context-hub | `context-hub.plugins` | Explicit loaded plugin metadata via owner control API. |
| roam-api | `roam-api.capabilities` | Static `@roam` and topic references on Home, Pi and ACP. No key or API lookup. |
| fleet.instabox | `fleet-instabox.devices` | Owner-only, inline and browser. Matches visible registered VM names locally; inserts `@instabox:<name-slug>` with an ID suffix for otherwise ambiguous names. No VM probes. |
| automations | `automations.tasks` | Explicit owner task names, enabled state and review navigation. |
| knowledge | `knowledge.pages` | Explicit owner-only shared card titles. Inserts a citation, never the body, draft proposals or WeKnora results. |
| swarm | `swarm.delegation`, `swarm.agents` | Explicit planning drafts, existing swarms, native-session worker references and review links. |
| executor | `executor.apps` | Owner-only, explicit app directory. Load/Refresh fetches the inventory; Inspect requests bounded tool and skill metadata. See [cache and privacy](../executor/README.md). |
| executor | `executor.app-refs` | Owner-only cached references on Home, in Pi and ACP. Enable inline matching under Settings → Executor. Optional separate lazy refresh loads the authorized inventory if missing/expired; filtering stays local. Both surfaces insert `@executor:<slug>` as draft text. |
| executor | `executor.tools`, `executor.memory`, `executor.notion` | Explicit owner searches with existing Executor bridge, separate query and deliberate submission. |

Inline-enabled providers are Roam API references, projects, devices, Pi and ACP sessions, linked PRs, snapshots, registered InstaBox machines and opt-in GitHub repositories and cached Executor app names. Other local providers may be available only via the button. The dialog's top-level search ranks bounded local items and category titles, not a federated search of private services. Native mentions are separate categories. Not implemented: automatic session excerpt ingestion, global GitHub issue search, Slack, hidden execution, or custom `@category:` syntax.

Use the repository's [development policy](../AGENTS.md) and [provider guide](CONTEXT-PROVIDER-GUIDE.md). The suite can be rolled back by disabling `context-hub`; provider registrations remain passive when its web facet is absent.
