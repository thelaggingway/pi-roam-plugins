# Register a Context Hub provider

The owning plugin contributes a web-only descriptor. Use `../context-hub/contract.web.ts` within this suite. The repository also exports `pi-roam-plugins/context-hub/contract.web` for builds resolving this package. No changes to central UI or `requires` needed. Installations without the contract in their source tree must supply it at build time.

Example for a folder named `notes` in this suite, in `notes/web.tsx`:

```tsx
import { defineFacet } from "@earendil-works/pi-roam/v1";
import { useEffect } from "react";
import { ContextProviders, type SourceProps } from "../context-hub/contract.web.ts";

function Topics({report}: SourceProps) {
  useEffect(() => {
    report({items: [{id: "guide", label: "Notes guide", text: "See the Notes guide."}]});
  }, [report]);
  return null;
}
export default defineFacet((_host, self) => {
  self.contribute(ContextProviders, [{
    id: "notes.topics", title: "Notes", description: "Local topics",
    category: "context", surfaces: ["home", "session", "acp"],
    inline: true, source: Topics,
  }]);
});
```

If your web facet exists, add only the contribution and component. Use `composer/context.tsx` as a working local example and `executor/context.web.tsx` for a manual search.

1. **Identity:** `<last segment of Chord plugin path>.<lowercase-kebab-slug>` (folder within a suite, not necessarily the display name). Duplicate/foreign IDs are reported. Keep per-item IDs stable, non-sensitive and unique. Category: `models`, `context`, `development`, `workflows` or `apps`. Only declare supported surfaces. The registry contract is version 1; negotiate a new version for breaking changes.
2. **Mounting:** ordinary providers may mount as soon as the dialog opens. Set `inline: true` only for cheap local references. Never combine it with `explicit: true`. Explicit providers mount only inside their selected category and are excluded from preference history. Connected searches must also require a Search click; never pass the composer draft as a query.
3. **Reporting:** use `workspace`, optional native `session` and `conversation`, and `surface` to scope reads. The hub ranks locally; overview and inline queries are empty unless `localQuery: true` is declared. Selected providers receive `query`. Inline feeds receive `inline: true` and an empty query unless `localQuery: true` is declared for local filtering. Never forward the token to an external service. An optional item `alias` ranks alongside its label. An optional provider `icon` component is rendered in Hub and ACP. Native Pi text completions show the provider title as a hint instead. Keep labels unique enough to choose without an icon (e.g. `owner/repo`). Report from effects, not render. Return at most 80 items with `id`, `label`, optional `hint`/`preview`, and `text` (≤4096 chars; inline ≤512 single line) or navigation-only `open` and `openLabel`. For loading or failure, clear previous items and report `loading` or a safe `notice`.
4. **Security:** providers are trusted plugin code, not sandboxed by the registry. Enforce access in the original API, stop on revocation, cancel when possible and discard stale responses. Never log raw output, cache sensitive titles in IDs, interpolate shell commands, or register actions that mutate, send, delegate or change configuration. Use navigation to existing review screens. Prefer native mention types if actual worker expansion is needed.
5. **Validation:** add tests for denial, empty data, partial failures, bounded results, stale requests and removal. Test each declared surface; with the hub off, provider UI must still work. Run `npm run check` and `npm run test:context` using Chromium. Update the inventory and your README. No core edits or server restart.

A reusable development skill is available at `templates/skills/pi-roam-context/SKILL.md`. It is a template, not a server-side installation.
