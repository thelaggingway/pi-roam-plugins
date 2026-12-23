# Checkpoints

Automatically captures side-effect-free git tree snapshots (`git write-tree` using a temporary index file — zero stash or branch pollution) before the first file-mutating tool of each turn, with `checkpoints__list` / `checkpoints__rewind` tools and a session **Checkpoints** side pane.
