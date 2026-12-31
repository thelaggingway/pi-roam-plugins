# Bifrost Manager

Unified Pi Roam model provider and catalog dashboard for **both local Bifrost instances and remote/public Bifrost gateway URLs**.

## What it provides

1. **Dynamic Bifrost Gateway Model Provider** (`Settings → Models → Add provider → Bifrost Gateway`)
   - Works identically with local loopback (`http://127.0.0.1:8083/v1`, `http://127.0.0.1:9092/v1`) or public HTTPS (`https://api.example.com/v1`) gateway URLs.
   - Stores API keys / Virtual Keys (`sk-bf-...`) encrypted in Pi Roam's Secrets vault (never in SQLite or logs).
   - Fetches `/models` live on creation, on manual refresh, and automatically every 6 hours in the background — extracting model IDs, context windows, max output tokens, pricing, reasoning efforts, and vision modalities.
   - Sends both `Authorization: Bearer <key>` and `x-bf-vk: <key>`.

2. **Unified 5-Tab Bifrost Manager Dashboard** (`Views → Bifrost Manager` in Ascend, or `Switch app → Bifrost Manager`)
   - **Header 1-click `Sync from gateway` (zero LLMs):** Immediately synchronizes models and metadata from upstream Bifrost gateways (`<baseUrl>/v1/models`) and, on local hosts, triggers loopback catalog enrichment (`POST 127.0.0.1:9092/v1/refresh` when available) followed by `bifrost-sync.service`.
   - **Overview:** Mode badge (`Local`, `Remote Gateway`, or `Local + Remote Gateway`), health indicators, clickable summary stat cards, connected gateways, and upstream provider breakdown.
   - **Usage:** Owner-only `BifrostManager.usage` RPC querying `GET /v1/usage` (local `127.0.0.1:9092` via `~/.local/bin/bifrost-vk` and signed-in remote gateway origins via their encrypted Secrets-vault VKs) to display deduplicated prepaid USD/USDC/HC balances, live `%` quota windows with reset countdowns, provider warnings, and switchable `24h`/`7d`/`30d` VK-scoped gateway spend.
   - **Models:** Searchable, filterable, sortable table with expandable detail rows and Catalog vs Pi Roam comparisons.
   - **Diagnostics:** Missing price, zero rates, reasoning/vision/1M+ context, skipped entries, and (when running on a host with local Bifrost services) catalog drift and sync quality checks.
   - **Maintenance:** Connected gateway URLs, refresh timestamps, `Refresh all gateways now`, and (when local `bifrost-sync.service` is detected on the host) local service telemetry and `Reconcile Pi and CLI now`.

3. **Composer Reasoning Effort Feed**
   - Automatically supplies per-model reasoning effort levels to Composer from both configured Bifrost Gateways and (when present on a host) local `models.json` `bifrost-*` entries.
