# Auto-Continue

Host-side transient drop & output-cutoff recovery. Disabled by default on every thread; opt in per thread from the **Auto-Continue** side pane to retry transient `429`/`5xx`/network drops with bounded exponential backoff even when the browser is closed.
