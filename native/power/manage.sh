#!/bin/sh -p
# 上一版装过一个能免密码以 root 运行的定时助手，这一版不再用它。这里只负责拆，由本机管理员运行。
set -eu
umask 022
export PATH=/usr/bin:/bin:/usr/sbin:/sbin LC_ALL=C
unset TZ CDPATH
base=/private/etc/shoal-power
rules=/private/etc/sudoers.d
rule=$rules/shoal-power
[ "$(/usr/bin/id -u)" = 0 ] || exit 77
[ "$#" = 1 ] && [ "$1" = uninstall ] || exit 64
safe_dir() {
    [ ! -L "$1" ] && [ -d "$1" ] &&
        [ "$(/usr/bin/stat -f '%u:%Lp' "$1")" = 0:755 ]
}
safe_dir /private/etc || exit 77
if [ -e "$rules" ]; then safe_dir "$rules" || exit 77; fi

if [ ! -e "$base" ]; then [ ! -e "$rule" ]; exit; fi
safe_dir "$base" || exit 77
rm -f "$rule"
# 先拒绝已通过 sudo 检查、尚未加锁的写入。取消失败可再次卸载。
if [ -f "$base/timer.lock" ]; then rm -f "$base/uid"; fi
# 它约过的唤醒和开机还在系统队列里，只有它自己知道怎么取消。
if [ -e "$base/timer" ]; then "$base/timer" cancel; fi
rm -f "$base/uid" "$base/timer" "$base/timer.lock" "$base/event.new" "$base/event"
rmdir "$base"
