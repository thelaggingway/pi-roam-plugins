# Model Picker & Presets

Replaces Pi Roam's `ModelPicker` token with a fast, horizontal-tabbed model picker inspired by T3 Code, unified with your saved `@alias` presets.

- **Horizontal provider tabs**: **★ Favorites** first, then one tab per native or Bifrost upstream provider (`Anthropic`, `OpenAI`, `xAI`, `opencode-go`, etc.), plus **ACP provider tabs** (`Antigravity`, `Mistral Vibe`) on Home / New Session and in Settings → Presets. Use **Refresh Models** on the ACP provider if its tab is missing. ACP aliases only appear for matching providers in **@ Presets** inside ACP sessions, or in Favorites on Home to start a genuine `acp.session`. They do not switch native Pi conversations or control compaction.
- **Typed `@` suggestions**: type an alias prefix in the message field. In Pi, choose a completion, then **Apply** (native) or **New ACP** (opens a separate setup form, without sending the draft). In ACP chats, use the arrow keys and Enter or click a matching preset for that provider. Escape dismisses the suggestions.
- **Instant cross-provider search**: Typing filters across every provider with keyboard navigation (`↑`/`↓`/`Enter`, `←`/`→` switches tabs when search is empty).
- **Inline reasoning levels**: Pick a model and its reasoning level (`off`, `low`, `med`, `high`, `max`) in one click, or adjust the active model's level in the picker footer.
- **One-click ★ Favorites / `@alias` presets**: Click ★ on any model row to save or remove it in your synced `Presets` preference. In any active session, **@** beside the model picker switches to a favorite in one press, and **Settings → Presets** (`?modal=pi.chrome.me/presets`) lets you rename or reorder aliases.

### Optional reasoning capabilities (web v1)

Native Pi `ModelInfo` exposes `reasoning` but not a list of supported efforts. A plugin can contribute to `plugin("composer").registry("effort-sources", { version: 1 })` using the types in `composer/effort-contract.web.ts`. Each contribution is an array of `{ id, component }`. Use a unique source ID. Mount a nonvisual component that calls its stable `report` callback from an effect with a **complete replacement** array of `{ providerName, model, levels }`. Match `ProviderRows.name` and the full model ID exactly. Include `off` only when permitted. Omit unknown models. Report `[]` on denial or unavailability; cancel late requests on unmount. Only report capabilities authorized for the current viewer, never credentials. This registry carries no insertable references, so it adds no Context Hub discovery source.

The picker, preset editor, @ menu and explicit inline Apply actions use current reports. Stale aliases cannot be applied until corrected; viewing a preset never rewrites it. For implicit model changes only, an unsupported inherited level becomes `medium` if available, otherwise the first supported Pi level. Non-reasoning models use `off`. Unknown or malformed reports, missing plugins, and sources that have not reported within three seconds fall back to Pi's normal options; late updates still take effect. This is UI validation, not a server-side policy. ACP levels remain provider-defined.

### Live preset names

Native favorites, the @ menu, inline suggestions, Apply and Context Hub resolve model display names from the current session or new-session workspace. Search by the saved alias, the displayed name or its hyphenated form. Context pins, existing shortcuts and routing IDs remain stable: selecting a suggestion inserts the saved alias. New starred models use the current name for the suggested alias. If the matching provider isn't available, the saved ID is shown rather than a name from another provider.

### Constrained popovers

The picker uses the available width and height on the selected side of the trigger. Tabs, search and footer stay outside the scrolling model list. Below 420px the effort pills can occupy a second line. If the controls and one row cannot fit together, the entire panel can also scroll. Run `npm run test:context` with `CHROMIUM_BIN` set to exercise 24 favorites at normal, narrow and short sizes.
