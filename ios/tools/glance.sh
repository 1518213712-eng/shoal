#!/bin/zsh
# 截主屏幕上的小组件（要先用 WidgetFlow/testPlace 摆上去）：glance.sh <模拟器> <输出目录> <数据:语言:深浅[:水色]>...
#   数据：busy calm minutes old none locked。例：glance.sh $ID out busy:zh:dark old:en:light:reef
set -e
ID=$1 OUT=$2; shift 2
APP=io.github.1518213712-eng.shoal
mkdir -p $OUT
xcrun simctl status_bar $ID override --time 9:41 --batteryState charged --batteryLevel 100 --wifiBars 3 --cellularBars 4 >/dev/null
for item in $@; do
  a=(${(s.:.)item}); scene=$a[1] lang=$a[2] tone=$a[3] water=${a[4]:-abyss}
  xcrun simctl ui $ID appearance $tone
  [[ $lang == zh ]] && set_=("(zh-Hans)" zh_CN) || set_=("(en)" en_US)
  xcrun simctl launch --terminate-running-process $ID $APP -demo home -glance $scene -water $water -AppleLanguages $set_[1] -AppleLocale $set_[2] >/dev/null
  sleep ${WAIT:-2.5}
  xcrun simctl terminate $ID $APP >/dev/null
  sleep ${REST:-2}
  xcrun simctl io $ID screenshot --type=png $OUT/${NAME:-home}-$scene-$lang-$tone-$water.png >/dev/null 2>&1
  echo $scene-$lang-$tone-$water
done
