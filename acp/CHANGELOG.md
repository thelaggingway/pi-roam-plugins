# Changelog

## Unreleased

- Render Markdown answers and add Copy and Quote to messages. Keep the existing time, TTFT and tok/s displays.
- Preserve browser editing shortcuts and add Paste text, file picker, image paste and drop on the prompt. Up to four files (1.5 MiB combined). UTF-8 files become prompt text, including in history (200,000 characters total). PNG/JPEG/WebP use ACP image blocks only with agents advertising image prompts; history records image names, not image bytes.

## [0.1.0]

- Initial standalone zero-fork Pi Roam 1.10.0 plugin `acp` for Google Antigravity (`agy acp`) and Mistral Vibe (`vibe-acp`).
- Implemented `AcpProviderKind`, `AcpSessionKind`, NDJSON ACP client (v2/v1), strict single-owner Antigravity TOS enforcement, isolated `0700` profiles, Pi Roam `Secrets` API key storage, startup recovery, Code Mode `thingTools`, and Coding app UI & rail integration.
