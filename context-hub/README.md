# Context Hub

Use **@ Context** on Home, in Pi sessions or beside ACP's prompt. Search local sources, or choose a category. Inspect a result before **Insert into draft** or use its separate navigation action. Use arrows to move, Enter to select and Escape to close. On phones the browser opens as a sheet.

- **Inline:** type `@` plus two or more characters to match opted-in local references (e.g. `@devices` or `@checkpoints` where data exists). These insert plain text. Pi's existing mentions and the Composer/ACP `@alias` completions remain independent. Native aliases require Apply or New ACP; in ACP, picking a matching preset applies it in that provider.
- **Native @ mentions:** choose a native type to search its source in the base workspace and insert a real Pi chip. Use Pi's normal inline menu for additional chip scopes and path-specific behavior. ACP receives no native chips or implicit access; use explicit references or its attachment controls.
- **Favorites & recent:** pin a local reference with ☆. Only provider/item keys (40 pins, 15 recent) are saved per person; removed or inaccessible records no longer appear. Explicit categories, including connected apps, are excluded. Review inserted text before sending it to any agent or shared thread.
- **Executor apps (v1.1):** as the owner, open **@ Context → Connected apps → Executor apps → Load apps**. Filter locally and preview a reference before inserting it. Select an app and press **Inspect** to see tool and skill names without running those tools. **Settings → Executor** controls opt-in inline matching and the 10-minute cache. See the [Executor guide](../executor/README.md).
- **Other connected searches:** owner only. Choose a category, enter a separate query and press **Search**. Executor tools returns names, Workspace memory returns record references, Notion returns page links. No excerpts, arbitrary tool execution, account selection or automatic retries. Multiple accounts or unavailable schemas may prevent a search. Approval requests must be handled through Executor.
- **Workflows:** navigation or draft assistance only. Use the existing workflow UI for confirmation. No automatic worker launch, task dispatch, machine connection, checkpoint rewind or repository write.

Disabling Context Hub in Settings → Plugins removes its extra controls, not Pi mentions or the independent preset flows. Enabling individual provider plugins determines which categories appear. Install the whole suite source, not isolated copies of its contract files.

See the [architecture and provider inventory](../docs/CONTEXT-HUB.md) and [provider guide](../docs/CONTEXT-PROVIDER-GUIDE.md).
