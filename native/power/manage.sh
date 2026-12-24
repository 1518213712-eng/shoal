#!/bin/sh -p
# 只由本机管理员运行。定时助手不能调用此脚本取得安装权限。
set -eu
umask 022
export PATH=/usr/bin:/bin:/usr/sbin:/sbin LC_ALL=C
unset TZ CDPATH
base=/private/etc/shoal-power
rules=/private/etc/sudoers.d
rule=$rules/shoal-power
source='/Applications/群游.app/Contents/Resources/power/timer.sh'
[ "$(/usr/bin/id -u)" = 0 ] || exit 77
[ "$#" = 1 ] || exit 64
safe_dir() {
    [ ! -L "$1" ] && [ -d "$1" ] &&
        [ "$(/usr/bin/stat -f '%u:%Lp' "$1")" = 0:755 ]
}
safe_dir /private/etc || exit 77
if [ -e "$rules" ]; then safe_dir "$rules" || exit 77; fi

case "$1" in
    install)
        user=$(/usr/bin/stat -f '%u' /dev/console)
        case "$user" in ''|*[!0-9]*) exit 64 ;; esac
        [ "$user" -ge 501 ] || exit 77
        [ ! -e "$rule" ] && [ ! -L "$rule" ] || exit 73
        [ -d "$rules" ] || mkdir "$rules"
        mkdir "$base"
        trap 'rm -f "$base/uid" "$base/timer" "$base/timer.lock" "$base/rule"; rmdir "$base"' EXIT
        /usr/bin/install -m 755 "$source" "$base/timer"
        : > "$base/timer.lock"
        chmod 600 "$base/timer.lock"
        printf '%s\n' "$user" > "$base/uid"
        printf '#%s ALL=(root) NOPASSWD: NOSETENV: %s/timer\n' "$user" "$base" > "$base/rule"
        chmod 440 "$base/rule"
        /usr/sbin/visudo -cf "$base/rule"
        mv "$base/rule" "$rule"
        trap - EXIT
        ;;
    uninstall)
        if [ ! -e "$base" ]; then [ ! -e "$rule" ]; exit; fi
        safe_dir "$base" || exit 77
        rm -f "$rule"
        # 先拒绝已通过 sudo 检查、尚未加锁的写入。取消失败可再次卸载。
        if [ -f "$base/timer.lock" ]; then rm -f "$base/uid"; fi
        "$base/timer" cancel
        rm -f "$base/uid" "$base/timer" "$base/timer.lock" "$base/event.new" "$base/event"
        rmdir "$base"
        ;;
    *) exit 64 ;;
esac
