#!/bin/bash
# 真 App 的画面，短片和截图用。只用现成的模拟器，不新建；拍完关机。
#   site/tools/app-take.sh build                  把 ios/ 拷一份，换上演示数据（site/tools/take/setup.py），编译
#   site/tools/app-take.sh take [zh,en] [3,4]     录 3 派出去的活、4 看电脑画面；1 桌面小组件、2 锁屏提醒取现成原图。产出 dist/take/app-{zh,en}/{1..4}/
#   site/tools/app-take.sh shots                  重出 site/media/shots/iphone-*
# 电脑画面用 dist/take/tmp/desk/desk-{zh,en}.png，由 site/tools/film/shoot.mjs desk 从同一场戏里截。
set -euo pipefail
cd "$(dirname "$0")/../.."
D=$PWD/dist/take/tmp B=io.github.1518213712-eng.shoal
mkdir -p "$D"
if [[ $1 == shots ]]; then mkdir -p site/media/shots; fi
export SHARK_HOME="$D/home"
rest(){ perl -e "select undef,undef,undef,$1"; }
calm(){ until sysctl -n vm.loadavg | awk '{print "负载",$2;exit !($2<12)}'; do rest 15; done; }
if [[ $1 == build ]]; then
 calm
 rm -rf "$D/ios"; cp -cR ios "$D/"
 mkdir -p "$D/product/mobile"; cp product/mobile/prose.json "$D/product/mobile/"
 if [[ ! -d "$D/build/SourcePackages" ]]; then mkdir -p "$D/build"; cp -cR dist/ios/.build/SourcePackages "$D/build/"; fi
 python3 site/tools/take/setup.py
 extra=()
 /usr/bin/sandbox-exec -p '(version 1)(allow default)' /usr/bin/true 2>/dev/null || extra=(-IDEPackageSupportDisableManifestSandbox=1 -IDEPackageSupportDisablePackageSandbox=1 'OTHER_SWIFT_FLAGS=$(inherited) -disable-sandbox')
 nice -n 10 xcodebuild build "${extra[@]}" -project "$D/ios/Shoal.xcodeproj" -scheme Shoal -derivedDataPath "$D/build" -destination 'generic/platform=iOS Simulator' -jobs 4 -disableAutomaticPackageResolution -skipPackageUpdates CODE_SIGN_IDENTITY=- ARCHS=arm64 COMPILER_INDEX_STORE_ENABLE=NO >"$D/build.log" 2>&1 || { grep 'error:' "$D/build.log" | head; exit 1; }
 echo 编好了; exit 0
fi
S=$(xcrun simctl list devices | sed -nE "s/^ *${SIM:-shoal-eight} \(([0-9A-F-]+)\).*/\1/p" | head -1)
[[ -n $S ]] || { echo "没有 ${SIM:-shoal-eight}"; exit 1; }
calm
# 12 小时制，状态栏才写 9:41，不写 09:41。要在开机前写好，拍完去掉
PREF=~/Library/Developer/CoreSimulator/Devices/$S/data/Library/Preferences/.GlobalPreferences.plist
plutil -replace AppleICUForce12HourTime -bool YES "$PREF"
trap 'xcrun simctl status_bar "$S" clear || true; xcrun simctl spawn "$S" defaults delete -g AppleICUForce12HourTime 2>/dev/null || true; xcrun simctl shutdown "$S" || true' EXIT
xcrun simctl boot "$S" 2>/dev/null || true
xcrun simctl bootstatus "$S" >"$D/boot.log"; echo 开机了
# 刚开机那几分钟它自己在忙，录出来会掉帧，也拖慢整台电脑：静下来再拍
calm
xcrun simctl install "$S" "$D/build/Build/Products/Debug-iphonesimulator/Shoal.app"
words(){ if [[ $1 == zh ]]; then a=(-water abyss -noresume YES -AppleLanguages "(zh-Hans)" -AppleLocale zh_CN); else a=(-water abyss -noresume YES -AppleLanguages "(en)" -AppleLocale en_US); fi; }
if [[ $1 == shots ]]; then
 xcrun simctl status_bar "$S" override --time 9:41 --batteryState charged --batteryLevel 100 --wifiBars 3 --cellularBars 4
 for lang in zh en; do for tone in black white; do
  words $lang; xcrun simctl ui "$S" appearance "$([[ $tone == black ]] && echo dark || echo light)"
  xcrun simctl launch --terminate-running-process "$S" "$B" -demo live -frames "$D/desk" "${a[@]}"
  rest 6
  xcrun simctl io "$S" screenshot "$D/s.png"
  cwebp -quiet -resize 1170 2532 -q 82 "$D/s.png" -o site/media/shots/iphone-$lang-$tone.webp
 done; done
else
 for lang in $(tr , ' ' <<<"${2:-zh,en}"); do words $lang
  # 主屏幕上的小组件、锁屏上弹出的提醒：ios/ 那边在同一台模拟器上拍的原图
  for k in 1:home 2:lock; do mkdir -p "dist/take/app-$lang/${k%:*}"; rm -f "dist/take/app-$lang/${k%:*}"/*; python3 -c 'import sys;from PIL import Image;Image.open(sys.argv[1]).convert("RGB").save(sys.argv[2],quality=95)' "dist/ios/look/eight/site/widget-${k#*:}-$lang.png" "dist/take/app-$lang/${k%:*}/00001.jpg"; done
  python3 site/tools/take/record.py "$S" "$lang" "${3:-3,4}" "${a[@]}"; done
fi
