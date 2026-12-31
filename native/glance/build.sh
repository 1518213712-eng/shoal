#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
arch="${ARCH:-$(uname -m)}"
case "$arch" in
  arm64|x86_64) ;;
  *) echo "不支持的架构 $arch" >&2; exit 1 ;;
esac
flags=(-parse-as-library -O -j 1 -target "$arch-apple-macosx13.0" -module-cache-path "${TMPDIR:-/tmp}/sp-swift-cache")
if [[ "${1:-}" == test ]]; then
  base="${TMPDIR:-/tmp}"
  out="$(mktemp -d "${base%/}/glance-test.XXXXXXXX")"
  export HOME="$out" SHARK_HOME="$out" CFFIXED_USER_HOME="$out"
  swiftc "${flags[@]}" State.swift Face.swift Tests.swift -o "$out/test"
  "$out/test"
  "$out/test" pipe > "$out/actions"
  { printf '{"ready":true}\n'; printf '{"action":"%s"}\n' pending open new remove; } | cmp - "$out/actions"
  cat "$out/input" | "$out/test" eof > "$out/eof"
  test ! -s "$out/eof"
  printf "invalid\n" | "$out/test" eof > "$out/invalid"
  test ! -s "$out/invalid"
  echo "首绘就绪仅一次、重复更新、四种动作、移除退出、断开静默退出通过"
else
  mkdir -p dist
  swiftc "${flags[@]}" State.swift Face.swift main.swift -o dist/sp-glance
fi
