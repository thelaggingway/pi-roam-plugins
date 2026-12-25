#!/bin/sh
# Run from a stable, trusted checkout, never from Pi's managed plugin cache.
set -eu
src=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd -P)
root=${1:?Pass a project .pi directory or a user config directory explicitly}
mode=${2:-install}
case "$mode" in install|remove) ;; *) echo 'Expected install or remove' >&2; exit 2;; esac
for path in prompts/capture.md prompts/recall.md skills/capture/SKILL.md skills/recall/SKILL.md; do
  dest="$root/$path"
  if [ "$(readlink "$dest" 2>/dev/null || :)" = "$src/$path" ]; then
    if [ "$mode" = remove ]; then unlink "$dest"; fi
  elif [ "$mode" = install ]; then
    if [ -e "$dest" ] || [ -L "$dest" ]; then echo "Keeping existing $dest" >&2; continue; fi
    mkdir -p "$(dirname "$dest")"
    ln -s "$src/$path" "$dest"
  fi
done
