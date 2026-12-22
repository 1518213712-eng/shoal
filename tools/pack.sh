#!/bin/bash
# 打包成 dist/群游.app：自己带齐要用的，项目目录删了也能跑。用法：npm run pack
# 签名用钥匙串里现成的代码签名身份，没有就用临时签名；身份的名字、Team ID 只在运行时查，不写进仓库也不打印。
# 要指定就设 SHARK_SIGN_IDENTITY（设成 - 强制临时签名）。签名不变，用户给过的系统权限才会一直有效。
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; cd "$ROOT"
unset NODE_TLS_REJECT_UNAUTHORIZED
NAME="群游"; EXE="SharkPool"; ID="local.sharkpool"; VERSION="$(node -p "require('./package.json').version")"
export SHARK_BUILD="${SHARK_BUILD:-$(date +%Y%m%d.%H%M)}"
ELECTRON="$ROOT/node_modules/electron/dist/Electron.app"; OUT="$ROOT/dist/$NAME.app"; PY="${PYTHON:-/opt/homebrew/bin/python3}"
# 新版 Electron 装依赖时不带本体，第一次用到才下载
[ -d "$ELECTRON" ] || node node_modules/electron/install.js || true
[ -d "$ELECTRON" ] || { echo "找不到 Electron，先运行 npm install"; exit 1; }
command -v "$PY" >/dev/null || PY="$(command -v python3)" || { echo "找不到 Python 3，可以用 PYTHON= 指定"; exit 1; }
"$PY" -c "import PIL" 2>/dev/null || { echo "画图标要用 Pillow，先运行：$PY -m pip install pillow"; exit 1; }

echo "==> 检查"; npx tsc --noEmit -p . ; node tools/i18n.mjs
echo "==> 编译"; node tools/build.mjs; bash native/input/build.sh; bash native/own/build.sh; bash native/web/build.sh

echo "==> 组装"
mkdir -p dist; rm -rf "$OUT"; ditto "$ELECTRON" "$OUT"
RES="$OUT/Contents/Resources"; APP="$RES/app"; rm -f "$RES/default_app.asar"
for d in shell/dist shell/capture/dist hub/dist app/dist phone/dist native/input/dist native/own/dist native/web/dist; do mkdir -p "$APP/$d"; ditto "$d" "$APP/$d"; done
cp shell/capture/index.html "$APP/shell/capture/"
printf '{ "name": "shark-pool", "productName": "Shark Pool", "version": "%s", "main": "shell/dist/main.cjs" }\n' "$VERSION" > "$APP/package.json"

echo "==> Info.plist"
PL="$OUT/Contents/Info.plist"; PB=/usr/libexec/PlistBuddy
put() { "$PB" -c "Set :$1 $2" "$PL" 2>/dev/null || "$PB" -c "Add :$1 string $2" "$PL"; }
put CFBundleName "$NAME"; put CFBundleDisplayName "$NAME"; put CFBundleIdentifier "$ID"; put CFBundleExecutable "$EXE"; put CFBundleIconFile icon.icns
put CFBundleShortVersionString "$VERSION"; put CFBundleVersion "$SHARK_BUILD"; put NSHumanReadableCopyright "$NAME"
put NSLocalNetworkUsageDescription "手机和这台电脑在同一个 Wi‑Fi 时，画面直接送过去，不绕外网"
for k in NSMicrophoneUsageDescription NSCameraUsageDescription NSAudioCaptureUsageDescription NSBluetoothAlwaysUsageDescription NSBluetoothPeripheralUsageDescription ElectronAsarIntegrity; do "$PB" -c "Delete :$k" "$PL" 2>/dev/null || true; done
mv "$OUT/Contents/MacOS/Electron" "$OUT/Contents/MacOS/$EXE"

echo "==> 关掉调试入口"; "$PY" tools/fuses.py "$OUT"

echo "==> 图标"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
"$PY" tools/icon.py "$TMP/icon.png"; SET="$TMP/icon.iconset"; mkdir -p "$SET"
for s in 16 32 128 256 512; do sips -z $s $s "$TMP/icon.png" --out "$SET/icon_${s}x${s}.png" >/dev/null; sips -z $((s*2)) $((s*2)) "$TMP/icon.png" --out "$SET/icon_${s}x${s}@2x.png" >/dev/null; done
iconutil -c icns "$SET" -o "$RES/icon.icns"; rm -f "$RES/electron.icns"

echo "==> 签名"
WHO="${SHARK_SIGN_IDENTITY:-}"; [ -n "$WHO" ] || WHO="$(security find-identity -v -p codesigning 2>/dev/null | awk '/^ *[0-9]+\) [0-9A-F]{40} /{print $2; exit}')"; [ -n "$WHO" ] || WHO="-"
xattr -cr "$OUT" || true
sign() { for f in "$APP/native/input/dist/sp-input" "$APP/native/own/dist/sp-own" "$APP/native/web/dist/sp-web"; do codesign --force --timestamp=none -s "$1" "$f" || return 1; done; codesign --force --deep --timestamp=none -s "$1" "$OUT"; }
if [ "$WHO" = "-" ]; then echo "没有可用的签名身份，用临时签名"; sign -
elif sign "$WHO" 2>"$TMP/sign.log"; then echo "用钥匙串里的身份签好了"
else echo "用钥匙串里的身份没签成（多半是证书过期或钥匙串锁着），改用临时签名"; sign -; fi
codesign --verify --deep --strict "$OUT"
# Electron 包里的日期是 1980 年，不改的话系统以为应用没变过，图标和名字都不重新读
touch "$OUT"
echo "完成：${OUT}（$(du -sh "$OUT" | cut -f1)）"
