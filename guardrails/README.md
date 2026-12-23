# Guardrails

Declarative pre-tool permission rules (`allow` / `deny` / `ask`) evaluated in `ToolTask.beforeTool`. Completely **OFF by default** in every thread until explicitly enabled from the **Guardrails** side pane or enforced and locked onto child / InstaBox VM threads by a parent agent via `guardrails__set_policy`.
