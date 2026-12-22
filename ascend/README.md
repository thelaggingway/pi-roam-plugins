# Ascend

One window around everything: the sidebar lists every view and every session, the main area shows one of them, and **Views** and **Layout** stand at the top right. Moving between views never leaves the window; Back and links work, since the address holds what shows.

Its five designs, their names and the Mountains background follow the Summit layout design of the T3 Code fork `thelaggingway/t3code` (`custom-frontend`), whose design is credited to [Fayeque Peerzade](https://x.com/fayequepeerzade). The other backgrounds are its own. The Figtree font is under the OFL (`fonts/OFL.txt`).

- **Home** starts a session and shows what waits on you, what is ready for review and what works.
- **Views** come from plugins, each its own: Feed, Canvas, Teams, Stats and Instabox, and behind "more views" Amp and Capy. A plugin adds one by contributing to `AscendViews` (`contract.web.ts`); turned off, its view is gone and nothing else changes.
- **Layout** (top right): Ridge, Vista, Traverse, Drift, Horizon, or any sidebar with any Home; row density, theme, and the background: Contours, Aurora, Paper, Coast, Dusk, Mountains or None. Each background brings an accent that suits it, in light and dark. All but Mountains are CSS and inline SVG; nothing moves. A preference of the person's own, on every device.
- **The sidebar** lists the sessions, each over its subagents (Pi's own: name, state, model) and the sessions nested under it. One small panel filters by status (open, working, needs you, settled, archived), project, group and machine; a choice stands there only where there is more than one.
- **Right click** a session, or ⋯ by its name: open it in a tab or a browser tab, copy its link, pin, mark unread, settle, snooze, group, nest; rename, move its machine and folder, archive, delete. Pi's own acts stand only where you may do them.
- **What you keep about your sessions** (pins, settled, snoozed, groups, nesting, tabs) is in two tables of Pi's store, yours alone and the same on every device (`triage.server.ts`). A settled session comes back when it answers again; one that works or asks for you is never hidden. Groups are flat. Nesting is one level deep. A session deleted for good takes its row with it.
- **Tabs** stand across the top once a session has one, and are gone with the last.
- **Views** (top right) ends in a grid of every settings page there is: your own sections (`?modal=pi.chrome.me/…`, Appearance and Presets among them), the provider, environment, vault, MCP and public address of this Pi, Plugins, Global, and Pi's own app. One whose plugin or thing is gone isn't listed.
- **Keys**: Alt with H Home, F Feed, C Canvas, T Teams, U Stats, A Amp, Y Capy, I Instabox, N New session, Z Zen; in the tabs W closes, [ and ] go round.
- **Left out** of the fork on purpose: spaces and rules that sort sessions by themselves, notes on groups and on the canvas (Pi has boards), and its own model picker. "Filter by this machine or project" is in the filter panel alone, not in the menu too.
