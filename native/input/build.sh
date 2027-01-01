#!/bin/bash
set -eu
cd "$(dirname "$0")"
mkdir -p dist
swiftc -O -j 1 -module-cache-path "${TMPDIR:-/tmp}/sp-swift-cache" main.swift Screen.swift Frames.swift Point.swift Raw.swift Keyboard.swift KeyGuard.swift Unlock.swift -o dist/sp-input
