#!/bin/bash
# README 的图：电脑和手机网页现拍，iPhone 的从真 App 截图里取，最后拼主图和分享图。
#   site/tools/capture.sh shots               全部
#   site/tools/capture.sh shots en black      只补电脑和手机网页那一套
set -euo pipefail
cd "$(dirname "$0")/../.."
[[ ${1:-shots} == shots ]] || exit 2
if (( $# )); then shift; fi
mkdir -p dist/shots dist/take/tmp
export TMPDIR="$PWD/dist/take/tmp"
rest(){ until sysctl -n vm.loadavg | awk '{print "load",$2;exit !($2<12)}'; do sleep 15; done; }
if (( $# )); then rest; exec nice -n 10 node site/tools/capture.mjs shots "$@"; fi
for lang in zh en; do for tone in black white; do rest; nice -n 10 node site/tools/capture.mjs shots $lang $tone; done; done
# iPhone App：真 App 在模拟器里拍好的侧栏页，ios/ 那边放在 dist/ios/look/seven/，这里只裁成同一个尺寸
for lang in zh en; do for tone in black white; do
  [[ $tone == black ]] && look=dark || look=light
  cwebp -quiet -crop 0 6 1206 2610 -resize 1170 2532 -q 82 -m 6 "dist/ios/look/seven/sidebar-$lang-$look.png" -o "site/media/shots/iphone-$lang-$tone.webp"
done; done
rest
nice -n 10 node site/src/page/art.mjs share hero
