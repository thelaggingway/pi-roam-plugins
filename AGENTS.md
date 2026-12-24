# Pi Roam suite development policy

- Plugin-only. Never patch Pi Roam, bundled plugins, agent binaries, authentication, process/transport internals or `node_modules`. Use public versioned APIs and repository-owned contracts. No DOM scraping, global interception or private imports.
- For each new plugin or resource, assess Context Hub discoverability. If relevant, contribute in that plugin's web facet via `ContextProviders` v1. Read `docs/CONTEXT-PROVIDER-GUIDE.md` first. Do not edit the central picker or Composer to add a provider; explain non-discoverable resources in the plugin README.
- Preserve authorization on the source side. Require explicit opt-in for external/sensitive lookup. No execution on discovery, selection, paste or draft restoration. Declare each supported surface and test removal, denial, error and stale responses. Never pass Pi's native chips or access rights to an ACP agent.
- Test using a disposable instance; use mock ACP agents, not live prompts. Run `npm run check`, focused tests and `npm run test:context` with Chromium. Record any skipped tests. Keep the provider inventory and plugin docs current.
- Deployment requires owner authorization. Use source-specific Pi plugin management and verify revision, hot-reload and health. No server restart without approval. Keep secrets out of commits and documentation.
