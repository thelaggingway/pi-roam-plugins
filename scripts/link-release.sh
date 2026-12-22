#!/bin/sh
# Links the installed Pi Roam release's packages into node_modules, so types and tests use exactly the build that runs
# the plugins (npm carries other versions only). Run after `npm install` and after every Pi Roam upgrade.
set -eu
cd "$(dirname "$0")/.."
release="${PI_ROAM_RELEASE:-${XDG_DATA_HOME:-$HOME/.local/share}/pi/install/current}/node_modules"
[ -d "$release/@earendil-works/pi-roam" ] || { echo "no Pi Roam release at $release" >&2; exit 1; }
mkdir -p node_modules/@types
# $1: a package or scope of the release. A real folder in its place is another version npm installed: said, not hidden.
link() {
	if [ -e "node_modules/$1" ] && [ ! -L "node_modules/$1" ]; then
		echo "node_modules/$1 is installed: remove node_modules and install again (.npmrc keeps peers out)" >&2
		exit 1
	fi
	ln -sfn "$release/$1" "node_modules/$1"
}
link @earendil-works
for name in react react-dom csstype @types/node @types/react @types/react-dom; do link "$name"; done
echo "linked $(readlink -f "$release/..")"
