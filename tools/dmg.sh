#!/bin/bash
# 把 dist/群游.app 装进 dist/Shoal-<版本>-<架构>.dmg，传到 GitHub Releases 用。
# 公开发布前这样打包：SHARK_SIGN_IDENTITY=- npm run pack && bash tools/dmg.sh
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; cd "$ROOT"
APP="dist/群游.app"; ELECTRON="node_modules/electron/dist"
[ -d "$APP" ] || { echo "没有 $APP，先运行 npm run pack"; exit 1; }
codesign --verify --deep --strict "$APP"
# 开发证书里写着本人的名字，别人的电脑也不认它，不往外发
if codesign -dvv "$APP" 2>&1 | grep -q '^Authority=Apple Development'; then echo "这一份签的是个人开发证书，换成 SHARK_SIGN_IDENTITY=- 重新打包"; exit 1; fi
VERSION="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$APP/Contents/Info.plist")"
OUT="dist/Shoal-$VERSION-$(lipo -archs "$APP/Contents/MacOS/SharkPool" | tr ' ' '-').dmg"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
ditto "$APP" "$TMP/群游.app"; ln -s /Applications "$TMP/Applications"
# 随安装包一起给出各部分的许可证
L="$TMP/许可证 Licenses"; mkdir "$L"
cp LICENSE THIRD_PARTY_NOTICES.md app/fonts/*-OFL.txt app/src/ascii-sharks/LICENSE "$L/" 2>/dev/null || true
cp LICENSE "$L/LICENSE.txt"; rm -f "$L/LICENSE"; cp app/src/ascii-sharks/LICENSE "$L/ascii-sharks-LICENSE.txt"
cp "$ELECTRON/LICENSE" "$L/electron-LICENSE.txt"; cp "$ELECTRON/LICENSES.chromium.html" "$L/"
rm -f "$OUT"; hdiutil create -quiet -volname "群游 Shoal" -srcfolder "$TMP" -fs HFS+ -format ULMO "$OUT"; hdiutil verify -quiet "$OUT"
echo "完成：${OUT}（$(du -h "$OUT" | cut -f1 | tr -d ' ')）"; shasum -a 256 "$OUT"
