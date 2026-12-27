#!/bin/bash
# 把打好的群游换进「应用程序」：bash tools/swap.sh [要换上的 .app]，默认 dist/群游.app。
# 换下来的旧版留在 dist/，把它当参数再跑一遍就能换回去。对话和设置也另存一份，放在数据目录旁边。
# 不替人退出：退出时选「退出，任务继续」，后台会留着干活，新版打开后接手，没做完的自己接上。
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
NEW="${1:-$ROOT/dist/群游.app}"; APP="${SWAP_APP:-/Applications/群游.app}"; KEEP="${SWAP_KEEP:-$ROOT/dist}"
DATA="${SHARK_HOME:-$HOME/.sharkpool}"; PORT="${SHARK_PORT:-4790}"
ver() { /usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$1/Contents/Info.plist"; }
# 外壳的命令行就是那一个文件；后台和转发进程用的是同一个文件，后面还带着脚本名。不按中文名去找：换了语言环境 ps 会把它转写掉
window() { local l; l="$(ps -axww -o command= 2>/dev/null)" || true; LC_ALL=C grep -qE "^$(dirname "$APP")/.*\.app/Contents/MacOS/SharkPool *$" <<<"$l"; }
answers() { [ "$(curl -s -o /dev/null -w '%{http_code}' --max-time 1 "http://127.0.0.1:$PORT/" || true)" = 200 ]; }
# 外壳退了、后台还在干活时，后台会留下 run/hub.json；在听端口又没有这个记号，就是外壳还在
running() { window || { answers && [ ! -f "$DATA/run/hub.json" ]; }; }
hand() { echo "系统没让终端改「应用程序」。请自己换：退出群游，把访达里选中的「群游」拖进「应用程序」，选「替换」，再打开。"; open -R "$NEW"; open /Applications; exit 1; }

[ -d "$NEW" ] || { echo "没有 $NEW，先运行 npm run pack"; exit 1; }
codesign --verify --deep --strict "$NEW"
[ -d "$APP" ] && WAS="$(ver "$APP")" || WAS=""
echo "现在是 ${WAS:-没装过}，要换成 $(ver "$NEW")。"

# 先拷到旁边，退出以后只剩改个名字，停的时间最短
trap 'rm -rf "$APP.new"' EXIT
rm -rf "$APP.new" 2>/dev/null || hand
echo "正在拷贝新版，约半分钟……"
ditto "$NEW" "$APP.new" || hand
codesign --verify --deep --strict "$APP.new"

if running; then
  echo; echo "请切到群游，按 ⌘Q 退出。"; echo "弹窗里选「退出，任务继续」，正在做的活换好后会自己接上。"; echo; echo "等你退出……"
  while running; do sleep 0.5; done
fi
# 后台要一点时间发现外壳没了，记下自己在哪个端口，新版靠它来接手
sleep 2

if [ -d "$DATA" ] && [ -n "$WAS" ]; then
  SAFE="$DATA-$WAS"; COPY="$SAFE.new"; LIST="$(mktemp)"; rm -rf "$COPY"; mkdir -m 700 "$COPY"
  short() { rm -rf "$COPY" "$LIST"; echo "对话和设置没能留全（$1），没有换版，现在用的还是 $WAS。请看看磁盘空间，再跑一遍。"; exit 1; }
  # 运行记号、浏览器缓存、日志不用留。先列全再拷：边列边拷的话，列到一半出错看不出来
  list() { find "$DATA" -mindepth 1 -maxdepth 1 ! -name run ! -name shell ! -name logs ! -name .DS_Store -print0 > "$LIST" 2>/dev/null; }
  # 后台可能还在写：列的时候、拷的时候有文件被换掉就重来，自己没了的不算。三次还不全就不换版
  list || { sleep 0.5; list; } || { sleep 0.5; list; } || short "列不全"
  save() {
    local n
    for n in 1 2 3; do
      if cp -Rcp "$1" "$COPY/" 2>/dev/null; then return 0; fi
      rm -rf "$COPY/$(basename "$1")"; [ -e "$1" ] || return 0; sleep 0.5
    done
    return 1
  }
  while IFS= read -r -d '' item; do save "$item" || short "$(basename "$item")"; done < "$LIST"
  rm -f "$LIST"
  # 同一块盘上只是记一笔，不占地方。新的就位了才丢掉上次那份
  rm -rf "$SAFE.old"; [ ! -e "$SAFE" ] || mv "$SAFE" "$SAFE.old"
  mv "$COPY" "$SAFE" || { [ ! -e "$SAFE.old" ] || mv "$SAFE.old" "$SAFE"; short "放不到位"; }
  rm -rf "$SAFE.old"
  echo "对话和设置留了一份：$SAFE"
fi
if [ -n "$WAS" ]; then
  OLD="$KEEP/群游-$WAS-$(date +%m%d-%H%M%S).app"; mkdir -p "$KEEP"; mv "$APP" "$OLD" || hand
  mv "$APP.new" "$APP" || { mv "$OLD" "$APP"; hand; }
  echo "旧版留在：$OLD"
else mv "$APP.new" "$APP" || hand; fi
trap - EXIT

if [ "${SWAP_OPEN:-1}" = 0 ]; then echo "换好了，没有打开"; exit 0; fi
open "$APP"
ok=0
for _ in $(seq 1 120); do
  # 旧后台交班前也在听同一个端口：它的记号没了、端口连着答三次，才是新后台起来了
  if answers && [ ! -f "$DATA/run/hub.json" ]; then ok=$((ok + 1)); else ok=0; fi
  if [ "$ok" -ge 3 ]; then
    echo; echo "换好了，现在是 $(ver "$APP")。"; [ -z "$WAS" ] || echo "想换回去：bash tools/swap.sh '$OLD'"; exit 0
  fi; sleep 0.5
done
echo; echo "已经换成 $(ver "$APP")，但一分钟内没等到它起来。请手动打开一次群游。"
exit 1
