#!/bin/bash
# README 的图：电脑和手机网页现拍，iPhone 沿用已有截图，最后拼主图和分享图。
#   site/tools/capture.sh shots               全部
#   site/tools/capture.sh shots en black      只补电脑和手机网页那一套
set -euo pipefail
cd "$(dirname "$0")/../.."
[[ ${1:-shots} == shots ]] || exit 2
if (( $# )); then shift; fi
mkdir -p dist/take/tmp
export TMPDIR="$PWD/dist/take/tmp"
rest(){ until sysctl -n vm.loadavg | awk '{print "load",$2;exit !($2<12)}'; do sleep 15; done; }
if (( $# )); then rest; exec nice -n 10 node site/tools/capture.mjs shots "$@"; fi
for lang in zh en; do for tone in black white; do rest; nice -n 10 node site/tools/capture.mjs shots $lang $tone; done; done
# iPhone 截图由 app-take.sh shots 单独更新。
rest
nice -n 10 node site/src/page/art.mjs share hero
