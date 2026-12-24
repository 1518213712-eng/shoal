#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p dist
swiftc -O -j 1 -module-cache-path "${TMPDIR:-/tmp}/sp-swift-cache" main.swift -o dist/sp-power
