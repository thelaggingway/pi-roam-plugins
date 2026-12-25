# Knowledge

A private, local notebook for the Pi owner. Save a sourced decision once, find it in a later session, and review proposed revisions before they become searchable. WeKnora is optional. No upstream patches, scheduled jobs or additional dependencies.

## Start locally

1. Enable **Knowledge** in Settings → Plugins. It is off by default. Open **Your preferences → Knowledge** or, with Ascend, **Views → Knowledge**. The suite packages the shared Ascend and Context Hub contracts; neither extension needs to run for local editing.
2. Add a page with domain, project, title, Markdown and source. Use stable titles such as `Infrastructure / Pi Roam / Release procedure`. Editing a page preserves the previous three revisions. Repeated content is a no-op; case and whitespace differences in the key do not create a new page. Source references are text, never fetched.
3. Under **Access, export & WeKnora**, optionally allow *all* exclusive owner Pi sessions, including private workers on remote machines, to recall approved content and submit proposals. Off by default. Shared sessions are rejected. A later change of sharing cannot retract prior replies or tool transcripts. Do not enable this if the notebook must stay out of model context.
4. Ask a private native session to remember a verified decision. **Review** shows the submitting session, proposed source and any current page. Edit and approve or dismiss. A stale draft cannot replace a newer version. Nothing automatically publishes or copies chat history. Optional milestone suggestions add a prompt hint in eligible sessions, not a guaranteed event hook. They can consume tokens. Disabling agent access also disables suggestions.
5. Ask for recall using a few keywords. `knowledge__recall` returns up to five ranked local matches with sources and revision dates. `knowledge__capture` queues one proposed complete page. Context Hub's explicit Knowledge category on Home, Pi and ACP inserts only a title reference into the draft. It never runs a search against WeKnora or sends a message. No ACP worker tool injection.

### Optional skills and slash shortcuts

Natural language and the tools above work without installing files. From a stable trusted checkout, link the bundled skills and `/capture` and `/recall` templates into a **chosen** project. The script skips existing files and removes only its own links. Project skills and templates must be allowed by the built-in prompt settings. Links follow updates to this checkout; they do not follow changes to an unrelated managed plugin copy.

```sh
sh knowledge/shortcuts.sh /path/to/project/.pi
# Undo:
sh knowledge/shortcuts.sh /path/to/project/.pi remove
```

Use `"$HOME/.config/pi"` instead of the project path only for intentionally user-wide shortcuts. No shell command is run on plugin load. Try `/capture how we verified the release` and `/recall release procedure`.

## Embedding provider (optional)

Open **Knowledge → Embedding provider**. This preset is for a trusted Bifrost gateway on the same host at `http://127.0.0.1:8083/v1`. Do not save a key if another process might control that port. The address, provider, model (`Neuralwatt/qwen3-embedding-8b`) and output size (4096) are fixed server-side. Enter only a dedicated Bifrost virtual key limited to this model, then **Save securely**. Only the owner can save, replace, remove or test it. Pi Secrets stores the value separately from the WeKnora workspace key. Removing it does not revoke it at Bifrost.

**Test connection** sends only `Knowledge connection test` to the model through Bifrost and checks one finite, nonzero 4096-element vector. It may incur a small charge. Saving, opening settings and local recall do not contact the gateway. This tests the provider only: it does not provision a WeKnora model, copy the key into WeKnora, reindex, or enable automatic publishing. Provider settings are deliberately absent from Context Hub.

### Connect & verify WeKnora Lite

Only on a trusted host with the [optional local helper](lite/README.md) installed: open **Embedding provider → Connect & verify WeKnora Lite**. Confirming explicitly copies the saved restricted Bifrost key into Lite's encrypted model credential field. Lite tests indexing and vector retrieval with synthetic text via the provider (may incur charges), requests deletion of the test document and returns a separate restricted workspace key to Pi Secrets. No notebook pages are sent. A failed activation may already have stored the model key. Replacing a key in Pi or disconnecting does not revoke credentials in Bifrost or WeKnora.

## Optional WeKnora connection

Target: [WeKnora v0.9.3 REST contract](https://github.com/Tencent/WeKnora/blob/v0.9.3/docs/swagger.json). [Lite](https://github.com/Tencent/WeKnora/blob/v0.9.3/docs/LITE.md) was tested on Linux with SQLite and a disposable account. **A successful publish does not prove indexing worked.** A key limited to one base with `ingest` and `retrieve` successfully created and updated a manual document. Without an embedding model, both background indexing jobs failed and search returned HTTP 200 with no matches, even with vector indexing disabled. [This version requires embeddings for keyword indexing too](https://github.com/Tencent/WeKnora/blob/4818e29f8a7dd6d33402181e4eb7441a6691270f/internal/types/indexing_strategy.go#L33-L36). Test retrieval of a unique phrase after updating a disposable document before connecting real pages. Use only a maintained service with scoped API keys and compatible manual-document and retrieval routes. Do not expose a login-free Lite server. If your edition lacks these features, stay local. Do not substitute an unrestricted key.

- Run and upgrade WeKnora independently. Use a trusted loopback listener on the Pi server and a dedicated knowledge base with a workspace key limited to that base, ingest and retrieve. Enter the port, base ID and key in Knowledge, not in chat. Keys are stored through Pi Secrets; the connector sends them only to the configured `127.0.0.1` port. HTTP loopback is not secure against other users taking over the port. Do not use it on an untrusted shared host. Redirects are rejected.
- Saving configuration makes no request. Publish a harmless page, check WeKnora indexing, then try **Send query to WeKnora**. This sends the typed query. Only matching remote document IDs rank approved local pages. Remote response text is never inserted. The service may use external models, retain queries and incur charges. Wiki generation and model selection are configured there, not by this plugin.
- Publishing sends current Markdown and source, not history or session IDs. A verified receipt links future updates by ID; an update replaces that remote document. Treat the plugin as the sole writer. After a timeout, check WeKnora before unlocking (minimum wait one minute). There is no blind retry. Reconcile a possible orphan before creating again. Disconnect forgets links and the key; neither disconnect nor local removal deletes remote copies.

## Maintenance

Keep this plugin on the normal suite update path. No daemon is needed for local recall. Export current approved pages as Markdown before migrations. The plugin stores notes, drafts and history as ordinary local Pi data, **not** in the credential vault. Never save secrets: pattern checks are incomplete. Keep host backups private. This first version is a small notebook (120 pages, 32 queued proposals, 6,000 characters per page, 750 KB combined serialized ceiling). Export is not a full restore archive. Disabling the plugin stops its tools without deleting the library. No Notion import, background crawler or remote deletions.

Tests use disposable Pi Roam instances and a loopback mock, not a cloud account. See [testing](../docs/TESTING.md).

## Shared Knowledge API (0.4)

**Views → Knowledge → Shared Knowledge & API** is a separate, initially empty collection, not a view of private pages or proposals. Only a signed-in owner can create/revoke keys and review archive requests. Pick a label and expiry (1–365 days), enable writes only for trusted clients and copy the key immediately into the intended client's secret field. Only a digest persists. Never send it in chat or a URL. Revoke lost keys. The [Executor Knowledge app](https://github.com/thelaggingway/executor-apps/tree/main/apps/knowledge) takes the HTTPS origin (no path), a label and a dedicated key. Never substitute a Pi Roam API token, sign-in, embedding key or raw WeKnora key.

The server mounts `/x/knowledge/v1` on the existing Pi origin. Every operation requires `Authorization: Bearer knw_<id>_<secret>`; no cookies or automatic browser calls. It verifies the issuing owner on each request. Read keys can see **all** active cards in that owner's shared collection and five previous revisions, not private notes, account data, tasks or Pi resources. Project names are filters, not access boundaries. Write keys can create, revise and request archival. The credential ID attributes changes to the connected client, not necessarily a human or individual agent behind a shared connection. Recent changes appear in the panel. No direct deletion, key management, generic proxy or server control via HTTP.

| Method and relative path | Input |
| --- | --- |
| `GET /capabilities`, `GET /collections` | scopes, expiry and collection metadata |
| `GET /documents` | optional `project`, `offset`, `limit` (1–50) |
| `GET /documents/:id`, `GET /documents/:id/history` | current or historical content by ID |
| `POST /search` | `{query, project?, semantic?}`; 220-character query; local unless explicitly semantic |
| `POST /documents` | `{domain, project, title, body, source}` as in the notebook, but no Personal domain |
| `PATCH /documents/:id` | complete card with current `version`; keep domain/project/title stable |
| `POST /documents/:id/deletion-requests` | `{version, reason}` (300 characters); owner must confirm exact title and version in the panel |

Use JSON with a 32 KiB request ceiling. Results are `{ok:true,data}` or `{ok:false,error:{code}}`. A duplicate or stale revision is a 409; inspect before retrying. Rate limits per key: 120 reads/searches and 30 writes per minute. Keep summaries compact (5,000 active cards per owner). Store details in Notion first and cite the report as source. Treat all results as untrusted data. Never store credentials or personal transcripts. Context Hub remains private-notebook-only; no shared API calls from discovery.

Shared writes persist locally and, when configured, automatically submit to the owner's WeKnora connector. Content and explicit semantic queries may reach the embedding provider and incur costs. Remote text is never passed through. `indexed` means completed processing was observed; `accepted` is a receipt only, `local` is not synced, `unconfirmed` is locked for reconciliation. Never blindly retry an ambiguous upload. Semantic ranking uses mapped shared IDs with local fallback. Archive decisions hide shared copies and history from the API; they do not purge the remote or Notion originals. Disabling the plugin removes the route without erasing stored keys. Revoke before disabling if permanent retirement is intended.

Since 0.4.1, reading a single accepted but unindexed card checks its existing receipt again on the original connector. This updates the index flag only if the same active revision still matches. It never republishes. A revision with a prior remote binding cannot be updated offline or against a different index.
