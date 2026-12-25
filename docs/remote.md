# 手机遥控：分工说明

协议在 `shared/remote.ts`，加密在 `shared/secure.ts`，两份都已经写好，不要改；有问题写进汇报。

先读「连接和画面分开」和「配对码」，再读 C 节「固定地址和记住的手机」「同一网络里的重连入口」。用户的要求和几块之间的接口在 [pocket.md](pocket.md) 第十四节。

## 连接和画面分开

画面断了不断连接。连接只在这几种时候结束：门关了、隧道没了、手机那头断了、别的设备接手、有人主动断开。

**什么时候说 `no`**

- `closed`：只在电脑前的人点了「断开」或「忘掉」时发。手机收到就停下，不自己接回来。
- `moved`：另一台接手了。只发给用过 `desk.open` 的；刚用配对码配上的那台接手时一律发。在后台等提醒的那台不发。
- 出错、换网络、睡眠、隧道没了、手机自己说 `bye`：直接断开套接字，什么也不说，手机自己接回来。门正在开的那一两秒也这样，不说 `busy`。

**画面断了怎么办**

- 算断了的：采集窗口断开、报 `failed`、助手报 `screenLost`、连上 5 秒采集窗口还没来。推一次 `{t:"mac", picture:"lost"}`，隔 1、2、5、10 秒重试，之后每 15 秒。连着报好几次只算一次。只在有人看画面时试。
- 采集窗口重新报 `ready`、屏幕亮了、解锁了，立刻重试。收到新一轮的 `look` 才算好，推不带 `picture` 的 `mac`。
- 熄屏时系统会说一块屏幕也没有。这时留着原来选的那块，不告诉手机。
- 输入助手退出就重新起，一分钟最多 5 次。再不行就报没有输入权限，画面改用系统自带的那种，下次有人看画面时再试着起。
- 写给助手的管道攒过 256 KB，移动、滚动和查询先丢掉，点按和按键照写；攒过 1 MB 当它卡死，换一个。画面管道对不上长度也是换一个。

**屏幕黑没黑、锁没锁**

- 助手一启动报一次 `{k:"mac",dark,locked}`，之后变了就报。连上和从后台回来时推一次给手机，之后变了就推。
- 黑了停采集，亮了、有人看画面就接着采。黑着时点按、按键、移动都只点亮，不传给电脑；抬手不算，刚黑 1.5 秒内的移动不算。
- 自己点亮只有一种情况：真要采画面了（刚连上第一次、`eyes` 从关到开、从后台回来看画面）而屏幕黑着。手机上点了熄屏以后连这一种也不亮，要等人点「点亮」或动一下画面；断线重连也记着。
- `light()`、`lock()`、`unlock()` 等助手回话，各等 6、5、20 秒。没有助手在跑就临时起一个，做完收掉。解锁的密码只写进助手的标准输入，日志、报错、状态里都没有；助手中途没了不重发，回 `failed`。

**切到后台**

- `rest`：停采集、停输入。十分钟没回来就收掉，记住的设备随时能再进来，只连这一次的凭 token 回来。
- `rest` 带 `tell: true`：一直连着等提醒，心跳从 15 秒放慢到 60 秒。`note()` 只发给它。别的设备要连时让给它，悄悄断开。

**给后台别处用的**：`light lock unlock away pair push note peer onPeer standing`，签名见 pocket.md 第十四节 11。`standing` 在有设备连着、只连这一次的那台暂时断线、门开着等记住的设备、固定地址的隧道断了正在重建时都是 true。

## 配对码

手机没有钥匙时显示 6 位数字，在电脑「连接」页输进去就连上，不再出「允许」。算法和安全的理由在 `product/pair.ts`，电脑这头在 `hub/src/remote/pair.ts`，走的还是网关的 `/p`。

1. 手机 → `{pair:1, c}`：承诺。电脑 → `{pair:1, e, n}`：自己那一半。
2. 手机 → `{pair:1, e, n}`：亮出来，和承诺对得上才收。两边各算出一样的码和口令。
3. 电脑上输对 → 电脑回 `{pair:1, ok:true}`。手机 10 秒内在**同一条套接字**上，用算出的口令走平常的 Hello 和首帧。
4. 能记住的（固定地址，或者同一个 Wi‑Fi 里的 App 和 Mac）`ok` 里直接带 `keep`；不能的只连这一次，以后拿这份口令加 `ok.token` 回来，和扫码的一样。

- 固定地址待命时、出着二维码时、正有别的设备连着时都收。同一个 Wi‑Fi 的门只收带 `kind` 的：局域网里的网页是明文送的，显示的码可以被人换掉。Hello 到了才看得见 `kind`，不带的这时断开。
- 所有的门合起来：最多 3 台在等，5 分钟过期，一分钟最多 10 次新请求（多的回 `busy`），电脑上一分钟最多试 10 次。两台码一样时后来的收 `expired`，重来一次。状态里的 `codes` 是正显示着码的台数。
- 等着的套接字不算进每扇门 16 条的名额。门因为有人猜口令而暂停接人时，正在配对的不受影响；配对出错也不算进猜口令的次数。
- 换公钥、重放、承诺对不上、没有承诺先亮、没输就握手、过期再来、输对以后换一条连接，都进不来，也不说原因。见 `attack-pair.test.ts`。
- `remote.pair` 回 `{name}` 是真接上了；`none` 是没有这个码、试得太多，或者手机没接上；`off` 是没有开着的门。
- 设了固定地址，一台记住的设备都没有时门也开着，配对码才有地方去。

## 对话和附加功能

`hub/src/server.ts` 将 Pool 推送交给桌面和已订阅的远程连接。每次认证都新建 DeskSession 和 Carry。只接受 `product/desk.ts` 的 OPEN、DeskCalls 和 `product/extras.ts` 的 ExtraCalls。按能力开放，定时授权和自动化授权只在本机提供。每秒 20 次普通调用，文件块另计，至多 4 块在途。同一上传编号或下载引用按抵达顺序处理。文件上限 200 MiB。重连后下载需重新取得引用。

每台设备最多保留 4 份未完成的上传。临时文件用 `pasted/.upload-<UUID>.part`，断线后同一台设备 15 分钟内可以接着传；传完还没发进对话的附件也留 15 分钟，接回来照样能发，别的设备认不得。电脑前的人点断开、移除设备时立即删。后台只在内存中按配对 token 或已记住的设备号区分所有者，保存偏移、文件描述符与增量 SHA-256 状态。`desk.put.at` 返回该上传已收到的原始字节数，没有则为 0。`desk.put.drop` 放弃一份。末块核对总大小、改名，返回 `path` 和整份文件的十六进制 `sum`。超时、后台退出和下次启动都会收拾残片，已传完文件的使用权限只属于完成它的那台设备，后台重启后作废，手机中转站会自己重传一次。

`desk.jobs` 按派活时间从新到旧列出全部任务。列表和详情的模型都取该任务实际关联的会话，缺失时省略。`desk.files` 从本项目已完成的编辑和派活记录按最后改动时间去重，只列通过读取和下载路径检查的普通文件。返回项目相对路径，可直接交给 `desk.file` 和 `file.pick`。最多 500 项，遇到数量或帧大小限制时带 `more`。

`desk.open` 可随时更改语言。AsyncLocalStorage 将选项限制在连接的调用和订阅中。群游生成的选择题用同一份数据生成两种语言，答复按选项位置映射回原文。用户文字、对话正文、命令和工具输出保持原文。网页后台脚本由网关从 `phone/dist/sw.js` 提供。

电源操作见 [远程电源模块](power.md)。

审批延迟 20 秒，2 小时过期。完成和中断保留 12 小时，额度实际续跑保留 6 小时。用电池工作且电量不高于 20% 时，每次放电提醒一次，30 分钟过期。电脑操作时间与后台最近一次注入相差不到 2 秒时，保留此前的本机操作时间。

## 整体流程

1. 用户在电脑上点「打开连接」。网关起一个只听 127.0.0.1 随机端口的 HTTP + WebSocket 服务，再起 `cloudflared tunnel --url http://127.0.0.1:<端口>`，拿到 `https://xxx.trycloudflare.com`。
2. 二维码内容：`https://xxx.trycloudflare.com/#<16 字节口令的 base64url>`。口令只在 `#` 后面，不会发给任何服务器。
3. 手机打开网页 → 读出口令、立刻从地址栏抹掉 → 连 `wss://同域名/p` → 发 Hello（`sealHello(psk, "phone", e, PhoneHello)`）。
4. 网关验过 → 回 Hello（`sealHello(psk, "mac", e, { can: ["point"] })`）→ 双方建 `Channel` → 手机发首帧密文 `ping`，网关复核口令仍有效 → 网关发 `{t:"wait"}`，电脑上弹「iPhone 想遥控这台电脑」。
5. 电脑前的人点「允许」→ 网关发 `{t:"ok", …}`，通知采集窗口开始 → 采集窗口建 WebRTC（它发 offer）→ 手机回 answer → 画面出来。
6. 手机 2.5 秒内没连通直连，就发 `{t:"relay"}`：采集窗口改截 JPEG，网关加密后经隧道送，手机每收到一张回 `ack`，没收到 ack 时最多只有 2 张在路上。
7. 输入：直连时走 WebRTC 数据通道（采集窗口收到后转给网关），没直连时走 WebSocket 的 `{t:"input"}`。最后都由网关写给输入助手。

## A. 网关和输入助手（hub/src/remote/、native/input/）

`hub/src/remote/remote.ts` 导出：

```ts
export interface RemoteDeps {
  /** 手机网页构建好的目录（index.html、phone.js、phone.css）。 */
  phoneDir: string;
  /** 输入助手的可执行文件。 */
  helper: string;
  /** cloudflared 在哪；没有返回 undefined。默认找 PATH 和 /opt/homebrew/bin、/usr/local/bin。 */
  cloudflared?: () => string | undefined;
  lang: () => "zh" | "en";
  log: (line: string) => void;
  now?: () => number;
}
export class Remote {
  constructor(deps: RemoteDeps);
  state(): RemoteState;
  onChange(fn: (s: RemoteState) => void): void;
  start(via: "tunnel" | "lan" | "fixed"): Promise<void>;
  /** 电脑前的人点了允许 / 不允许；keep 是「允许并记住」。 */
  decide(ok: boolean, keep?: boolean): Promise<void>;
  /** 电脑上输的配对码。 */
  pair(code: string): Promise<{ name: string } | { no: "none" | "off" }>;
  /** 电脑前的人点了断开：告诉手机 closed，只连这一次的不再认。固定地址有记住的设备时门留着。 */
  stop(): void;
  /** 采集窗口连上来了（口令由调用方验过）。 */
  attachHost(ws: WebSocket): void;
  /** 有没有需要人点头的事，推给手机；手机上点了就回调。 */
  setAsks(list: PhoneAsk[]): void;
  onAnswer(fn: (id: string, ok: boolean) => void): void;
  /** 让系统弹出要权限的窗口。 */
  askPermission(what: "screen" | "input"): void;
}
```

必须做到：

- 没允许之前，只做握手和首帧验证，不执行操作；没有手机连着时输入助手不启动（点亮、锁屏、解锁、查权限时临时起一个）。
- 一个二维码只认第一个握手成功的手机。别的手机来了回 `no: used`。5 分钟没人扫就自动收掉。等人点允许最多 60 秒，超时按不允许。不允许之后整个连接关掉，要重新开。
- `ok` 里给一个随机 token；同一次连接期间手机断网或刷新，带着 token 重新握手（口令还是那个）可以直接接上，不用再点允许。断开超过 12 小时没回来才不认。口令和 token 另外留着：这期间出新的二维码、别的设备连进来又走、固定地址的隧道断了重建，都不影响它。电脑上点断开、手机说 `bye` 就到此为止。
- 口令猜错（Hello 解不开）：直接断开，不回任何内容；同一分钟超过 20 次就收掉这张码，一分钟不接人。
- 网关只提供手机页、脚本、样式、安装清单、图标和 `/p`，别的一律 404。带 CSP（`default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self' wss: ws:; img-src blob: data:; media-src blob:`，再按手机网页实际需要最小放宽）、`Referrer-Policy: no-referrer`、`Cache-Control: no-store`、`X-Frame-Options: DENY`。
- WebSocket 检查 Origin 与 Host 一致；握手前的消息上限 8 KB，10 秒内没完成首帧验证就断开；握手后单条明文上限 256 KiB，密文多 23 字节；输入每秒最多 400 条，超了丢掉移动类的。
- 隧道：参数数组直传，不经 shell；必须加 `--config /dev/null`（用户自己可能有命名隧道的配置，会被带进去）和 `--no-autoupdate`；环境里去掉 `TUNNEL_*`。30 秒没拿到网址报 `tunnel-failed`。绝不碰 `~/.cloudflared`。`stop()` 和进程退出时一定杀掉它。
- lan：监听本机局域网地址（不是 0.0.0.0），随机端口，网址是 `http://<地址>:<端口>/#口令`。网页是明文送的：有人在同一个网络里主动改网页，就能拿到口令。所以界面上写明只在信得过的 Wi‑Fi 里用。
- ICE 服务器：`stun:stun.cloudflare.com:3478`、`stun:stun.miwifi.com:3478`。
- 所有进来的 JSON 都要验形状（坐标是有限数、限制范围；文字一条最多 2000 字；键名在白名单里或是单个可见字符）。
- 日志不写口令、网址、打的字。

`native/input/main.swift`、`Point.swift` 和 `Screen.swift` 由 `swiftc -O` 编译成 `native/input/dist/sp-input`，编译脚本 `native/input/build.sh`。标准输入一行一个 JSON（`HelperIn`）。

- 用 CGEvent。移动是相对当前鼠标位置、夹在所选屏幕范围内；按着键移动时发 drag 事件；`click` 的 `n` 要设 `mouseEventClickState`；滚动用像素单位。
- `text`：用 `keyboardSetUnicodeString` 直接打，按 UTF-16 每 20 个单元一段，不拆开代理对。换行当 Enter。
- `key`：虚拟键码表 + 修饰键 flags；字母数字符号按美式键盘的键码。
- `media` 走系统定义的媒体键按下和抬起事件，只接收播放、上一首、下一首、音量增减和静音。带坐标的 `click/down/up` 接受不重复的 cmd、shift、alt、ctrl。只设置对应鼠标事件的 flags，拖动继承按下时的 flags，松手后清除。
- `display`：id 是 Electron 的 display id（等于 CGDirectDisplayID）。
- `status`：`AXIsProcessTrusted()`、`CGPreflightScreenCaptureAccess()`。`ask`：弹系统的授权窗口。
- 标准输入关了就松开所有按着的键和鼠标，然后退出。`release` 也松开。
- 没有辅助功能权限时不崩，照常回 `status`。

测试（vitest，放在源码旁边）：握手、允许、不允许、第二台手机、token 重连、超时、猜口令、假 cloudflared（一个打印网址的小脚本）、输入校验、重放的帧。测试不许真起隧道、不许真动鼠标（输入助手用假的可执行文件，把收到的行写进文件）。

## B. 手机网页和采集窗口（phone/src/、shell/capture/）

`phone/src/index.html`、`main.ts`、`style.css`，用 esbuild 打成 `phone/dist/{index.html,phone.js,phone.css}`（脚本 `phone/build.mjs`）。没有外部资源、没有框架。

`shell/capture/index.html`、`capture.ts`：Electron 里的隐藏窗口（也能在普通 Chrome 里测）。连 `ws://127.0.0.1:<hub>/remote/host`（地址和口令从 `window.sharkCapture = { url, sources(): Promise<Display[]>, stream(displayId): Promise<MediaStream> }` 拿，由外壳的 preload 提供；`?fake` 时用画布生成一个会动的假画面）。

### 手机上的样子

手机跟随系统深浅色和电脑选的水色。「跟随时间」按手机时间变化。连接时显示点阵鲨鱼、当前步骤和下一步提示。

- **竖屏**上面看电脑画面，下面的水面是触控板。顶部常驻电脑名、直连或中转和延迟。点电脑名打开菜单，可切换画质、选屏、断开，符合条件时还能添加到主屏幕。
- **横屏**直接操作画面。底栏移到右侧，「更多」打开同一个菜单。两块屏时点切屏直接换，三块以上打开列表。
- **触控板**单指移动，轻点单击，连点双击。双指轻点右键、滑动滚动、捏合缩放。上方画面只接受双指缩放和平移。
- **触屏**点哪儿就单击哪儿，单指滑动滚动窗口，双指缩放或平移，画面外的黑边不响应。两种模式都能按住约 350 毫秒再滑动拖拽，原地松手是右键。
- **键盘**调起系统输入法，选好词才发。快捷键条可横滑，修饰键点一下用一次，再点锁定。待确认卡片缩成一行，点它先收键盘。
- **待确认**在工具栏旁，一条一张，左右滑动切换。完整内容放不下时先点「先核对详情」，展开后可滚动或点「继续看详情」。看完才能「允许一次」。选择题点「看选项」，单选直接回答，多选勾选后确认或「都不选」。自填答案回电脑处理。
- **离开画面**发 `eyes {on:false}`，停采集窗和助手帧流、松开鼠标，保留连接、待确认及前台占用。回来看发 `eyes {on:true}`，立即重启一轮采集。刚允许后的 120 ms 等客户端表态，旧客户端没发就沿用自动开始。
- **切到后台**发 `rest`，暂停采集、输入和进度推送。回来发 `look` 恢复画面并同步待确认和进度。连接已断则重新握手。App 带 `tell` 一直连着。

### 采集窗口

- `start` → 拿画面流 → 建 `RTCPeerConnection`，加视频轨和数据通道 `input`（`ordered: true`）→ 发 offer。画面内容提示 `contentHint = "detail"`（sharp）或 `"motion"`（smooth）；sharp 长边最多 1920、8 Mbps、30 帧，smooth 长边最多 1280、4 Mbps、60 帧；优先 H264。手机那头不攒帧（`jitterBufferTarget = 0`）。
- `relay` → 用画布截 JPEG：长边最多 1600（sharp）/ 1100（smooth），质量 0.6，最多每秒 12 张；画面没变就不发（缩到 64×36 比一下）；按累计确认号释放帧，路上最多 2 张。静止时保持序号单调，恢复后不重置已确认的进度，单帧解码超时会丢弃迟到回调。已经切到中转后如果直连又通了，切回直连，停掉截图。
- `stop` 或断开 → 停掉所有轨道，屏幕录制的指示灯要灭。

### 新版指针和自动画质

扩展类型在 `product/phone.ts`，基础协议仍见 `shared/remote.ts`。电脑在加密 Hello 和 `ok.can` 里都带 `point`。网页只在 Hello 声明支持时才给首个加密 ping 加 `point:true`，电脑据此在开始录屏前选路。旧网页、iOS 和老电脑沿用原来的画面和输入。

- [Electron 45.6.1](https://releases.electronjs.org/release/v45.6.1) 的 Chromium 156.0.8078.129 在隐藏窗口的实际探测中没有公布 `cursor` 约束。不可依赖传入 `cursor:never` 去掉视频里的指针。新助手先检查现有录屏授权，再用 [ScreenCaptureKit 的 showsCursor](https://developer.apple.com/documentation/screencapturekit/scstreamconfiguration/showscursor) 设为 false。仅在已允许的活跃连接中，助手通过独立 fd 3 向本机网关写入轮次和长度（各 uint32 大端）及 JPEG，网关转给本机采集窗，由 canvas 供 WebRTC 和中转共用。换屏和断开时旧轮次立即失效。此路径增加本机编解码开销，需真机评估。
- 1.6 秒没有无光标首帧则退回 Electron 视频。采集窗只在拿到无光标源后报告 `look.local:true`。手机只在这时叠画光标。中途失去录屏就当画面断了，不收带坐标的输入，等重试出新的一轮。
- 手机按 `look.epoch` 重新开始计数。坐标是当前屏幕的比例，逻辑点与图像像素可不同。网关和助手均拒绝旧轮次、旧序号。移动 `point` 和拖动 `drag` 是绝对位置，走 `motion`（无序，重传 0 次）。其他消息走有序的 `input`。移动携带最近可靠定位的序号 `after`，先到时只留最新一条，避免拖动抢在按下前。抬手用可靠 `settle` 或 `up` 补齐最后位置。点按自带位置，先定位再按键。中转同样校验，底层 WebSocket 仍受 TCP 重传阻塞。
- 助手约每 33 ms 回报真实位置、处理序号和系统光标形状。系统自定义形状不能识别时用箭头。小于画面比例 2.5% 的位置差分 5 帧校正，较大偏差直接对齐。有更新的本地输入时仅更新形状。触屏点击默认请求 AX 吸附，`pointer.snap = false` 可关。只考虑 8 逻辑点内的可按元素，第二名须远于最近距离的 1.6 倍再加 2 点。查询在后台进行，主线程最多等 23 ms，忙或超时按原位置点。
- 滚动用 `begin/change/end/cancel`，速度为每秒所占屏幕宽高。macOS 14 起优先用所选 NSScreen 的 display link，旧系统或打印测试用定时器。再次触碰和释放会结束惯性。
- 新网页默认 `auto`。原生流连续变化时降至长边 1280，静止 110 ms 后从保留的原始帧补长边 1920 的图，触发重新编码并绕过中转静态帧去重。手动 `client.setQuality("smooth")` 和 `client.setQuality("sharp")` 强制对应档，传 `"auto"` 恢复。300 ms 是目标，网络拥塞和解码阻塞仍可能延迟显示。

`StageController` 已自动调用 `pointer.layer.attach(surface)`。新页面从 `phone/src/pointer.ts` 导入 `pointer`，将同一个 layer 再次 attach 到随视频一起变换的容器即可换挂。手动画时用 `layer.show({x,y}, "arrow" | "text" | "hand")`，隐藏用 `layer.hide()`，销毁用 `layer.detach()`。容器须有定位上下文，图层不拦截事件，不需要改 DOM 模板或 CSS。

`bash native/input/build.sh` 后运行 `SHARK_HOME=$(mktemp -d) node phone/test/feel.mjs 指针`。只使用 `--dry-run`，不会发事件、查权限或录屏。基线是 `dist/feel/before.json` 中改前的触摸回放，最新逐包记录、Chrome 计时、假采集源的回执与助手打印数据也写入同目录。延迟和丢包用模拟链路，不能据此推断真实网络、屏幕扫描和真机丢帧率。

### 验收

`phone/test/run.mjs`：用无头 Chrome（CDP，参考仓库里别的脚本的写法，Chrome 在 `/Applications/Google Chrome.app`）起一个最小的假网关（直接用 `shared/secure.ts`），一个标签页开 `shell/capture/index.html?fake`，一个标签页用 390×844 触摸模拟开手机网页，走一遍：等允许 → 出画面（直连）→ 轻点、滑动、双指、打中文、快捷键，核对假网关收到的 `InputMsg` → 断线重连 → 强制中转也能出画面。截图存到 `phone/shots/`，自己看一遍再交。

## C. 固定地址和记住的手机

为什么加：只有临时网址时，手机断线超过 10 分钟就得回电脑前重新扫码，人一出门就用不了。参考 Sharkode 的做法：网关的地址固定，配对过的设备随时能连。我们没有自己的服务器，固定地址用用户自己在 Cloudflare 上的域名开一条命名隧道。

### 三种连法（`RemoteState.via`）

- `tunnel`：临时网址（trycloudflare），每次都变。扫码 → 电脑上点允许 → 用到断开为止。记不住手机。
- `lan`：同一个 Wi‑Fi，明文网页只在信得过的网络里用。App 和 Mac 可记住。
- `fixed`：`https://<用户定的域名>/`，一直不变。网页也能记住。

### 固定地址怎么建（用户在「手机」页里点了才做）

1. 要先有 cloudflared，并且登录过（`~/.cloudflared/cert.pem` 在不在，只看在不在，不读内容）。没登录时界面给「登录 Cloudflare」，后台跑 `cloudflared tunnel login`，它自己开浏览器。
2. `cloudflared tunnel create --credentials-file <数据目录>/tunnel/<随机>.json sharkpool-<随机>`，拿到隧道号。
3. `cloudflared tunnel route dns <隧道号> <域名>`。只有本应用以前建过的地址才加 `--overwrite-dns`。
4. 记进 `<数据目录>/remote.json`（0600）：`{ fixed: { host, tunnel, cred }, always, devices: [{ id, key, name, added, seen }] }`。
5. 用的时候：`cloudflared tunnel --config /dev/null --no-autoupdate run --credentials-file <cred> --url http://127.0.0.1:<端口> <隧道号>`，日志里出现 `Registered tunnel connection` 就算通了。
6. 「不用了」：`cloudflared tunnel delete -f <隧道号>`，删掉凭据文件和记住的手机。域名上那条解析记录 cloudflared 删不了，界面上说一声。

### 记住的手机

- 电脑上点允许时多一个选择：「允许并记住」（看 `Remote.phone.keepable`）。选了，`ok` 里带 `keep: { id, key }`：id 是 8 字节、key 是 32 字节的随机数（base64url）。电脑把它存进 `remote.json`，固定地址的网页存进 `localStorage`（键名 `sp_remote_device`，值是 `{"id":…,"key":…}`）。
- 以后手机打开固定网址（地址里没有 `#口令`）：用存着的 key 当口令封 Hello，并在 Hello 那个 JSON 上多加一个明文字段 `d: <id>`。电脑按 d 找到 key，验过 Hello 和首帧密文、确认钥匙仍有效后进入 `live`，不用再问。
- 重新扫码并选择记住时，`was` 指出要替换的旧设备。手机另附 `previous`，用旧钥匙和本次临时公钥封入设备号。网关核对通过才替换，单凭设备号不能移除记录。
- `ok.home` 只表示这台适合放到主屏幕：固定地址上记住的才有。主屏幕那一份没有钥匙，用配对码自己配。
- 名字重了就加号：iPhone、iPhone 2。
- 电脑不认识这个 d：回一条明文 `{"no":"forgotten"}` 再断开。手机收到后只删掉本次尝试用的那把 key，告诉人「这台手机已经被取消记住，回电脑上重新扫码」。
- 握手完，手机马上发一帧 `{t:"ping",at}`。电脑收到第一帧密文才算它连上了（`connect`）。这样别人把以前录下的 Hello 重放一遍，什么也触发不了。扫码的手机也一样。
- 同时只带一台设备。另一台记住的设备来连时，当前页仍在前台就回 `no: busy`，已发 `rest` 就让位。同一设备换网仍可重连。接手时说不说 `moved`，见「连接和画面分开」。
- `always`（默认开）：只要建了固定地址、至少记住了一台能用固定地址的手机，应用一开就起网关和隧道，停在 `standby`，等手机来。`standby` 时不开采集窗口、不起输入助手，屏幕录制的小点不亮。手机断开后回到 `standby`，不是 `off`。
- `standby` 和 `live` 时不让电脑自己睡（外壳用 `powerSaveBlocker` 的 `prevent-app-suspension`，屏幕可以黑）。屏幕只在要看画面时才点亮。
- 口令猜错超过次数：只结束这一次扫码，回 `standby`，不关网关。
- 手机上点「断开」只是这次不看了，存着的 key 不删。要取消记住，在电脑上点「忘掉」。

### 同一网络里的重连入口

首次配对扫二维码，或者用配对码。局域网中只有加密 Hello 带 `kind: "app"` 或 `"mac"`，且配对地址属于当前可识别的默认网络时才给 `keepable`。不带 kind 的 App 和网页照常单次连接。用户在电脑上点「允许并记住」时复查网络、允许此网络并发钥匙。`ok.near` 是随机实例编号，客户端应随钥匙保存。kind 是客户端自报的类别，不能证明软件身份，仍需保护二维码并核对发起配对的设备。

- `remote.json` 存设备号、长期钥匙、设备名、时间、原生客户端类别及是否仅限局域网。只在局域网配对的钥匙不能从固定地址进入，删固定地址也不会删掉这些设备。固定地址记住的原生客户端可在允许的网络用同一把钥匙。网页和旧记录不能走重连入口。
- `near.json` 权限 0600，存随机实例编号、随机盐、允许的网络散列和上次端口。网络散列取 SHA-256（盐和规范化的默认网关 MAC），不存原始 MAC、SSID 或 IP。每 4 秒检查默认物理网卡、私有 IPv4 和邻居缓存，恢复时立即复查。网关不可识别、断网、休眠、切换网络或地址时先关旧监听并结束登记。仅在允许的网络且存在已记住的原生设备时重开。首次用系统随机端口，之后复用，被占用才另选。
- 本机 `remote.near {on}` 只改当前网络。`Remote.near.here` 表示已允许，`open` 表示正在监听并登记，无可用网络就省略 near。关开关立即断开此入口，忘掉设备立即撤销钥匙并断开该设备，最后一台原生设备移除后停止监听。忘掉从局域网这扇门连着的那台会先说一声 `closed`：这扇门不告诉人钥匙作废了，不说它会一直重连。从固定地址连着的那台只断开，不说 `closed`：它自己重连时网关答 `forgotten`，它就换成配对码。退出、关闭桌面和登记进程异常退出也会清理。固定地址另有自己的来源校验、开关和隧道，两条入口共用前台优先的接手规则。
- 重连端口不提供网页，只在当前私有地址监听。仅接受 `/p` 升级，Host 必须是该地址和端口，Origin 必须是同一 HTTP 来源。除了配对码的那几步，用明文设备号 d 查钥匙，验证加密 Hello 和首帧，再复核钥匙。未知编号、错钥匙和超大首包都直接断开，不发电脑名称或版本。首包最多 8 KiB，10 秒内须完成握手。每分钟猜错超过 20 次，该入口暂停接入一分钟。
- 后台用 `hire()` 启动 `dns-sd -R <随机编号> _shoal._tcp local. <端口> id=<随机编号> v=1`，实例名和 TXT 不放电脑名。客户端按编号重新找地址，仍须持有效钥匙。网络睡眠代理可能帮忙叫醒，尚未真机验证。

### 界面（app/src/pair.ts）

- 连法的分段：建了固定地址时是「固定地址 / 临时网址 / 同一个 Wi‑Fi」，默认选固定地址；没建时还是原来两个。
- 「等你点头」：`Remote.phone.keepable` 时三个按钮「允许并记住」「只允许这一次」「不允许」，并说明记住意味着什么；别的连法还是两个。
- `standby`：标题「等记住的手机连进来」，告诉人在手机上打开哪个网址；两个按钮「再配一台手机」（`remote.start {via:"fixed"}`）、「先关掉」（`remote.always {on:false}`）。
- 权限那一块下面加两块：
  - 「固定地址」：没建时是说明 + 输入框（占位 `shark.你的域名.com`）+「建固定地址」；没有 cloudflared 或没登录时换成对应的一句话和「登录 Cloudflare」。正在建时显示进度；没建成显示 `fixed.why` 和重试；建好了显示网址和「不用了」。
  - 「记住的手机」：每台一行（名字、上次连是什么时候、「忘掉」）；一个开关「记住的手机随时能连」，旁边一句「开着的时候电脑不会自己睡眠，屏幕可以黑」。一台都没有时写「还没有。用固定地址扫码，点允许时选记住」。一台都没记住时门也开着：新手机直接打开固定地址，要看得到配对码（`docs/pocket.md` 十四.4）。只有关掉这个开关才关门。

### 手机网页（phone/src/）

- 进来时的先后：地址里有 `#口令`（新扫的码）→ 用它；没有但 `localStorage` 里有设备 → 用设备的 key；再没有才看 `sessionStorage` 里上次的口令。
- 新的几种状态要有人话：`forgotten`（被取消记住）；记住的手机连不上（电脑没开、群游没开、电脑睡了）时写清这三种可能，自动重试照旧。
- 用设备的 key 连上的，「断开」后给一个「重新连接」。

## 手机上的「进度」（2026-12-18 加）

用户要在手机上直接看「哪几段对话在做、做到哪、派出去的活怎么样了」，不用盯着屏幕画面找。

- 「进度」显示工作中的对话数，有待确认时亮琥珀色小点。竖屏从底部打开，可在半屏和全屏间拖动，横屏从右侧打开。面板内按「等你」「正在做」「停下的」分组。点一段看最近步骤、派活和最后回复。面板打开时背景不接受操作。
- 数据：电脑 → 手机 `{t:"board"}`（连上时一次，之后有变化最多一秒一次，只在有手机连着时才算）和 `{t:"detail"}`（手机发 `{t:"watch", talk}` 说它在看哪段，最多 500 毫秒一次）。只有摘要，手机本来就看得到整块屏幕，这里不比屏幕多给什么；只经加密通道送。后台在 `hub/src/pool/board.ts`，手机页在 `phone/src/progress.ts`。
- 批准请求带着 `talk`（是哪段对话问的），点「去处理」收起面板并定位对应卡片，这一步不会批准。
- 地址带 `?demo` 打开手机页是演示：不连电脑，用写死的假数据，用来截图验收。

## 手机上审批

网关为每版待确认内容生成独立的手机端编号，换内容、撤回再发都会换号。只收当前连接在前台对现有编号的有效回答，每版至多一次。选择题只收原有选项。超过 24 KiB 的请求须回电脑查看和授权。手机在滑动、刚换卡或连续点按时不会批准，按下后内容改变也要重新核对。

## 连接方式和 cloudflared

配对页首次默认使用同一 Wi‑Fi，并记住上次选择。二维码页面会列出本机局域网地址和三步操作。地址变化或更换网络后请重新生成二维码。约 20 秒仍未连接时会显示网络隔离、VPN、防火墙和远程连接排查项。网页本身明文传送，画面和操作另外加密，只应在信任的 Wi‑Fi 中使用。缺权限时页面只讲怎么开权限，开全了才选连接方式。

局域网候选只来自可用的物理 IPv4 网卡，优先有线和 Wi‑Fi，排除 utun、bridge、awdl、llw、回环和 169.254 地址。存在多个候选时可在二维码旁选择地址并重新生成，只有一个时不显示选择器。

权限按钮会打开 macOS 对应的系统设置页。点击后后台会短时复查权限，回到群游窗口时状态会自动更新。屏幕录制授权通常还要退出并重新打开群游才会生效，辅助功能一般可以直接复查。

后台状态里的 `lan` 是当前可用的私有 IPv4 地址候选，优先列出物理网卡，忽略隧道、虚拟机和容器网卡。开始局域网配对时会重新扫描并刷新这个字段。手机消息里的 `rest`、`watch` 和 `ping` 都经过白名单形状校验，坐标、帧号、文字长度和 SDP 大小均有限制。

远程连接不要求域名。它使用 Cloudflare 提供的临时 cloudflared 组件，地址每次重新生成，断开后立即作废。画面和操作在应用端到端加密，隧道只转发密文。中国大陆网络可能较慢或无法连通，失败时可改用同一 Wi‑Fi。

没有 cloudflared 时页面不会直接报错。用户点击「下载并启用」后，应用才从 GitHub 官方 release 下载约 20 MB 的 `cloudflared-darwin-arm64.tgz` 或 `cloudflared-darwin-amd64.tgz`。每次 HTTPS 跳转都只允许 `github.com` 或 `*.githubusercontent.com`，限制大小和时间。归档先检查清单，只提取路径为 `cloudflared` 的普通文件，拒绝软链接和路径穿越。文件经过 `codesign --verify --strict`，并以 `codesign -dv --verbose=4` 核对 `Authority=Developer ID Application: Cloudflare Inc.` 和 `TeamIdentifier=68WVV388M8`。该编号于 2026-12-21 从官方 arm64 release 文件实测核实。下载中显示阶段和进度，可随时取消。下载取消或失败时删除临时文件，不留下半截安装。

安装文件放在 `<SHARK_HOME>/bin/cloudflared`，系统路径仍优先发现已有安装。安装完成后会继续生成二维码。
