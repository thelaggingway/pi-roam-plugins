---
description: Split a task into parallel implementation and an independent read-only review before finalizing.
argument-hint: <goal and target files>
---
Execute this task with clean separation between implementation and independent review:

Goal: $ARGUMENTS

1. Break the work into clear non-overlapping slices and run parallel worker subagents (or handle tightly coupled edits cleanly yourself).
2. Run formatting, typecheck, lint, and the full test suite locally.
3. Launch an independent read-only review pass checking for regressions, edge cases, and security issues.
4. Fix every valid finding, re-run verification, and report a concise summary with exact changed files and test counts.
