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

The active sidebar filter (including search) survives reloads in this browser, separately for each signed-in person. **Filters → Reset** clears it without deleting named lenses. If browser storage is blocked, filters work in memory.

Hover over a sidebar row to snooze or settle it without leaving your current thread. A linked GitHub PR appears as a numbered pill. Live status uses the owner’s authenticated `gh` CLI. On mobile, tap the Stats ring in the composer to see the context budget and compaction controls. [See both views](../docs/SCREENSHOTS.md#sessions-and-host-settings).

### Session discovery

Context Hub offers named Pi sessions from the reader’s role-visible directory. Native inline results leave nearby sessions to Pi chips; other projects offer editable `@session:<slug>` labels. No transcript is read.

### Project discovery

Type a project name after `@` and select the Projects result for a plain `@project:<slug>` reference. Only role-visible coding projects are listed. Matching precedes the 80-result cap. Native workspace chips and the explicit **Open project** action remain separate.

### Smart titles & labels (opt-in)

Right-click a session → **Labels** → **Add / edit labels…** (if shown) → **Smart titles & labels…**. The Pi owner can edit 37 starter descriptions across Activity, Domain, Context and Project / Product, add custom rules, turn individual rules off, and enable either provider independently. These are private automation settings, not Context Hub resources. Editing a rule does not schedule an external request or reprocess history.

1. Enable the desired automation options and choose **Save settings** or **Save & review existing sessions…**. For Pi-only automation choose **Each Pi session’s own worker** (the default for new settings). The answering worker already has model access, so there is no second thread, startup prompt, or fallback. Each private session, including remote Pi sessions, must have access to the selected providers. Existing worker choices are preserved: to switch, uncheck ACP, select this option and save. This does not delete the old worker.

   ACP requires a dedicated local worker. With ACP enabled, saving **Create a private Qwen4 worker** creates one with the owner's `@qwen4-bless` preset (`Boundless/qwen/qwen4-35b-a3b`) and sends one startup request. Alternatively select an existing private Pi session on This device. After a dedicated worker restarts, send it one short message to resume. Excerpts are processed without posting to that chat. The worker is excluded from backfill.
2. **Review existing sessions…** works independently of automatic naming and labeling. Choose titles, labels or both. For sleeping Pi threads, use **Preview worker** to process the batch through one private Pi session on This device that has just answered. With no dedicated worker saved, the open Pi thread is preselected. The preview checks that worker before sending excerpts. If it is asleep, your selections are preserved; choose another ready session. No new chat message is posted and automation settings do not change. ACP continues to use its saved worker. Select specific Pi or ACP threads and send for preview. Only this click sends selections for inference. Inspect the proposed titles and final labels. Apply one proposal directly with its row button, or check the rows you want and **Apply selected**. Only rows with a change to apply have a checkbox. A labels-only proposal can be applied even if the title provider fails. Previews expire in an hour or when closed. If thread or rules changed, preview again. Existing titles not matching the first-message fallback or ACP placeholder are kept; ACP has no title-origin field. A name exactly matching the fallback cannot be distinguished from an automatic one.
3. For ongoing use, enable titles and/or labels, optionally including private ACP sessions. The worker uses Pi's configured **TypeSafe** classifier, `jev-latest`. It scores the enabled names and descriptions independently (65% minimum, five labels by default). There is no below-threshold fallback. Unmodified 27-rule starter presets adopt the expanded library, replacing the old 85% default; customized rule sets stay intact. Manual additions persist; explicitly removed labels stay suppressed. The first eligible native response and every five thereafter are evaluated. ACP uses completed person-initiated exchanges 1, 6, 11, … . A title is generated only while it matches a fallback. No automatic historical sweep.

Only the Pi owner can configure and run this. Shared and side sessions are excluded. Each selected provider receives up to 2,000 characters. Jev sees the current or newly generated title, opening exchange, up to two spaced earlier exchanges and latest completed exchange. Qwen title generation uses the latest exchange and optional opening name; avoid including sensitive information in messages or rules. Normal provider costs may apply. No tool history, attachments, expanded mentions or reasoning blocks are selected. Provider failure leaves the corresponding field alone. To check access use a one-row preview. Disable both automation toggles to stop future background requests.
