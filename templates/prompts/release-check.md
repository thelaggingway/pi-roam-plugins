---
description: Run full pre-release verification (format, typecheck, lint, tests, git status, docs check) before pushing or deploying.
argument-hint: [target environment]
---
Run a strict pre-release verification pass${1:+ for $ARGUMENTS}:

1. Check `git status` and `git diff --stat` to ensure no stray scratch files, debug logs, or secrets are staged or tracked.
2. Run formatting, typecheck, linter, manifest checks, and the full automated test suite.
3. Verify README/CHANGELOG/docs match the current plugin names, test counts, and behavior.
4. Report exact pass/fail counts, any remaining risks, and whether it is safe to push/deploy.
