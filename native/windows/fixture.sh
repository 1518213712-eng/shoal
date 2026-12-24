#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
export SHARK_HOME="$(mktemp -d)"
trap 'rm -rf "$SHARK_HOME"' EXIT
cache="${TMPDIR:-/tmp}/sp-windows-cache"
swiftc -j 1 -module-cache-path "$cache" fixture.swift -o "$SHARK_HOME/fixture"
swiftc -j 1 -D WINDOW_FIXTURE -module-cache-path "$cache" main.swift Window.swift -o "$SHARK_HOME/sp-windows"
"$SHARK_HOME/fixture" "$SHARK_HOME/sp-windows"
