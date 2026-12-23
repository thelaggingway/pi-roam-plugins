# Starter Prompt Templates (`pi.prompt`)

Pi Roam `1.10.0`'s built-in `pi.prompt` plugin automatically discovers Markdown prompt templates from:

- **User-wide (every project on that machine):** `~/.config/pi/prompts/*.md`
- **Project-specific (that repo only):** `<repo>/.pi/prompts/*.md`

*(Note: Pi Roam reads `~/.config/pi/prompts`, not legacy `~/.pi/agent/prompts`.)*

Typing `/` at the start of any Pi Roam composer lists every discovered template with autocomplete and argument expansion (`$1`, `$ARGUMENTS`, etc.) — zero extra plugin code required.

## Included Starter Templates (`templates/prompts/`)

| Slash command | File | Purpose |
| --- | --- | --- |
| `/audit` | [`templates/prompts/audit.md`](../templates/prompts/audit.md) | Read-only P0/P1/P2 security, contract, and correctness audit |
| `/parallel-review` | [`templates/prompts/parallel-review.md`](../templates/prompts/parallel-review.md) | Parallel implementation + independent read-only review workflow |
| `/handoff` | [`templates/prompts/handoff.md`](../templates/prompts/handoff.md) | Secret-free context handoff brief for continuing in a fresh session |
| `/release-check` | [`templates/prompts/release-check.md`](../templates/prompts/release-check.md) | Pre-release format, typecheck, lint, test, and docs check |

## Install on Your Machine or Pi Roam Host

```sh
mkdir -p ~/.config/pi/prompts
cp templates/prompts/*.md ~/.config/pi/prompts/
```

They appear immediately under `/` in the composer (no `pi-roam apply` or restart needed).
