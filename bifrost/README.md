# Bifrost Gateway

Dynamic `ModelProvider` plugin (`bifrost.gateway`) for Pi Roam `1.10.0`.

## Setup

1. Open **Global Settings → + New here → Bifrost Gateway** (or click **`+`** in Composer's Model Picker).
2. Enter your **Base URL** (e.g. `https://api.example.com/v1` — `/v1` is appended automatically if omitted).
3. Enter your **Bifrost API key / Virtual Key** (`sk-bf-...`). The key is adopted directly into Pi Roam's server-only `Secrets` vault and never stored in SQLite, browser state, or logs.
4. Click **Make**. The plugin immediately fetches `${baseUrl}/models` (sending both `Authorization: Bearer <key>` and `x-bf-vk: <key>`) and populates all chat models with live metadata:
   - Context window (`context_length` / `max_input_tokens`)
   - Max output tokens (`max_output_tokens`)
   - Token pricing (`pricing.prompt`, `completion`, `input_cache_read`, `input_cache_write` converted to $/M tokens)
   - Reasoning capability & exact supported effort levels (`reasoning.supported_efforts`, `toggle`, `mandatory`, `supported_parameters`) fed directly into Composer's effort picker
   - Input modalities (`text` / `image`)
   - Endpoint routing (`openai-completions` or `openai-responses`)
5. Anytime models change on your gateway, open the provider in **Global Settings** and click **Refresh models** (or update the Base URL / rotate the API key).

## Context Hub Note

Bifrost Gateway registers as a Pi Roam `ModelProvider` (`pi.providers.model-provider`) rather than a Context Hub provider: its models appear automatically in Composer's Model Picker, Favorites, `@alias` presets, Swarm, Council, Automations, and Vision Bridge.
