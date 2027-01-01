#!/bin/zsh
# 全部测试：单元测试（对着电脑端那份 JS 加密和校验代码核对）、模拟器联调（对着假网关）。
# 模拟器自己建一台、用完删，名字带 shoal-test。只看其中一组：ios/test.sh unit|picture|stay|talk|far|real|crisp|game
#   talk 是对话那一组：切分工和单独、发送和重发、打开和新建、待确认、归档、照片、选模型
#   far 是回来不换页那一组（配对码、断开再开、解锁、中转站、剪贴板、提醒），十分钟左右。只跑其中几条：ios/test.sh far testDropped testShelf
#   real 是对着真后台走一遍，数据是编的，主目录是临时的
#   crisp 是清晰度：测试图、三档、放大、转屏，直连和中转各一遍。SHOAL_SHOTS=目录 会把每一步拍下来
#   SHOAL_REUSE=1 只有当前版本刚编过且源码没动时才用，拆开跑时省去重复加载工程
#   SHOAL_SIMS="编号 编号"  用现成的（不删），给两台就并行跑   SHOAL_BUILD=目录  编译放哪儿（不删）
setopt pipefail
unsetopt bgnice
IOS=${0:A:h}; cd $IOS
W=$(mktemp -d /tmp/shoal-ios-test.XXXXXX); D=${SHOAL_BUILD:-$W/build}; KEEP=${SHOAL_SIMS:-}
PIDS=()
done_() {
  [[ -n $tick ]] && kill $tick 2>/dev/null
  for p in $PIDS; do kill $p 2>/dev/null; done; sleep 0.5
  [[ -z $KEEP ]] && xcrun simctl delete $S
  rm -rf $W
}
trap done_ EXIT; trap 'exit 130' INT TERM
# 在别的沙盒里跑时，Xcode 自己那层套不上。只在这种时候关掉里面那层，外面的还在
EXTRA=(); /usr/bin/sandbox-exec -p '(version 1)(allow default)' /usr/bin/true 2>/dev/null || EXTRA=(-IDEPackageSupportDisableManifestSandbox=1 -IDEPackageSupportDisablePackageSandbox=1 'OTHER_SWIFT_FLAGS=$(inherited) -disable-sandbox')
X=(-project Shoal.xcodeproj -scheme Shoal -derivedDataPath $D $EXTRA)

if [[ -n $KEEP ]]; then S=${KEEP%% *} L=${KEEP##* }; else
  R=$(xcrun simctl list runtimes | grep -oE 'com.apple.CoreSimulator.SimRuntime.iOS-[0-9]+-[0-9]+$' | tail -1)
  S=$(xcrun simctl create shoal-more-test "iPhone 17e" $R); L=$S
fi
# 服务先起着，和编译一起跑。它们读到标准输入断了就会退，所以拿一根自己攥着的管子占住
mkfifo $W/hold; exec 9<>$W/hold
# far 那台假电脑和界面测试说话用的是同一个地址
serve() { SHARK_HOME=$W SHOAL_SIM=$L ../node_modules/.bin/tsx tests/$1.ts ${3:-} <&9 > $W/$2.url 2> $W/$2.err & PIDS+=($!) }
url() { for i in {1..900}; do [[ -s $W/$1.url ]] && break; sleep 0.1; done; head -1 $W/$1.url | grep '^http' || { echo "$1 没起来" >&2; exit 1 } }
WHAT=${1:-all}
[[ $WHAT == all || $WHAT == game ]] && serve far-gateway g --game
[[ $WHAT == all || $WHAT == unit ]] && { serve oracle o; serve gateway more --more }; [[ $WHAT == all || $WHAT == picture ]] && serve gateway a; [[ $WHAT == all || $WHAT == stay ]] && serve gateway b; [[ $WHAT == all || $WHAT == far ]] && serve far-gateway f; [[ $WHAT == all || $WHAT == crisp ]] && serve far-gateway c --crisp; [[ $WHAT == all || $WHAT == talk ]] && serve far-gateway t; [[ $WHAT == all || $WHAT == real ]] && serve real-hub r
# 模拟器的包用临时签名（不用账号），不签名的写不进钥匙串
# 首次编译和启动模拟器有时要好几分钟，定期报进度，避免被误判成卡住。
( while sleep 45 >/dev/null 2>&1; do
    echo "联调进度：$WHAT 已运行 $SECONDS 秒，负载 $(sysctl -n vm.loadavg | awk '{print $2}')"
  done ) & tick=$!
if [[ ${SHOAL_REUSE:-} == 1 && -n $SHOAL_BUILD ]]; then
  runs=($D/Build/Products/Shoal_iphonesimulator*.xctestrun(N))
  (( $#runs == 1 )) || { echo "找不到唯一的测试包"; exit 1 }
  X=(-xctestrun $runs[1])
else
  echo "编译"; xcodebuild build-for-testing $X -destination 'generic/platform=iOS Simulator' -jobs 4 -skipPackageUpdates CODE_SIGN_IDENTITY=- COMPILER_INDEX_STORE_ENABLE=NO > $W/build.log 2>&1 || { grep -E "^/.*error:|\*\* " $W/build.log | sed "s#$IOS/##" | head -40; exit 1 }
fi
B=($S $L); for s in ${(u)B}; do xcrun simctl boot $s 2>/dev/null; xcrun simctl bootstatus $s > /dev/null; done
# 全新的模拟器头几分钟要建索引，会把整台电脑拖慢，点按也会超时。等缓下来再测，最多等五分钟
[[ -z $KEEP ]] && { echo "等模拟器缓下来"; for i in {1..60}; do sleep 5; sysctl -n vm.loadavg hw.ncpu | awk 'NR==1{l=$2} NR==2{exit !(l<6*$1)}' && break; done }

run() { # 名字 模拟器 测什么…
  local name=$1 sim=$2; shift 2
  # 失败时只留本组结果，不等 Xcode 收集整台机器的诊断。
  xcodebuild test-without-building -collect-test-diagnostics never -jobs 4 -skipPackageUpdates $X -destination "id=$sim" -parallel-testing-enabled NO -resultBundlePath $W/$name.xcresult ${@/#/-only-testing:} 2>&1 | awk -v output=$W/$name.log '{
    gsub(/https?:[^ "]+|\/#[A-Za-z0-9_-]+/, "[redacted]")
    print > output; fflush(output)
    if ((/^Test Case.*started/ && !/ShoalTests[.]/) || /联调进度/) { print; fflush() }
  }'; local code=$?
  { echo "== $name"; grep -E "error:|联调：|清晰度：|^Test Case.*(passed|failed|skipped)|Executed .* tests" $W/$name.log | grep -vE "^Test Case.*ShoalTests[.].*passed" | sed "s#$IOS/##" | awk '!seen[$0]++' | cut -c1-300; } 
  [[ $code != 0 && -n $SHOAL_LOGS ]] && cp $W/$name.log $SHOAL_LOGS/ && cp -R $W/$name.xcresult $SHOAL_LOGS/
  return $code
}
JOBS=()
if [[ $WHAT != game && $WHAT != stay && $WHAT != far && $WHAT != real && $WHAT != crisp && $WHAT != talk ]]; then
  [[ $WHAT != picture ]] && { A=$(url o) || exit 1; M=$(url more) || exit 1 }; [[ $WHAT != unit ]] && { G=$(url a) || exit 1 }
  ( bad=0; [[ $WHAT != picture ]] && { TEST_RUNNER_SHOAL_MORE=$M TEST_RUNNER_SHOAL_ORACLE=$A run unit $S ShoalTests || bad=1 }; [[ $WHAT != unit ]] && { TEST_RUNNER_SHOAL_GATE=$G run picture $S ShoalUITests/PictureFlow || bad=1 }; exit $bad ) & JOBS+=($!)
  [[ $S == $L ]] && { wait $JOBS[1] || ONE=1; JOBS=() }
fi
if [[ $WHAT == all || $WHAT == stay ]]; then H=$(url b) || exit 1; ( TEST_RUNNER_SHOAL_GATE=$H run stay $L ShoalUITests/StayFlow ) & JOBS+=($!); fi
BAD=${ONE:-0}; for j in $JOBS; do wait $j || BAD=1; done
if [[ $WHAT == all || $WHAT == game ]]; then
  G=$(url g) || exit 1
  T=(ShoalUITests/GameFlow)
  [[ $WHAT == game ]] && (( $# > 1 )) && T=(ShoalUITests/GameFlow/${^@[2,-1]})
  TEST_RUNNER_SHOAL_FAR=$G run game $L $T || BAD=1
fi
# iOS 27.2 的模拟器弹不出「允许粘贴」那句（系统的 pasted 缺权限），直接设成允许。那句弹框只能真机看
[[ $WHAT == all || $WHAT == far || $WHAT == real ]] && xcrun simctl privacy $L grant pasteboard io.github.1518213712-eng.shoal
# 这一组要切后台、点系统的框，不和别的抢同一台
[[ $WHAT == all || $WHAT == far ]] && { F=$(url f) || exit 1; T=(ShoalUITests/ReturnFlow); [[ $WHAT == far ]] && (( $# > 1 )) && T=(ShoalUITests/ReturnFlow/${^@[2,-1]}); TEST_RUNNER_SHOAL_FAR=$F run far $L $T || BAD=1 }
[[ $WHAT == all || $WHAT == real ]] && { R=$(url r) || exit 1; T=(ShoalUITests/RealFlow); [[ $WHAT == real ]] && (( $# > 1 )) && T=(ShoalUITests/RealFlow/${^@[2,-1]}); TEST_RUNNER_SHOAL_REAL=$R TEST_RUNNER_SHOAL_REAL_DOOR=$(sed -n 2p $W/r.url) run real $L $T || BAD=1 }
[[ $WHAT == all || $WHAT == crisp ]] && { C=$(url c) || exit 1; T=(ShoalUITests/CrispFlow); [[ $WHAT == crisp ]] && (( $# > 1 )) && T=(ShoalUITests/CrispFlow/${^@[2,-1]}); TEST_RUNNER_SHOAL_FAR=$C run crisp $L $T || BAD=1 }
[[ $WHAT == all || $WHAT == talk ]] && { Y=$(url t) || exit 1; T=(ShoalUITests/TalkFlow ShoalUITests/LookActions); [[ $WHAT == talk ]] && (( $# > 1 )) && T=(ShoalUITests/TalkFlow/${^@[2,-1]}); TEST_RUNNER_SHOAL_FAR=$Y run talk $L $T || BAD=1 }
[[ $BAD == 0 ]] && echo "全部通过" || echo "有没过的"
exit $BAD
