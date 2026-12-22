#!/bin/bash
# 一条命令重拍截图：site/tools/capture.sh shots
set -euo pipefail
cd "$(dirname "$0")/../.."
mode=${1:-shots}
if [[ "$mode" != "shots" ]]; then
  echo "用法：$0 [shots]" >&2
  exit 2
fi
exec node site/tools/capture.mjs shots
