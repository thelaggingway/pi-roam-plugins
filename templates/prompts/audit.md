---
description: Read-only security, contract, and correctness audit of recent changes or a specific scope.
argument-hint: [commit-range or focus area]
---
Run a concise, read-only audit on ${ARGUMENTS:-the current git diff and recently touched files}. Do NOT edit any files.

Check and report findings ordered by severity (P0 / P1 / P2) with exact `file:line` citations:
1. Security boundaries, auth/owner enforcement, secret leakage, and injection surfaces.
2. Contract & API compliance against the installed framework/SDK types and schemas.
3. Edge cases, race conditions, error handling, and silent failures.

End with a crisp verdict (**Pass**, **Pass with minor notes**, or **Needs fixes**) and only concrete, actionable findings.
