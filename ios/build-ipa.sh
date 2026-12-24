#!/bin/zsh
# 出安装包。不带参数：不签名的 dist/ios/Shoal-0.2.0-unsigned.ipa。
# 带团队号：ios/build-ipa.sh ABCDE12345，用这台 Mac 上 Xcode 里已经登录的账号签名，出 Shoal-0.2.0.ipa。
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
mkdir $W/Payload; cp -R $W/Shoal.xcarchive/Products/Applications/Shoal.app $W/Payload/
IPA=$OUT/Shoal-$V-unsigned.ipa; rm -f $IPA; (cd $W && zip -qry -X $IPA Payload)

# 解开再查一遍，不合格就不算出包
mkdir $W/check; unzip -q $IPA -d $W/check; A=$W/check/Payload/Shoal.app; BAD=0
say() { [[ $2 == ok ]] && echo "✓ $1" || { echo "✗ $1"; BAD=1 } }
plist() { /usr/libexec/PlistBuddy -c "Print :$1" $A/Info.plist 2>/dev/null }
for b in $A/Shoal $A/Frameworks/WebRTC.framework/WebRTC; do [[ $(lipo -archs $b) == arm64 ]] && r=ok || r=no; say "${b:t} 架构 $(lipo -archs $b)" $r; done
[[ $(vtool -show-build $A/Shoal | awk '/minos/{print $2}') == 26.0 && $(plist MinimumOSVersion) == 26.0 ]] && r=ok || r=no; say "最低系统 $(plist MinimumOSVersion)" $r
[[ $(plist CFBundleIdentifier) == io.github.1518213712-eng.shoal && $(plist CFBundleShortVersionString) == $V ]] && r=ok || r=no; say "$(plist CFBundleIdentifier) $(plist CFBundleShortVersionString)" $r
for k in NSCameraUsageDescription NSLocalNetworkUsageDescription NSFaceIDUsageDescription; do
  r=ok; [[ -n $(plist $k) ]] || r=no; for l in zh-Hans en; do plutil -extract $k raw $A/$l.lproj/InfoPlist.strings >/dev/null 2>&1 || r=no; done; say "$k 中英文都有" $r
done
[[ $(plist NSAppTransportSecurity | grep -c true) == 1 && $(plist NSAppTransportSecurity:NSAllowsLocalNetworking) == true ]] && r=ok || r=no; say "明文只放开本地网络" $r
python3 tools/audit.py "$A"
N=$(grep -rlaE "/Users/|$(whoami)" $A | wc -l | tr -d ' ') || true; [[ $N == 0 ]] && r=ok || { r=no; grep -rlaE "/Users/|$(whoami)" $A | sed "s#$A/##" }; say "没有本机用户名和路径" $r
ls -lh $IPA | awk '{print $NF, $5}'; exit $BAD
