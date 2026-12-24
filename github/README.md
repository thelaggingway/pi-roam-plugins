# GitHub repositories

A read-only, optional provider for [Context Hub](../context-hub/README.md). Requires `gh` signed into GitHub.com on the Pi server. No token field, account switching, or worker access. The settings page works without Context Hub.

1. As the Pi owner open **Settings → GitHub**. **Load repositories** fetches a ten-minute directory for the picker. Nothing is loaded on installation.
2. Enable **Suggest cached repositories** for Home, session and ACP autocomplete. Optionally enable **Load missing or expired lists** to allow one refresh on the first inline lookup (any `@` query of two or more characters). Both options start off. No typed text reaches GitHub.
3. Type `@github` or part of the name, e.g. `@shop-portal`. Choose **example/shop-portal · GitHub repositories** to insert `@github:example/shop-portal` and a space. A local folder or project named shop-portal is still a separate choice. In **@ Context → GitHub repositories**, select a row to preview its description. Check visibility before sending: the text may disclose private repository names.

## Limits and privacy

The server runs a fixed, paged `gh api` GET for `/user/repos` (owner, collaborator and organization membership). The authenticated account and its granted scopes determine visibility. Up to 500 recently updated entries, searched locally before returning at most 80 results to Hub. The server holds ID, full name, visibility and up to 200 description characters in RAM; Hub favorites and recents use numeric IDs. No repository contents, cloning, PR/issue search, write operations, send-time expansion or polling. Ascend’s existing session links are independent.

**Clear before switching GitHub accounts or revoking access.** Local lookups do not check the CLI identity or changed GitHub permissions on each keystroke. Clear and failed refreshes drop cached rows and pause automatic retries until a successful manual load. On CLI errors, check `gh auth status --hostname github.com` on the server. No raw errors are sent to the browser.

The [GitHub mark](https://github.com/primer/octicons/blob/main/icons/mark-github-16.svg) is from GitHub Octicons ([MIT](OCTICONS-LICENSE)). Native Pi plain text suggestions use a text hint; the Hub and ACP can display the mark.
