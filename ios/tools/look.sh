#!/bin/zsh
# 截图：look.sh <模拟器> <输出目录> <屏:语言:深浅:水色[:side]>...   例：look.sh $ID out asks:zh:dark:abyss home:en:light:reef
set -e
ID=$1 OUT=$2; shift 2
APP=io.github.1518213712-eng.shoal
mkdir -p $OUT
xcrun simctl status_bar $ID override --time 9:41 --batteryState charged --batteryLevel 100 --wifiBars 3 --cellularBars 4 >/dev/null
for item in $@; do
  a=(${(s.:.)item}); shot=$a[1] lang=$a[2] tone=$a[3] water=$a[4] side=$a[5]
  xcrun simctl ui $ID appearance $tone
  [[ $lang == zh ]] && set_=("(zh-Hans)" zh_CN) || set_=("(en)" en_US)
  xcrun simctl launch --terminate-running-process $ID $APP -demo $shot -water $water ${side:+-side} -AppleLanguages $set_[1] -AppleLocale $set_[2] >/dev/null
  sleep ${WAIT:-3.2}
  name=$shot-$lang-$tone-$water${side:+-side}
  xcrun simctl io $ID screenshot --type=png $OUT/$name.png >/dev/null 2>&1
done
xcrun simctl terminate $ID $APP >/dev/null 2>&1 || true
