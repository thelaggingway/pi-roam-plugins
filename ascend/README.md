# Ascend

One streamlined ADE shell around everything: a single crisp **Ridge** sidebar, clean **Home** composer, **Feed** as the one triage queue, unified Pi + ACP session list, live **InstaBox Fleet** VM status chip in the footer, and fully customizable Appearance (custom colors + custom wallpaper + JSON theme export/import).

- **Home** starts a native Pi session or launches an Architecture-C **ACP session** (Antigravity / Mistral Vibe) directly when chosen from the Model Picker's ACP tabs.
- **Feed** (`feed`) is the single triage queue; Home stays clutter-free instead of duplicating the session list.
- **Top-left `+` menu** creates a **New session**, **New ACP session**, **New project**, or **New group** upfront.
- **Sidebar** pins only daily views (**Home**, **Feed**) over ONE unified session list combining native Pi sessions (with subagents, 1-level nesting, status + time-window + project/group/`#label`/machine filters, right-click menu, and collapsible **Settled** & **Archived** buckets) and folded **ACP Agent** sessions (with full right-click/`⋯` menus, Projects, Groups, `#labels`, Pin, Snooze, Settle, and Tabs).
- **Views** (top right & footer) searches every enabled plugin view (**Swarm**, **Instabox**, **Stats**, plus any optional views you toggle on live in **Settings → Plugins** like **Council**, **Canvas**, **Amp**, or **Capy**) and ends in the 3-column Settings grid.
- **Appearance** (`?modal=pi.chrome.me/appearance`): Light/Dark/System theme, Comfortable/Compact rows, a searchable library with 47 MIT-licensed OpenCode themes, custom **Accent / Background / Foreground** colors, custom **Wallpaper** (URL or uploaded image with opacity & blur), JSON export, and a universal importer for Ascend, OpenCode, OpenChamber, Zed JSON, and Omarchy `colors.toml`.
- **Side chat (BTW)**: open `+ → Side chat (BTW)` inside any session to ask a quick side question seeded with a read-only context digest of the main session — isolated in a hidden private Pi session with your full tabbed `ModelPicker`, leaving zero trace in the main transcript or sidebar.
- **Footer**: Connection status, live **InstaBox Fleet VM count** chip (click to filter sidebar to VM-backed sessions), active working count, and needs-you shortcut.
- **Phone bar**: 3 mobile triage tabs (**Home**, **Feed**, **Session**).
- **Keys**: Alt with H Home, F Feed, T Swarm, I Instabox, U Stats, N New session, Z Zen (plus C Canvas, O Council, A Amp, Y Capy when enabled); in pinned tabs W closes, `[` and `]` cycle.

## Triage a session

Hover over a sidebar row to snooze or settle it without leaving your current thread. A linked GitHub PR appears as a numbered pill. Live status uses the owner’s authenticated `gh` CLI. On mobile, tap the Stats ring in the composer to see the context budget and compaction controls. [See both views](../docs/SCREENSHOTS.md#sessions-and-host-settings).

### Session discovery

Context Hub offers named Pi sessions from the reader’s role-visible directory. Native inline results leave nearby sessions to Pi chips; other projects offer editable `@session:<slug>` labels. No transcript is read.

### Project discovery

Type a project name after `@` and select the Projects result for a plain `@project:<slug>` reference. Only role-visible coding projects are listed. Matching precedes the 80-result cap. Native workspace chips and the explicit **Open project** action remain separate.

### Smart titles & labels (opt-in)

Right-click a session → **Labels** → **Add / edit labels…** (if shown) → **Smart titles & labels…**. The Pi owner can edit 27 starter descriptions, add custom rules, turn individual rules off, and enable either provider independently. These are private automation settings, not Context Hub resources. Editing a rule does not schedule an external request or reprocess history.

- **Titles** require the owner's Composer preset `@qwen4-bless` for `Boundless/qwen/qwen4-35b-a3b`. Only a name matching Pi's first-message fallback is replaced; a different name at completion wins. No fallback model.
- **Labels** require `TYPESAFE_API_KEY` or `JEV_API_KEY` in the Pi server environment. Never put keys in descriptions. Jev receives enabled rules together and scores each independently. Up to five labels at 85% or higher by default; change both controls in the editor. Explicit additions persist and removed labels are suppressed. Unavailable or invalid responses leave labels alone.
- Private owner Pi main conversations only. On the first eligible answered turn after opt-in and every five thereafter, the selected services can receive up to 2,000 characters of request and final answer, not attachments, tool results, expanded mentions or reasoning. Titles are requested only while the name matches the request prefix. Shared sessions, side chats, ACP threads and historical backfill are excluded. Disable both toggles to stop future requests. Provider usage may incur charges.
