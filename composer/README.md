# Model Picker & Presets

Replaces Pi Roam's `ModelPicker` token with a fast, horizontal-tabbed model picker inspired by T3 Code, unified with your saved `@alias` presets.

- **Horizontal provider tabs**: **★ Favorites** first, then one tab per native or Bifrost upstream provider (`Anthropic`, `OpenAI`, `xAI`, `opencode-go`, etc.), plus **ACP provider tabs** (`Antigravity`, `Mistral Vibe`) on Home / New Session (strictly Architecture C — launches a genuine `yash.acp.session` thing).
- **Instant cross-provider search**: Typing filters across every provider with keyboard navigation (`↑`/`↓`/`Enter`, `←`/`→` switches tabs when search is empty).
- **Inline reasoning levels**: Pick a model and its reasoning level (`off`, `low`, `med`, `high`, `max`) in one click, or adjust the active model's level in the picker footer.
- **One-click ★ Favorites / `@alias` presets**: Click ★ on any model row to save or remove it in your synced `Presets` preference. In any active session, **@** beside the model picker switches to a favorite in one press, and **Settings → Presets** (`?modal=pi.chrome.me/presets`) lets you rename or reorder aliases.
