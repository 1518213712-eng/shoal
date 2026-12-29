#!/bin/zsh
# 专用模拟器。先 build，再按需跑场景。只在临时副本里插入计数器和自动进页的代码。
set -eu
cd ${0:A:h:h}
D=${SHOAL_BUILD:?请指定独用的临时编译目录}/power
S=${SHOAL_SIM:?请指定专用模拟器}
app=io.github.1518213712-eng.shoal
mkdir -p "$D/ios/tests"
export HOME=$D SHARK_HOME=$D/home
if [[ $1 == build ]]; then
  cp -R Shoal Shoal.xcodeproj Widget Shoal.entitlements "$D/ios/"
  for name in node_modules shared hub product; do ln -sfn "$PWD/../$name" "$D/$name"; done
  cp ../package.json "$D/"
  cp tests/screen.jpg "$D/ios/tests/"
  sips -f horizontal tests/screen.jpg --out "$D/ios/tests/flip.jpg" >/dev/null
  python3 - "$D/ios" <<'PY'
from pathlib import Path
import sys
root = Path(sys.argv[1])
def patch(file, *pairs):
    path = root/file
    s = path.read_text()
    for old,new in pairs:
        assert s.count(old)==1,old
        s=s.replace(old,new)
    path.write_text(s)
patch('Shoal/Views/Model.swift', ('        applyMode()\n    }\n\n    func updateLanguage', '''        applyMode()
        let env = ProcessInfo.processInfo.environment
        if let url = env["POWER_GATE"] {
            client.pair(url)
            Task { @MainActor in
                for _ in 0..<80 {
                    try? await Task.sleep(for: .milliseconds(100))
                    if self.client.desk.opened, let pocket = self.pocket {
                        pocket.select("b")
                        if ["still","move"].contains(env["POWER_CASE"]) { pocket.page = 1 }
                        counts[4] = 1
                        break
                    }
                }
            }
        }
    }

    func updateLanguage'''))
with (root/'Shoal/Views/Model.swift').open('a') as f:
    f.write("""
@MainActor let counts: UnsafeMutablePointer<Int64> = {
    let file = URL.cachesDirectory.appending(path: "power.bin")
    try! Data(count: 4096).write(to: file)
    let fd = open(file.path, O_RDWR)
    defer { close(fd) }
    return mmap(nil,4096,PROT_READ|PROT_WRITE,MAP_SHARED,fd,0).assumingMemoryBound(to:Int64.self)
}()
""")
patch('Shoal/Look/Sea.swift',('draws += 1','draws += 1; counts[0] += 1'))
patch('Shoal/Link/SocketWire.swift',('switch result {','counts[1] += 1; switch result {'),('sending += 1','counts[2] += 1; sending += 1'))
patch('Shoal/Views/Model.swift',('client.background(tell: vigilant && alive.playing)','counts[3] = vigilant && alive.playing ? 1 : -1; client.background(tell: vigilant && alive.playing)'))
s=Path('tests/far-gateway.ts').read_text()
# 沿用联调服务器的真实握手和桌面协议，自动确认测试配对，构造固定频率的增量和中转图。
s=s.replace('...(crisp ? ["crisp"] : [])','"crisp"')
s=s.replace('waiting = { code: got.code, ok: match };','match();').replace('if (!m.on) clearInterval(shots);','if (!m.on) clearInterval(shots); else me.image();')
s=s.replace('const near =','const flip = readFileSync(path.join(import.meta.dirname,"flip.jpg")); let n=0; const near =').replace('ch.seal(1, shot)','ch.seal(1, n++%2 ? flip : shot)').replace('shots = setInterval(one, 2000);','if (process.env.SCENE==="move") shots = setInterval(one, 100);')
s=s.replace('state: "done"', 'state: process.env.SCENE==="stream" ? "work" : "done"').replace('const list = rows[id] ?? [];','''const list = rows[id] ?? [];
      if(id==="b" && process.env.SCENE==="stream" && !shots) {
        const row = list[0] as any;
        shots=setInterval(()=>{ fire?.({t:"add",thread:id,id:row.id,from:row.text.length,text:"流"}); row.text+="流"; },100);
      }''')
(root/'tests/far-gateway.ts').write_text(s)
PY
  cd "$D"
  cat > measure.c <<'C'
#include <libproc.h>
#include <mach/mach_time.h>
#include <stdio.h>
#include <stdlib.h>
#include <unistd.h>
static struct rusage_info_v6 read_usage(int pid) {
    struct rusage_info_v6 r;
    if(proc_pid_rusage(pid,RUSAGE_INFO_V6,(rusage_info_t*)&r)) { perror("rusage"); exit(1); }
    return r;
}
int main(int argc,char **argv) {
    int pid=atoi(argv[1]), seconds=atoi(argv[2]);
    mach_timebase_info_data_t tb; mach_timebase_info(&tb);
    uint64_t start=mach_absolute_time();
    struct rusage_info_v6 a=read_usage(pid);
    sleep(seconds);
    struct rusage_info_v6 b=read_usage(pid);
    double dt=mach_absolute_time()-start, cpu=b.ri_user_time-a.ri_user_time+b.ri_system_time-a.ri_system_time;
    printf("cpu_ms=%.2f cpu_pct=%.3f interrupt=%llu idle=%llu energy_nj=%llu\n",cpu*tb.numer/tb.denom/1e6,cpu*100/dt,b.ri_interrupt_wkups-a.ri_interrupt_wkups,b.ri_pkg_idle_wkups-a.ri_pkg_idle_wkups,b.ri_energy_nj-a.ri_energy_nj);
}
C
  clang measure.c -o measure
  extra=()
  sandbox-exec -p "(version 1)(allow default)" /usr/bin/true 2>/dev/null || extra=(-IDEPackageSupportDisableManifestSandbox=1 -IDEPackageSupportDisablePackageSandbox=1 "OTHER_SWIFT_FLAGS=\$(inherited) -disable-sandbox")
  xcodebuild build $extra -project ios/Shoal.xcodeproj -scheme Shoal -derivedDataPath "$D/out" -destination 'generic/platform=iOS Simulator' -jobs 4 -skipPackageUpdates CODE_SIGN_IDENTITY=- COMPILER_INDEX_STORE_ENABLE=NO >build.log 2>&1 || { grep 'error:' build.log | head; exit 1; }
  xcrun simctl install "$S" out/Build/Products/Debug-iphonesimulator/Shoal.app
  exit
fi
cd "$D"
export SCENE=$1
case $1 in home|chat|stream|still|move|back) ;; *) exit 2;; esac
cleanup() {
  xcrun simctl terminate "$S" "$app" 2>/dev/null || true
  if [[ -n ${gate:-} ]]; then kill $gate 2>/dev/null || true; fi
}
trap cleanup EXIT
if [[ $1 != home ]]; then
  [[ -p hold ]] || mkfifo hold
  exec 9<>hold
  : >url
  node --import tsx ios/tests/far-gateway.ts <&9 >url &
  gate=$!
  for i in {1..80}; do [[ -s url ]] && break; sleep .1; done
  export SIMCTL_CHILD_POWER_GATE=$(head -1 url)
  [[ $SIMCTL_CHILD_POWER_GATE == http://127.0.0.1:* ]] || exit 1
fi
export SIMCTL_CHILD_POWER_CASE=$1
pid=$(xcrun simctl launch --terminate-running-process "$S" "$app" -noresume YES -clip NO -notify YES)
pid=${pid##* }
file="$(xcrun simctl get_app_container "$S" "$app" data)/Library/Caches/power.bin"
sleep 2
if [[ $1 != home ]]; then
  for i in {1..40}; do
    [[ -f $file && $(od -An -t u8 -j32 -N8 "$file") == *1* ]] && break
    sleep .2
  done
fi
sleep 2
if [[ $1 == back ]]; then
  xcrun simctl launch "$S" com.apple.Preferences >/dev/null
  sleep 5
fi
if [[ $1 != home ]]; then
  curl -fsS --max-time 2 "$SIMCTL_CHILD_POWER_GATE/ctl" | python3 -c 'import sys,json,os
d=json.load(sys.stdin)
print("online",d["online"],"eyes",d["eyes"][-1:],"rest",d["rests"][-1:],"calls",len(d["calls"]))
assert d["online"] and not d["wrong"]
if os.environ["SCENE"]=="back": assert d["rests"][-1]
if os.environ["SCENE"] in ("move","still"): assert d["eyes"][-1]'
fi
sleep 4
seconds=${SECONDS_TO_RUN:-30}
python3 - "$file" "$pid" "$seconds" <<'PY'
import sys,os,struct,subprocess
path,pid,seconds=sys.argv[1:]
def sample():
    with open(path,'rb') as f: return struct.unpack('4q',f.read(32))
a=sample()
subprocess.run(['./measure',pid,seconds],check=True)
b=sample()
print(os.environ['SCENE'], 'water/s=%.2f in/min=%.1f out/min=%.1f audio=%d'%((b[0]-a[0])/int(seconds),(b[1]-a[1])*60/int(seconds),(b[2]-a[2])*60/int(seconds),b[3]))
if os.environ['SCENE']=='back': assert b[3]==1
if os.environ['SCENE'] in ('stream','move'): assert b[1]-a[1] >= int(seconds)*5
PY
