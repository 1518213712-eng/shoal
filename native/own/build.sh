#!/bin/bash
# 编译 native/own/dist/sp-own
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p dist
clang -O2 -Wall -Wextra -mmacosx-version-min=13.0 -o dist/sp-own own.c
