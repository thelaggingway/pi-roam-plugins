# ACP Integration & Terms of Service Compliance (`yash.acp`)

This document explains **how** `yash.acp` integrates Google Antigravity (`agy acp`) and Mistral Vibe (`vibe-acp`) into Pi Roam, **why** we chose this architecture specifically to respect each provider's Terms of Service, and what hard technical guardrails are enforced and tested in code.

> **Transparency note:** This document reflects our careful reading of the published Terms of Service and official ACP documentation as of December 2026. We plan to share this architecture directly with contacts at Google to confirm clarity on every edge case before wider or multi-user use, and we will adjust or disable any integration immediately if a provider requests it.

---

## 1. Core Design Principle: Supervise Official ACP Harnesses, Never Proxy Raw Models

There are three ways someone might try to connect an ACP-capable coding agent to Pi Roam:

| Approach | How it works | Our Verdict |
| --- | --- | --- |
| **A. `ModelProvider` / Raw LLM Proxy** | Wrap `agy acp` or `vibe-acp` behind Pi Roam's `pi.providers.model-provider` (`streamSimple`), suppress built-in tools, and drive Pi Roam's own `pi-durable` agent loop using the provider's subscription OAuth. | **Explicitly rejected.** Technically broken (neither agent exposes raw tool schemas or stateless turns over ACP) **and violates Google Antigravity's Additional Terms**, which prohibit repurposing the Antigravity harness as a raw model backend/proxy for an external agent loop or extracting OAuth tokens outside the official runtime. |
| **B. Fork Pi Roam Core** | Patch Pi Roam's internal `pi-durable` session engine to swap engines. | **Rejected.** Hard-blocked without maintaining a core fork (`AgentConversation`, `SessionControl`, `Transcript`, and `SessionHarness` are structurally coupled to `@earendil-works/pi-durable`). |
| **C. Standalone ACP Plugin (`yash.acp` — Implemented)** | Supervise the **unmodified official binaries** (`agy acp`, `vibe-acp`) via the official **Agent Client Protocol (ACP v1)** stdio JSON-RPC interface as standalone Pi Roam Things (`yash.acp.provider`, `yash.acp.session`), plus optional Code Mode `thingTools` subagent delegation. | **Implemented.** Uses only officially documented ACP interfaces, leaves each agent's runtime/tools/auth untouched, and enforces strict single-owner isolation for personal OAuth entitlements. |

---

## 2. Provider-by-Provider Posture

### A. Google Antigravity (`agy acp`)

Based on Google Antigravity's Additional Terms of Service and official CLI/ACP documentation:

- **What is permitted:**
  - Running the **unmodified** Antigravity CLI/harness (`agy acp`) through its officially supported **Agent Client Protocol (ACP)** interface behind a third-party UI.
  - Running `agy` in **headless mode** on the owner's personal server/VPS.
  - Calling Antigravity as a **subagent/tool** from another harness (provided the unmodified Antigravity harness executes its own turn).
- **What is prohibited (and explicitly blocked by `yash.acp`):**
  - Modifying, patching, or bypassing the Antigravity runtime.
  - Repurposing Antigravity as a raw model proxy / OpenAI-compatible LLM gateway for an external agent loop.
  - Extracting, copying, or reusing Google OAuth tokens outside the official `agy` binary.
  - Sharing, pooling, or reselling a personal Google subscription entitlement across multiple users.

#### Technical Safeguards Enforced in `acp/`
Because Pi Roam itself supports multi-user workspaces (invites and `Share`), `yash.acp` does **not** rely on UI conventions or policy hints alone — it enforces strict single-owner isolation on the server and verifies every guardrail with automated tests (`acp/test/server-security.test.ts`):

1. **Unmodified official binary only:** Spawns `agy acp` directly via `child_process.spawn` (no shell, minimal allowlisted environment variables). Never extracts or reads Google OAuth tokens from disk.
2. **Strict single-owner server gate (`acp/server.ts`, `acp/store.ts`):**
   - Every Antigravity operation (`prompt`, `resume`, `fork`, `setModel`, `setMode`, `setOption`, `refreshModels`, `respondPermission`, `respondElicitation`, and provider login/config methods) resolves the acting person and requires it to equal the single provider owner.
   - Other people (even workspace Admins), `server` callers without an acting person, and sessions belonging to another person (even if subsequently shared with the owner) are **rejected** with `forbidden`.
   - Code Mode `thingTools` delegation from a Pi session is allowed **only** for an exclusive single-person session belonging solely to the provider owner (zero groups, single person in `ShareList`, verified maker/owner provenance).
3. **Live `agentInfo` wrapper detection (`acp/supervisor.ts`, `acp/harness.ts`):**
   - Even if someone registers a `"custom"` provider pointing at a wrapper script around `agy`, `yash.acp` inspects `initialize`'s `agentInfo` on **every** live session startup before calling `session/new` or `session/resume`. If it announces Antigravity and the caller is not the owner, the subprocess is terminated immediately and the call is rejected.
4. **Atomic isolated `profileDir` (`acp/store.ts`, `acp/harness.ts`):**
   - Each provider uses its own `0700` `GEMINI_HOME` profile directory. Overlap/nesting checks run atomically inside a single SQLite write transaction so a second provider cannot borrow the first provider's login directory; system/home roots (`/`, `$HOME`, `/tmp`, `/etc`, `/var`) are refused.
5. **Ephemeral owner-only login challenges & secret scrubbing (`acp/supervisor.ts`, `acp/redact.ts`):**
   - Headless `agy acp --login` URLs stay strictly in server memory (never written to SQLite or broadcast to viewers) and are returned only to the owner. Subprocess stderr/probe errors are scrubbed for tokens, keys, and OAuth query parameters before persisting.
6. **Pure ACP v1 protocol (`acp/client.ts`):**
   - Requests and enforces `protocolVersion: 1` (matching `agy 1.6.1`), advertises `fs: false` / `terminal: false` (so Antigravity runs its own native tools cleanly without degraded `client_edit_file` edits), never auto-approves permissions, and prefers `session/resume` over `session/load`.

### B. Mistral Vibe (`vibe-acp`)

- **License & official ACP support:** `mistral-vibe` (including `vibe-acp`) is licensed under **Apache 2.0** and explicitly designed for third-party ACP clients (Zed, JetBrains, Xcode, Neovim, etc.).
- **Auth & storage:** Supports official headless `vibe-acp --setup` (device-code auth under isolated `VIBE_HOME` with `VIBE_TOKEN_STORE=file`) or an optional `MISTRAL_API_KEY` stored encrypted in Pi Roam's server-only `Secrets` vault (never in SQLite or browser state).
- **Hosted model terms:** Usage of Mistral-hosted models remains governed by Mistral AI's Terms of Service and per-user quota policies.

---

## 3. Adding Future ACP Clients

Any future ACP client added to `yash.acp` must follow the exact same checklist before merging:

1. **Official ACP interface only:** Confirm the vendor publishes an official ACP binary/adapter and check its Terms of Service for headless/UI-wrapper/subagent use.
2. **Unmodified runtime & native credential custody:** Supervise the unmodified official binary; never extract, replay, or pool OAuth tokens outside the vendor's CLI.
3. **Single-owner isolation for personal subscriptions:** Apply the same server-side single-owner + exclusive-session + atomic `profileDir` isolation whenever personal OAuth subscriptions are involved.
4. **Never auto-approve permissions:** Surface `session/request_permission` and `elicitation/create` live to the human operator.
5. **Fail-closed folder & secret boundaries:** Validate every session folder via Pi Roam's documented `placeReachNow`/`reachablePath` checks (failing closed if unresolved) and scrub all stderr/diagnostics before persistence.
