#!/bin/bash
set -eu
cd "$(dirname "$0")"
mkdir -p dist
swiftc -O -j 1 -module-cache-path "${TMPDIR:-/tmp}/sp-swift-cache" main.swift Screen.swift Point.swift Region.swift Raw.swift -o dist/sp-input
