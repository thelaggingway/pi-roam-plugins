# Executor

Proxies the host's authenticated WyrdWerk `executor` CLI (`search`, `describe`, `call`, `execute`, `skills`, `resume`, `whoami`) into Pi Roam sessions via Code Mode tools, so both local `This device` threads and remote InstaBox VM threads share the owner's single Executor sign-in with zero credentials stored on VMs.

## Context Hub v1.1: discover apps

Use the existing Executor sign-in. No new plugin, credentials or per-app registration is required.

1. As the Pi owner, open **@ Context → Connected apps → Executor apps** on Home, in a Pi session or in ACP. Press **Load apps**. Use **Refresh apps** to pick up changes; there is no background polling.
2. Filter by name, slug or version in the picker. To check capabilities, choose an app in **Choose app to inspect** and press **Inspect**. This lists tool paths and skill names, not skill content. Discovery does not execute an app action or prove every tool is authorized.
3. Select a result to review the text and press **Insert into draft**. Review it before sending. This inserts `@executor:<slug>`, a plain reference, not a permission grant or a native Pi chip; version and metadata remain preview-only.
4. For inline suggestions, open **Settings → Executor → App discovery (Context Hub)** and enable inline matching (off by default). Type at least two characters after `@`, for example `@executor:notion` or `@notion`. Filtering runs locally across the cached inventory before the 80-result bound, and no typed query is sent to Executor. Turn matching off to remove these suggestions without disabling other providers.
5. To let inline `@` load the app cache when it is missing or expired, enable the separate **Refresh missing or expired app lists** preference (off by default). It runs at most one refresh per actual inline mount through the existing single-flight refresh, never polls or retries after failure or pending approval, and requires using **Load app cache**/manual refresh after a failure.

### Cache and privacy

`executor.apps` calls the fixed read-only `tools.executor.appManagement.list` path on the server. Only sanitized app names, slugs and version labels are cached in RAM, scoped by Pi owner, Executor host and CLI profile. The directory does not send raw app code, repository details, credentials or configuration to the browser. Inspection uses bounded namespace search and skills metadata. Tool and skill names are for display only.

The inventory expires after **10 minutes**. Use **Load app cache**, **Refresh app cache** or **Clear app cache** in Settings → Executor. Clear before changing accounts within the same profile. A failed refresh drops the stale inventory. If empty, check owner access, the CLI sign-in, host and profile, then reload. For a pending approval, continue in Executor rather than repeating the request.

Limits: 200 cached apps; up to 80 matching rows per query (filtered before slicing, including inline `@` matching by name or slug/alias). Inspection reads at most four tool pages, up to 100 tools and 100 skills, and shows the first 20 of each. Existing Executor tools, Workspace memory and Notion searches still require separate explicit submissions.
