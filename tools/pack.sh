#!/bin/bash
# 打包成 dist/群游.app：自己带齐要用的，项目目录删了也能跑。用法：npm run pack
# 签名用钥匙串里现成的代码签名身份，没有就用临时签名；身份的名字、Team ID 只在运行时查，不写进仓库也不打印。
# 要指定就设 SHARK_SIGN_IDENTITY（设成 - 强制临时签名）。签名不变，用户给过的系统权限才会一直有效。
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; cd "$ROOT"
unset NODE_TLS_REJECT_UNAUTHORIZED
NAME="群游"; EXE="SharkPool"; ID="local.sharkpool"; VERSION="$(node -p "require('./package.json').version")"
export SHARK_BUILD="${SHARK_BUILD:-$(date +%Y%m%d.%H%M)}"
ELECTRON="$ROOT/node_modules/electron/dist/Electron.app"; OUT="${SHARK_OUT:-$ROOT/dist/$NAME.app}"; PY="${PYTHON:-/opt/homebrew/bin/python3}"
[[ "$OUT" == *.app && "$OUT" != -* ]] || { echo "输出路径须以 .app 结尾"; exit 1; }
helpers=(input own web power windows clip)
# 新版 Electron 装依赖时不带本体，第一次用到才下载
[ -d "$ELECTRON" ] || node node_modules/electron/install.js || true
[ -d "$ELECTRON" ] || { echo "找不到 Electron，先运行 npm install"; exit 1; }
command -v "$PY" >/dev/null || PY="$(command -v python3)" || { echo "找不到 Python 3，可以用 PYTHON= 指定"; exit 1; }
"$PY" -c "import PIL" 2>/dev/null || { echo "画图标要用 Pillow，先运行：$PY -m pip install pillow"; exit 1; }

echo "==> 检查"; npx tsc --noEmit -p . ; node tools/i18n.mjs
echo "==> 编译"; node tools/build.mjs
for n in "${helpers[@]}"; do bash "native/$n/build.sh"; done

echo "==> 组装"
mkdir -p "$(dirname "$OUT")"; rm -rf "$OUT"; ditto "$ELECTRON" "$OUT"
RES="$OUT/Contents/Resources"; APP="$RES/app"; rm -f "$RES/default_app.asar"
for d in shell/dist shell/capture/dist hub/dist app/dist phone/dist; do mkdir -p "$APP/$d"; ditto "$d" "$APP/$d"; done
for n in "${helpers[@]}"; do
  mkdir -p "$APP/native/$n/dist"
  install -m 0755 "native/$n/dist/sp-$n" "$APP/native/$n/dist/"
done
mkdir -p "$RES/power"
install -m 0755 native/power/{manage,timer}.sh "$RES/power/"
cp shell/capture/index.html "$APP/shell/capture/"
printf '{ "name": "shark-pool", "productName": "Shark Pool", "version": "%s", "main": "shell/dist/main.cjs" }\n' "$VERSION" > "$APP/package.json"

echo "==> Info.plist"
PL="$OUT/Contents/Info.plist"; PB=/usr/libexec/PlistBuddy
put() { "$PB" -c "Set :$1 $2" "$PL" 2>/dev/null || "$PB" -c "Add :$1 string $2" "$PL"; }
put CFBundleName "$NAME"; put CFBundleDisplayName "$NAME"; put CFBundleIdentifier "$ID"; put CFBundleExecutable "$EXE"; put CFBundleIconFile icon.icns
put CFBundleShortVersionString "$VERSION"; put CFBundleVersion "$SHARK_BUILD"; put NSHumanReadableCopyright "$NAME"
put NSAppleEventsUsageDescription "当你在手机或另一台 Mac 上选择重启或关机时，群游需要向这台 Mac 发送相应的系统指令。"
put NSLocalNetworkUsageDescription "群游在同一个 Wi‑Fi 里查找记住的 Mac，并让已配对的设备直接连接。"
# Apple TN3179：应用浏览或发布 Bonjour 服务时声明服务类型。
"$PB" -c "Delete :NSBonjourServices" "$PL" 2>/dev/null || true
"$PB" -c "Add :NSBonjourServices array" -c "Add :NSBonjourServices:0 string _shoal._tcp" "$PL"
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
sign() {
  for n in "${helpers[@]}"; do
    codesign --force --timestamp=none -s "$1" "$APP/native/$n/dist/sp-$n" || return 1
  done
  codesign --force --deep --timestamp=none -s "$1" "$OUT"
}
if [ "$WHO" = "-" ]; then echo "没有可用的签名身份，用临时签名"; sign -
elif sign "$WHO" 2>"$TMP/sign.log"; then echo "用钥匙串里的身份签好了"
else echo "用钥匙串里的身份没签成（多半是证书过期或钥匙串锁着），改用临时签名"; sign -; fi
codesign --verify --deep --strict "$OUT"
# Electron 包里的日期是 1980 年，不改的话系统以为应用没变过，图标和名字都不重新读
touch "$OUT"
echo "完成：${OUT}（$(du -sh "$OUT" | cut -f1)）"
