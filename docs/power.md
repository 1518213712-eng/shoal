# 远程电源模块

后台从 `hub/src/power/service.ts` 接入外壳、远程和本机调用。Mac 完全关机后无法用局域网唤醒。开启 FileVault 时，重启或开机后要有人在本机先输密码，群游才能恢复连接。客户端在确认重启和关机前必须提示这一点。加密状态未知时也要提示风险。

## 接线位置

1. 构建和签名流程。用 `swiftc -O native/power/main.swift -o <输出目录>/sp-power` 编译、签名。可执行文件位于 `Contents/Resources/app/native/power/dist/sp-power`，`manage.sh`、`timer.sh` 在 `Contents/Resources/power/`。本机管理员入口固定为 `/Applications/群游.app`，改安装位置时要同步检查 `plan.ts` 和 `manage.sh`。从受信任的资源目录给 hub 传入助手绝对路径，禁止从远程请求取路径。
2. hub 启动时建一份 `new Awake(home)`、一份 `powerState({ helper, awake: () => awake.on, timer: timerInstalled })` 和一份 `createWake(state.networks)`，再建一份 `new Night({ home, helper, before, read, report })`。多台手机共用缓存和限额。把下方映射交给 `hub/src/remote/desk.ts` 已有的 `DeskOptions.power`。只在相应能力可用时发布 `power`、`wake`。保留加密、配对、权限校验和重启关机二次确认。
3. `shell/src/main.ts` 启动时读取电源，监听 `powerMonitor` 的 `on-ac`、`on-battery`、`lock-screen`、`unlock-screen`、`suspend`、`resume`，把电源、锁屏与缓存失效事件传给 hub。对第一份读数和每次变化调用 `awake.power(ac)`，断电或未知立即释放，锁屏变化调用 `state.lockChanged(locked)`。恢复、定时更改、安装卸载或电源变化调用 `state.invalidate()` 并重读。退出、外壳断开和后台关闭都调用 `awake.close()` 和 `night.close()`，包括选择让任务留在后台的分支。
4. 仅在电脑设置页提供管理员安装、卸载。手机、网页、另一台 Mac 都不应有这一入口。用 `before` 在执行动作之前向所有已连接端发送即将断线的原因，等待写出后再返回。通知失败会中止动作。若有超时或拒绝，要向仍连接的设备撤销待关机提示。接收重启和关机请求的超时要覆盖系统确认及后续一分钟观察期。

| 远程调用 | 处理 |
| --- | --- |
| `power.state` | 取 `state.state()`，把返回副本的 `plan` 换成 `night.user`，没有就删掉。原始 `state.snapshot().plan` 是实际系统预约，仅供诊断。需要展示未知字段时取 `state.snapshot()`，由接线层处理缺失字段 |
| `power.do` | 等待 `perform(a.do, { helper, before, pressLock })`，返回空对象 |
| `power.awake` | 调用 `awake.set(a.on)` 后通知 `night.sync()`，返回空对象 |
| `power.plan` | 等待 `night.plan(a)`，刷新缓存，返回空对象。不要直接调底层 `plan()` |
| `power.night` | 在 `hub/src/remote/desk.ts` 的能力和参数校验中接入 `NightCalls`，仅接受可选布尔值 `on`，返回 `night.night(a)`。首次支持时发布 `night` |
| `wake` | 返回 `wake(a.macs)`，客户端只显示实际发出数量，收到对方回应后再表示在线 |

本机 `power.allow` 通过同一份 `execute` 和 `hire` 调用 `osascript`，只查询 System Events 版本。系统答应后在数据目录写 `power-allowed`。它记录曾经获准，不能检测用户后来撤销的权限。重启、关机若被系统拒绝，后台会撤回断线提示。手机和另一台 Mac 都不能调用 `power.allow` 或 `power.timer`。

## 动作、权限与限制

| 操作 | 途径 | 权限、故障与边界 |
| --- | --- | --- |
| 锁屏 | 先查 `sp-power locked`。未确认锁定时给输入助手发 `{k:"lock"}`，收到 `locked` 且 `ok` 为真后再由 `sp-power verify-lock` 核实 | 助手断开、超时或无法确认会报错，不能由此判断已解锁 |
| 熄屏 | `pmset displaysleepnow` | 通常无需管理员权限。系统允许输入唤亮，不保证锁屏。要锁屏待命应先确认锁屏。正在观看时现有外壳会阻止显示器休眠，要协调停止观看 |
| 睡眠 | `pmset sleepnow` | 通常无需管理员权限。手动睡眠会断开连接，受系统策略和硬件影响。先确认有可用的唤醒途径 |
| 重启、关机 | 给 System Events 发送 `restart`、`shut down` Apple 事件 | 可能需要自动化授权。应用可要求保存或取消。系统拒绝时立即报错，事件返回后 60 秒仍能运行就提示可能受阻。不能知道具体拦截者，群游先退出时也无法回报后续取消。绝不强退应用 |
| 一直叫得到 | `caffeinate -i -w <hub PID>`，偏好保存在传入的 home 下的 `power-awake` 空文件 | 无需管理员权限。仅接电时阻止空闲睡眠，不保持亮屏。断电、关闭、退出时释放。合盖、手动睡眠和系统保护仍可睡眠。已有工作、手机和观看断言各自独立，排障时分别检查 |
| 叫醒 | 从每个可用物理接口的首个 IPv4 地址绑定 UDP，向按掩码计算的定向广播地址的 9 端口发送三次 | 需要局域网访问、同一广播域和目标允许网络唤醒。部分 Wi-Fi、访客网络和路由器会隔离广播。优先使用网线。IPv6、/31、/32 和无效掩码不发送 |

锁屏读取用公开的会话字典函数，其中 `CGSSessionScreenIsLocked` 键没有公开保证。缺键保留未知，由外壳锁屏与解锁事件补充。显示器通过在线屏幕的 `CGDisplayIsAsleep` 判断，只有全部休眠才报黑屏。助手经 `hire()` 和 `native/own` 断开父应用权限，不能假设它有应用的权限。应由本机用户先确认授权，避免从远端首次触发系统授权对话框。

每份状态缓存 4 秒，共用查询中的 Promise。电源用 `pmset -g batt`，必要时用机型和 `pmset -g custom` 辅助判断。启动时间取 `kern.boottime` 的秒数转毫秒。FileVault 只接受明确的 On 或 Off。若 `laptop/ac/up/vault` 缺失，`snapshot()` 省略未知字段，严格的 `state()` 会列出缺项并报错，避免把未知误报为关闭。

网卡先按 SystemConfiguration、IOKit 的物理设备信息筛选，再取 `ifconfig -a` 中 UP、active 的 en 接口当前地址。系统私有 Wi-Fi 地址轮换后要更新设备记录。地址被隐藏时跳过，不用出厂地址代替。没有可用硬件信息的扩展坞也可能被过滤。只要有可用 IPv4，地址被隐藏的接口仍可代发。单次最多 16 个目标地址，归一化去重，每个地址滚动 60 秒内最多 3 次请求。多地址的同一台电脑应传全组，互不重叠的两组地址无法判断是否同一台机器。限制随 hub 重启重置。

## 定时与卸载

只在本机明确点击后调用 `manageTimer("install")`。系统请求一次管理员授权，固定指令运行包里的 `manage.sh`。它核对目录归属和权限，从控制台取得本机用户 UID，创建 root 拥有的 `/private/etc/shoal-power/`、助手 `timer`（0755）及用户标记。仅给该 UID 一条允许以 root 无密码执行此助手的 NOSETENV 规则，经 `visudo -cf` 检查后放入 `/private/etc/sudoers.d/shoal-power`（0440）。已有路径冲突时停止。要求系统加载该规则目录。管理员应仅授权可信的签名安装包。

远程调用只可用 `sudo -n` 运行已安装助手。所有者固定为 `org.shoal.power`。参数仅允许 `wake YYYYMMDDHHmm`、`on YYYYMMDDHHmm` 或单独的 `cancel`。输入是 Mac 本地时区的未来整分钟，协议用 Unix 毫秒，取消时传 null。因 pmset 年份只有两位，限制到 2069 年。hub 拒绝常见夏令时回拨的重复分钟，脚本通过日期往返拒绝无效日期。跨时区后重新核实目标时间。

安装时创建 root 持有的 `timer.lock`（0600）。脚本打开同一文件的描述符 9，用 `/usr/bin/lockf -s -t 0 9` 非阻塞独占。按本机 `man lockf` 的描述符示例，冲突返回 75。内核在最后一份描述符关闭时释放锁，杀掉父进程时仍在执行的子命令可以先结束。重启不留锁，文件存在是正常的。不要手删或替换锁文件。

锁内用 `pmset -g sched` 读取真实队列，只精确取消属于 `org.shoal.power` 的单次 wake 或 poweron，再设置新的一条。即使在写系统预约和写本地记录之间断电也能重新核对。格式依据 [Apple pmset 的输出代码](https://github.com/apple-oss-distributions/PowerManagement/blob/main/pmset/pmset.m#L1610-L1669)，识别到本模块标识但格式不符时停止。取消失败中止替换，新建失败则原预约可能已解除。hub 通过 `sp-power plans` 从 IOKit 独立回读，写后不一致报错并保留意图供重试。不执行全局取消，不改重复设置。硬件和系统策略可能阻止按时开机。参见 [Apple 的定时说明](https://support.apple.com/guide/mac-help/mchl40376151/mac)。

卸载前在电脑上取消用户预约并关闭夜间开关，再调用 `manageTimer("uninstall")`。管理员确认后先撤销规则及用户标记，阻止在途写入，再经同一把锁取消预约、删除助手和锁文件。若遇忙或取消失败，等在途操作结束后重试卸载。旧版助手没有锁文件，需在本机卸载后重新安装。要清掉防睡偏好，先关闭「一直叫得到」。

## 夜里叫醒接着做

- 在 `hub/src/server.ts` 的 Pool 恢复完成、第一份电源和连接状态齐备后调用 `await night.sync(true)`。把 Pool 状态推送、用户输入、设备连接、接拔电、一直叫得到变化送给 `night.sync()`。改钟、切换时区、安装卸载用 `night.sync(true)` 强制核对，并让 `state.invalidate()` 失效。异步调用都要处理拒绝。定时器也会在目标分钟和最多每 30 秒重新采样。关停时释放夜间断言，保留预约。
- `read()` 是同步的 `NightInput`。从有效的 `Talk.quotaWait`、未结束的 `Job.hold` 生成 `waits`，每项展开 `QuotaWait` 并补稳定的 `id`，例如 `talk/<talkId>/<source>` 或 `job/<talkId>/<jobId>/<source>`。停止、删除、改派马上移除原项。不要传正文。把全局正在执行、启动或交接的工作归入 `busy`，排除纯等待。对话的 `state === "work"` 也可能只是等待额度。查额度、恢复与否、接着跑仍由 `hub/src/pool/parts/quotaWait.ts` 和 `quota.ts` 决定。
- `ac` 来自最近电源事件，未知按未接电处理。`timer` 取 `timerInstalled()`，`awake` 取 `awake.on`，`connected` 取仍在线的控制设备，`used` 包括从本次醒来起的本机输入、解锁或远端操作。不能确认无人使用时传 true。不要单靠采样当下的空闲秒数。睡前通知返回后会再读一次。
- 外壳收到真正的恢复事件时先更新同步快照，立刻调用 `night.resume(reason)`，不要等网络或全量状态采集。仅有定时唤醒证据时传 `"scheduled"`，明确是其他原因用 `"other"`，仅有 Electron 的 resume 通知用 `"unknown"`。只在与已核对的夜间预约匹配、到点未满两分钟时立即持有断言。来源未知时也先保护工作，但不主动睡回。普通过点或时钟前跳不会独自触发防睡或睡眠。合盖时能否收到及时的回调、能否归因都待实机核实。
- `power-night.json` 在传入的 home 下原子替换，保存开关、用户预约、下一批等待、在途检查和逐项连续次数。首次启用兼容已有用户预约。接电且有权限才按 `until + 1 分钟` 向上取整，未知时间或只有 `retry` 时不约。缺项优先报 `need: "timer"`，再报 `"power"`。用户预约与夜间预约共用一个系统位置，同分保留用户原动作，不主动睡回。只有实际占用该时刻才返回夜间 `at`。用户更早时夜间意图仍保留。
- 同一批的旧等待尚未查完时继续保护。消失、停下或给出新检查结果后逐项结算。仍未恢复就按新官方时间重约，连续三次只停该项夜间预约。`report(error)` 把原因交给本机通知，协议没有说明字段。移除原等待或关闭开关会清除对应次数。其余任务和 Pool 续跑不受影响。
- 所有工作停下且本批检查结束，按单调时钟再等两分钟。有新工作就重新计时。拔电、权限撤销或关闭开关释放断言。有人用过、仍有连接、开启「一直叫得到」、用户预约到点、重启导致使用记录不完整或下一预约写失败时不主动睡眠。初次等待靠系统正常入睡。

### 合盖唤醒的依据

夜间单独用 `caffeinate -s -w <hub PID>`，不要求亮屏。**只在接电时有效**，本机 `man caffeinate` 对 `-s` 有此限制。`-i` 只防空闲睡眠，[Apple IOPMLib.h](https://github.com/apple-oss-distributions/IOKitUser/blob/main/pwr_mgt.subproj/IOPMLib.h#L253-L270) 和本机 SDK 都明确它在 Dark Wake 无效。[Apple 的 caffeinate 源码](https://github.com/apple-oss-distributions/PowerManagement/blob/main/caffeinate/caffeinate.c#L48-L53) 将 `-s` 映射到 `PreventSystemSleep`，[powerd 的 systemBlockedInS0Dark](https://github.com/apple-oss-distributions/PowerManagement/blob/main/pmconfigd/PMAssertions.c#L4757-L4767) 检查的正是这类断言及其关联类型。

本机 macOS 27.3 SDK 的 `IOPMLib.h` 还把直接创建该断言的旧常量标为弃用。这里使用系统命令。源码能说明选择依据，不能保证特定机型合盖后一定给应用执行时间、联网或允许持续运行。界面应说明需实测。

## 排障与真机验收顺序

1. 人在电脑旁，保存所有工作。对照 `pmset -g batt`、`fdesetup status`、`sysctl kern.boottime`、`ifconfig -a` 和状态页。不要把完整地址写进日志。
2. 接电开关防睡，检查 `pmset -g assertions`。断电再接回，确认对应断言释放、重建、退出后消失。先单独试熄屏并本机唤亮，再试锁屏并本机解锁。
3. 在本机安装定时权限。对照 `pmset -g sched` 记录原有条目，预约、取消并确认其他条目原样保留。若无权限，检查固定路径、控制台 UID、助手和规则的所有者与模式。遇忙等本次操作完成再试。不要直接修改系统的电源配置。
4. 先试短时定时唤醒，人在旁边可手动恢复，再在获得授权的测试局域网用另一台 Mac 验证睡眠后网络叫醒。分开验证有线和 Wi-Fi。发包后未恢复先查网络唤醒设置、接电、私有地址和广播隔离。
5. 用两段可控的测试等待，夹入一次用户预约，核对先后顺序、单独取消、重开群游、断电再接回以及到点仍无额度。保持屏幕打开先走一轮，确认没有人在用时才会在收工两分钟后睡回，输入、设备在线和「一直叫得到」分别能阻止自动睡眠。
6. 接电合盖单独试。用本机时间戳记录系统预约、DarkWake、外壳回调、断言建立、开始续跑、结束及再次睡眠。事后对照 `pmset -g log` 和运行时采集的 `pmset -g assertions`。核实屏幕没亮、网络可用、任务能持续超过短唤醒窗口。若没有回调或来源无法确认，记录机型和系统版本，不能承诺自动睡回。不要连接控制设备观察无人场景。
7. 最后才试重启及关机定时开机。预留本地解锁人员，先用可丢弃的未保存文档验证取消后提示，再保存并正式测试。完成后卸载并比对定时列表。全程不得把断线等同于完成。

## 独立模块的早期验证记录

仅改 `hub/src/power/{actions,awake,plan,night,power.test,night.test,timer.test}.ts`、`native/power/{main.swift,manage.sh,timer.sh}` 和本文件。未改范围外的输入助手。独立模块尚未接线。只检查该模块和必要的导入依赖。

```sh
export SHARK_HOME="$(mktemp -d)"
export TMPDIR="$SHARK_HOME"
swiftc -module-cache-path "$SHARK_HOME/cache" native/power/main.swift -o "$SHARK_HOME/sp-power"
node_modules/.bin/tsc --target es2022 --module esnext --moduleResolution bundler --lib es2023,dom,dom.iterable --strict --noUnusedLocals --noFallthroughCasesInSwitch --skipLibCheck --noEmit --types node hub/src/power/*.ts
node_modules/.bin/vitest run hub/src/power --no-file-parallelism --pool=threads --minWorkers=1 --maxWorkers=1 --no-cache
```

Swift 和模块严格类型检查退出 0。电源模块 3 个文件共 41 项通过。假根用普通用户、假 pmset、临时规则和 `visudo -cf`。持锁中第二个进程返回 75，强杀后重试可用，同时竞争只执行一条预约。夜间测试独立模拟系统时间和单调时间。

没有实测真实定时、授权、辅助功能、锁屏、熄屏、合盖、断电、睡眠、重启、关机、局域网发包或实际额度恢复。未跑全仓测试。

## 英文词典（已写入 product/en-remote.ts）

| 中文键 | 建议英文 |
| --- | --- |
| 未能确认锁屏，请在电脑上检查锁屏状态 | Couldn’t confirm the screen locked. Check the lock screen on the Mac. |
| 未能让屏幕熄灭 | Couldn’t turn off the display. |
| 未能让电脑睡眠 | Couldn’t put the Mac to sleep. |
| 系统没有完成请求，请检查自动化权限或等待保存的窗口 | macOS couldn’t complete the request. Check Automation access and any open save dialogs. |
| 电脑还在线，可能有应用在等你保存或取消了操作 | The Mac is still online. An app may be waiting for you to save or may have canceled the request. |
| 刚才已多次尝试叫醒，请稍后再试 | Too many wake requests. Try again shortly. |
| 未能更改定时权限，请在电脑上检查管理员授权 | Couldn’t change scheduling access. Check administrator authorization on the Mac. |
| 未能更改定时，请检查电脑上的定时权限和已有安排 | Couldn’t update the schedule. Check scheduling access and existing events on the Mac. |
| 未能保持电脑唤醒 | Couldn’t keep the Mac awake. |
| 连续三次额度仍未恢复，已停止为这项工作叫醒电脑 | Quota is still unavailable after three attempts. The Mac will no longer wake for this task. |
