# Pi Roam suite development policy

- Plugin-only. Never patch Pi Roam, bundled plugins, agent binaries, authentication, process/transport internals or `node_modules`. Use public versioned APIs and repository-owned contracts. No DOM scraping, global interception or private imports.
- For each new plugin or resource, assess Context Hub discoverability. If relevant, contribute in that plugin's web facet via `ContextProviders` v1. Read `docs/CONTEXT-PROVIDER-GUIDE.md` first. Do not edit the central picker or Composer to add a provider; explain non-discoverable resources in the plugin README.
- Preserve authorization on the source side. Require explicit opt-in for external/sensitive lookup. No execution on discovery, selection, paste or draft restoration. Declare each supported surface and test removal, denial, error and stale responses. Never pass Pi's native chips or access rights to an ACP agent.
- Test using a disposable instance; use mock ACP agents, not live prompts. Run `npm run check`, focused tests and `npm run test:context` with Chromium. Record any skipped tests. Keep the provider inventory and plugin docs current.
- Deployment requires owner authorization. Use source-specific Pi plugin management and verify revision, hot-reload and health. No server restart without approval. Keep secrets out of commits and documentation.

## Follow-through on reported issues

- Treat the user's end-to-end workflow, not a merged patch or deployment, as the acceptance criterion. Track each reported symptom separately. Reproduce in the affected context where authorized; compare native and external agent paths.
- A denial, missing credential, failed check or unavailable API is a diagnostic result, not a stopping point. Inspect the public docs, live capabilities and relevant source. Test supported alternatives in isolation, implement the safe parts, and keep working on independent items. Never bypass access checks or borrow personal credentials.
- For every remaining gap, explain the evidence, feasible options and trade-offs, recommend a concrete next step and identify the smallest necessary owner action. Ask for approval only at the actual boundary; deployment approval is separate from investigating, coding and testing.
- Distinguish local implementation, mock tests, live deployment and verified user outcomes. Do not claim parity from a CLI version check, a UI hint or mock success. Include negative tests for access denial and revocation and state what still needs a live check.
