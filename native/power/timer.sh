#!/bin/sh -p
# 路径和程序固定，不从调用者接收目录、命令、时区或事件所有者。
set -eu
umask 077
export PATH=/usr/bin:/bin:/usr/sbin:/sbin LC_ALL=C
unset TZ CDPATH
base=/private/etc/shoal-power
pm=/usr/bin/pmset
owner=org.shoal.power
[ "$(/usr/bin/id -u)" = 0 ] || exit 77
cd "$base"

if [ "$#" = 1 ] && [ "$1" = cancel ]; then
    kind=cancel
elif [ "$#" = 2 ]; then
    case "$1" in
        on) kind=poweron ;;
        wake) kind=wake ;;
        *) exit 64 ;;
    esac
    # pmset 只认两位年份。往返比对防止日期溢出或跳过夏令时缺口。
    case "$2" in
        20[0-6][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]) ;;
        *) exit 64 ;;
    esac
    at=$(/bin/date -j -f '%Y%m%d%H%M%S' "${2}00" +%s 2>/dev/null) || exit 64
    [ "$(/bin/date -r "$at" +%Y%m%d%H%M)" = "$2" ] || exit 64
    [ "$at" -gt "$(/bin/date +%s)" ] || exit 64
else
    exit 64
fi

# 只锁安装时创建的同一文件。内核在最后一个持有描述符的进程退出时解锁。
exec 9<timer.lock
/usr/bin/lockf -s -t 0 9
[ -f uid ] || [ "$kind" = cancel ] || exit 77

# 断电可能发生在 pmset 和写记录之间。锁内以系统队列为准，只精确取消自己的单次事件。
events=$("$pm" -g sched)
previous=$(printf '%s\n' "$events" | /usr/bin/awk '
    / by \047org\.shoal\.power\047/ {
        if ($0 !~ /^ *\[[0-9]+\] +(wake|poweron) at [0-9][0-9]\/[0-9][0-9]\/20[0-6][0-9] [0-9][0-9]:[0-9][0-9]:[0-9][0-9] by \047org\.shoal\.power\047$/) exit 65
        print $2, substr($4,1,6) substr($4,9,2), $5
    }')
if [ -n "$previous" ]; then
    while read -r type day time; do
        "$pm" schedule cancel "$type" "$day $time" "$owner"
    done <<EOF
$previous
EOF
fi
if [ "$kind" != cancel ]; then
    [ "$at" -gt "$(/bin/date +%s)" ] || exit 64
    new=$(/bin/date -r "$at" '+%m/%d/%y %H:%M:%S')
    "$pm" schedule "$kind" "$new" "$owner"
fi
