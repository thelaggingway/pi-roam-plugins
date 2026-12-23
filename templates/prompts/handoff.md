---
description: Generate a compact, secret-free context handoff summary to continue this task in a fresh session or model.
argument-hint: [next step or target model]
---
Produce a crisp, self-contained handoff brief for continuing this work in a fresh session${1:+ (focus: $ARGUMENTS)}.

Include ONLY verified facts (zero secrets, tokens, or raw command dumps):
1. **Objective & current state** (exact repo, branch, HEAD commit, clean/dirty tree).
2. **Decisions made & constraints** (non-negotiable boundaries, API limits, rejected approaches).
3. **Key files touched** (exact paths + 1-line role each).
4. **Remaining steps** (ordered checklist with exact verification commands).
