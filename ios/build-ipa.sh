#!/bin/zsh
# 出安装包。不带参数：两份没用证书签过的，一份带小组件（Shoal-0.3.1-unsigned.ipa），一份不带（Shoal-0.3.1-no-widget-unsigned.ipa），同一次编译出来。
# 带团队号：ios/build-ipa.sh ABCDE12345，用这台 Mac 上 Xcode 里已经登录的账号签名，出 Shoal-0.3.1.ipa。
set -e; setopt pipefail
IOS=${0:A:h}; OUT=${IOS:h}/dist/ios; TEAM=${1:-}
[[ -z $TEAM || $TEAM =~ '^[A-Z0-9]{10}$' ]] || { echo "团队号是十位大写字母和数字"; exit 2 }
cd $IOS; W=$(mktemp -d /tmp/shoal-ios-ipa.XXXXXX); trap "rm -rf $W" EXIT
V=$(sed -n 's/^ *MARKETING_VERSION: *//p' project.yml)
command -v xcodegen >/dev/null && xcodegen generate --quiet
# 在别的沙盒里跑时，Xcode 自己那层套不上。只在这种时候关掉里面那层，外面的还在
EXTRA=(); /usr/bin/sandbox-exec -p '(version 1)(allow default)' /usr/bin/true 2>/dev/null || EXTRA=(-IDEPackageSupportDisableManifestSandbox=1 -IDEPackageSupportDisablePackageSandbox=1 'OTHER_SWIFT_FLAGS=$(inherited) -disable-sandbox')
[[ -z $TEAM ]] && SIGN=(CODE_SIGNING_ALLOWED=NO) || SIGN=(CODE_SIGN_STYLE=Automatic DEVELOPMENT_TEAM=$TEAM)
xcodebuild archive -project Shoal.xcodeproj -scheme Shoal -configuration Release -destination 'generic/platform=iOS' -archivePath $W/Shoal.xcarchive -derivedDataPath ${SHOAL_BUILD:-$W/build} -jobs 4 -skipPackageUpdates COMPILER_INDEX_STORE_ENABLE=NO $SIGN $EXTRA > $W/log 2>&1 || { grep -E "error:|\*\* " $W/log | head -30; exit 1 }
mkdir -p $OUT
if [[ -n $TEAM ]]; then
  print -r -- "<?xml version=\"1.0\" encoding=\"UTF-8\"?><plist version=\"1.0\"><dict><key>method</key><string>debugging</string><key>teamID</key><string>$TEAM</string></dict></plist>" > $W/export.plist
  xcodebuild -jobs 4 -skipPackageUpdates -exportArchive -archivePath $W/Shoal.xcarchive -exportOptionsPlist $W/export.plist -exportPath $W/out > $W/log 2>&1 || { grep -E "error:" $W/log | head; exit 1 }
  mv $W/out/*.ipa $OUT/Shoal-$V.ipa; echo $OUT/Shoal-$V.ipa; exit
fi
APP=$W/Shoal.xcarchive/Products/Applications/Shoal.app
ID=$(sed -n 's/^ *SHOAL_ID: *//p' project.yml)
sed "s/\$(SHOAL_ID)/$ID/" Shoal.entitlements > $W/rights.plist
# 临时签名，不用证书。重签工具从签名里看这个应用要哪些授权，一点不签它就看不到共用的文件夹
seal() { codesign -f -s - --timestamp=none --generate-entitlement-der "$@" 2>> $W/sign.log || { cat $W/sign.log; exit 1 } }
pack() { # 应用在哪个目录 装进哪个包
  seal $1/Payload/Shoal.app/Frameworks/WebRTC.framework
  [[ -d $1/Payload/Shoal.app/PlugIns ]] && seal --entitlements $W/rights.plist $1/Payload/Shoal.app/PlugIns/ShoalWidget.appex
  seal --entitlements $W/rights.plist $1/Payload/Shoal.app
  rm -f $2; (cd $1 && zip -qry -X $2 Payload)
}
FULL=$OUT/Shoal-$V-unsigned.ipa BARE=$OUT/Shoal-$V-no-widget-unsigned.ipa
mkdir -p $W/{full,bare}/Payload; cp -R $APP $W/full/Payload/; cp -R $APP $W/bare/Payload/; rm -rf $W/bare/Payload/Shoal.app/PlugIns
pack $W/full $FULL; pack $W/bare $BARE

# 解开再查一遍，不合格就不算出包
BAD=0
say() { [[ $2 == ok ]] && echo "✓ $1" || { echo "✗ $1"; BAD=1 } }
check() { # 包 有没有小组件
  local C=$(mktemp -d $W/check.XXXX) A b r k l N X; unzip -q $1 -d $C; A=$C/Payload/Shoal.app; X=$A/PlugIns/ShoalWidget.appex
  plist() { /usr/libexec/PlistBuddy -c "Print :$2" $1/Info.plist 2>/dev/null }
  echo "== ${1:t}"
  [[ $2 == yes && $(ls $A/PlugIns 2>/dev/null) == ShoalWidget.appex || $2 == no && ! -e $A/PlugIns ]] && r=ok || r=no; say "小组件：$2" $r
  local parts=($A); [[ $2 == yes ]] && parts+=($X)
  for b in $A/Shoal $A/Frameworks/WebRTC.framework/WebRTC ${${(M)2:#yes}:+$X/ShoalWidget}; do [[ $(lipo -archs $b) == arm64 ]] && r=ok || r=no; say "${b:t} 架构 $(lipo -archs $b)" $r; done
  for b in $parts; do
    [[ $(vtool -show-build $b/$(plist $b CFBundleExecutable) | awk '/minos/{print $2}') == 26.0 && $(plist $b MinimumOSVersion) == 26.0 ]] && r=ok || r=no; say "${b:t} 最低系统 $(plist $b MinimumOSVersion)" $r
    k=$ID; [[ $b == $X ]] && k=$ID.widget
    [[ $(plist $b CFBundleIdentifier) == $k && $(plist $b CFBundleShortVersionString) == $V && $(plist $b CFBundleVersion) == $(plist $A CFBundleVersion) ]] && r=ok || r=no; say "$(plist $b CFBundleIdentifier) $(plist $b CFBundleShortVersionString)" $r
    codesign -d --entitlements - --xml $b 2>/dev/null > $C/rights.xml || true
    [[ $(plutil -extract com\\.apple\\.security\\.application-groups.0 raw $C/rights.xml 2>/dev/null) == group.$ID ]] && r=ok || r=no; say "${b:t} 签名里带着共用文件夹的授权" $r
  done
  codesign --verify --deep --strict $A 2>/dev/null && r=ok || r=no; say "临时签名完整" $r
  for k in NSCameraUsageDescription NSLocalNetworkUsageDescription NSFaceIDUsageDescription; do
    r=ok; [[ -n $(plist $A $k) ]] || r=no; for l in zh-Hans en; do plutil -extract $k raw $A/$l.lproj/InfoPlist.strings >/dev/null 2>&1 || r=no; done; say "$k 中英文都有" $r
  done
  [[ $(plist $A NSAppTransportSecurity | grep -c true) == 1 && $(plist $A NSAppTransportSecurity:NSAllowsLocalNetworking) == true ]] && r=ok || r=no; say "明文只放开本地网络" $r
  python3 tools/audit.py "$A" || BAD=1
  N=$(grep -rlaE "/Users/|$(whoami)" $A | wc -l | tr -d ' ') || true; [[ $N == 0 ]] && r=ok || { r=no; grep -rlaE "/Users/|$(whoami)" $A | sed "s#$A/##" }; say "没有本机用户名和路径" $r
  ls -lh $1 | awk '{print $NF, $5}'
}
check $FULL yes; check $BARE no
exit $BAD
