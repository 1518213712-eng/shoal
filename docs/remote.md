# 手机遥控：分工说明

协议在 `shared/remote.ts`，加密在 `shared/secure.ts`，两份都已经写好，不要改；有问题写进汇报。

先读最后一节「固定地址和记住的手机」：前面写的「10 分钟没回来就关」只对没记住的手机成立。

## 整体流程

1. 用户在电脑上点「打开连接」。网关起一个只听 127.0.0.1 随机端口的 HTTP + WebSocket 服务，再起 `cloudflared tunnel --url http://127.0.0.1:<端口>`，拿到 `https://xxx.trycloudflare.com`。
2. 二维码内容：`https://xxx.trycloudflare.com/#<16 字节口令的 base64url>`。口令只在 `#` 后面，不会发给任何服务器。
3. 手机打开网页 → 读出口令、立刻从地址栏抹掉 → 连 `wss://同域名/p` → 发 Hello（`sealHello(psk, "phone", e, PhoneHello)`）。
4. 网关验过 → 回 Hello（`sealHello(psk, "mac", e, {})`）→ 双方建 `Channel` → 网关发 `{t:"wait"}`，电脑上弹「iPhone 想遥控这台电脑」。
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
  start(via: "tunnel" | "lan"): Promise<void>;
  /** 电脑前的人点了允许 / 不允许。 */
  decide(ok: boolean): void;
  /** 断开手机，关掉网关和隧道，口令作废。 */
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

- 没允许之前，手机除了 Hello 之外的任何消息都不处理；没有手机连着时输入助手不启动。
- 一个二维码只认第一个握手成功的手机。别的手机来了回 `no: used`。5 分钟没人扫就自动 `stop()`。等人点允许最多 60 秒，超时按不允许。不允许之后整个连接关掉，要重新开。
- `ok` 里给一个随机 token；同一次连接期间手机断网或刷新，带着 token 重新握手（口令还是那个）可以直接接上，不用再点允许。断开超过 10 分钟没回来就 `stop()`。
- 口令猜错（Hello 解不开）：直接断开，不回任何内容；同一分钟超过 20 次就 `stop()`。
- 网关只提供三个静态文件和 `/p`，别的一律 404。带 CSP（`default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self' wss: ws:; img-src blob: data:; media-src blob:`，再按手机网页实际需要最小放宽）、`Referrer-Policy: no-referrer`、`Cache-Control: no-store`、`X-Frame-Options: DENY`。
- WebSocket 检查 Origin 与 Host 一致；握手前的消息上限 8 KB，10 秒内没发 Hello 就断开；握手后单条上限 256 KB；输入每秒最多 400 条，超了丢掉移动类的。
- 隧道：参数数组直传，不经 shell；必须加 `--config /dev/null`（用户自己可能有命名隧道的配置，会被带进去）和 `--no-autoupdate`；环境里去掉 `TUNNEL_*`。30 秒没拿到网址报 `tunnel-failed`。绝不碰 `~/.cloudflared`。`stop()` 和进程退出时一定杀掉它。
- lan：监听本机局域网地址（不是 0.0.0.0），随机端口，网址是 `http://<地址>:<端口>/#口令`。网页是明文送的：有人在同一个网络里主动改网页，就能拿到口令。所以界面上写明只在信得过的 Wi‑Fi 里用。
- ICE 服务器：`stun:stun.cloudflare.com:3478`、`stun:stun.miwifi.com:3478`。
- 所有进来的 JSON 都要验形状（坐标是有限数、限制范围；文字一条最多 2000 字；键名在白名单里或是单个可见字符）。
- 日志不写口令、网址、打的字。

`native/input/main.swift`：单文件，`swiftc -O` 编译成 `native/input/dist/sp-input`，编译脚本 `native/input/build.sh`。标准输入一行一个 JSON（`HelperIn`）。

- 用 CGEvent。移动是相对当前鼠标位置、夹在所选屏幕范围内；按着键移动时发 drag 事件；`click` 的 `n` 要设 `mouseEventClickState`；滚动用像素单位。
- `text`：用 `keyboardSetUnicodeString` 直接打，按 UTF-16 每 20 个单元一段，不拆开代理对。换行当 Enter。
- `key`：虚拟键码表 + 修饰键 flags；字母数字符号按美式键盘的键码。
- `display`：id 是 Electron 的 display id（等于 CGDirectDisplayID）。
- `status`：`AXIsProcessTrusted()`、`CGPreflightScreenCaptureAccess()`。`ask`：弹系统的授权窗口。
- 标准输入关了就松开所有按着的键和鼠标，然后退出。`release` 也松开。
- 没有辅助功能权限时不崩，照常回 `status`。

测试（vitest，放在源码旁边）：握手、允许、不允许、第二台手机、token 重连、超时、猜口令、假 cloudflared（一个打印网址的小脚本）、输入校验、重放的帧。测试不许真起隧道、不许真动鼠标（输入助手用假的可执行文件，把收到的行写进文件）。

## B. 手机网页和采集窗口（phone/src/、shell/capture/）

`phone/src/index.html`、`main.ts`、`style.css`，用 esbuild 打成 `phone/dist/{index.html,phone.js,phone.css}`（脚本 `phone/build.mjs`）。没有外部资源、没有框架。

`shell/capture/index.html`、`capture.ts`：Electron 里的隐藏窗口（也能在普通 Chrome 里测）。连 `ws://127.0.0.1:<hub>/remote/host`（地址和口令从 `window.sharkCapture = { url, sources(): Promise<Display[]>, stream(displayId): Promise<MediaStream> }` 拿，由外壳的 preload 提供；`?fake` 时用画布生成一个会动的假画面）。

### 手机上的样子

横着竖着都能用，iPhone Safari 和安卓 Chrome 都要顺手。黑色界面，克制，跟随系统安全区。和桌面端是一家的：近黑的底 `#08090b`，字 `#eef0f4`，次要字 `#9aa0ab`，强调用琥珀色 `#f5b83d` 只给「等你点头」。

- **画面**双指捏合放大、放大后双指平移。一进来就是完整的一屏。
- **竖屏是触控板，横屏是触屏**：跟着手机方向走，没有切换按钮，转过来时画面中间闪一句现在是哪种，两秒后收起。横屏没有顶栏，切屏和断开在右侧那一列，不压画面；点切屏直接换到下一块。竖屏有三块以上屏幕时才列单子。
- **触控板模式**（竖屏）：上面是电脑画面，只用来看（能双指缩放、平移），点了不响应；下面整块是触控板。单指滑动移动鼠标（慢滑精确、快滑走得远），轻点是单击，双指轻点是右键，双指滑动是滚动（放大了也是），按住不动 350 毫秒再滑是拖拽、原地松手是右键，连点两下是双击，捏合是缩放画面。滑动时在估出来的位置先画一个圈，不等画面传回来。放大时画面跟着鼠标走。顶栏不压画面，不淡掉。
- **双指手势只认一种**：两指中点先走出 10 像素算滑动；间距先变 18 像素、且明显多过中点走的距离才算捏合。定下后到手指抬起都不变，滑动途中不缩放。捏到 1.1 倍以内收回整屏。
- **触屏模式**（横屏）：画面铺满。点哪儿鼠标就去哪儿并单击，连点都算在第一下的位置；按住再松手是右键，按住再滑是拖拽；单指滑动是滚轮（滚手指按着的那个窗口）；放大后双指平移画面，到边了再滚动。画面外的黑边不响应。
- **键盘**：点键盘按钮弹出手机自己的键盘（隐藏的 textarea，要在点击事件里同步 focus，iOS 才弹）。中文输入法选好词才发；删除键、回车要能用（iOS 上空 textarea 按删除不触发事件，要留一个占位字符）。键盘上方一排小键：esc、tab、⌘、⌥、⌃、⇧、方向键、⌘C、⌘V、⌘Z、⌘空格。修饰键点一下是「按一次」，再点一下锁住。键盘弹出时画面缩到键盘上方（用 visualViewport），不被挡住。
- **顶上一条**：电脑的名字、直连还是中转、延迟毫秒；多块屏幕时能切；「断开」。几秒不动就淡掉，点一下再出来。
- **等你点头**：收到 `asks` 就从顶上滑下来一条，写清谁要干什么，两个按钮「允许一次」「不允许」。
- 等电脑点允许、被拒绝、二维码过期、断线重连、电脑缺权限，每一种都要有一句人话和下一步该干什么。断线自动重连（指数退避，最多 10 秒一次），回到前台立刻重连。
- 中英文：文案放在 `phone/src/text.ts` 一个对象里，`ok.lang` 决定用哪个，之前按手机语言。
- 防止页面被双击放大、被橡皮筋拉动、长按弹菜单、滑动返回。按钮至少 44 像素。屏幕常亮（wakeLock，拿不到就算了）。

### 采集窗口

- `start` → 拿画面流 → 建 `RTCPeerConnection`，加视频轨和数据通道 `input`（`ordered: true`）→ 发 offer。画面内容提示 `contentHint = "detail"`（sharp）或 `"motion"`（smooth）；sharp 长边最多 1920、8 Mbps、30 帧，smooth 长边最多 1280、4 Mbps、60 帧；优先 H264。手机那头不攒帧（`jitterBufferTarget = 0`）。
- `relay` → 用画布截 JPEG：长边最多 1600（sharp）/ 1100（smooth），质量 0.6，最多每秒 12 张；画面没变就不发（缩到 64×36 比一下）；按累计确认号释放帧，路上最多 2 张。静止时保持序号单调，恢复后不重置已确认的进度，单帧解码超时会丢弃迟到回调。已经切到中转后如果直连又通了，切回直连，停掉截图。
- `stop` 或断开 → 停掉所有轨道，屏幕录制的指示灯要灭。

### 验收

`phone/test/run.mjs`：用无头 Chrome（CDP，参考仓库里别的脚本的写法，Chrome 在 `/Applications/Google Chrome.app`）起一个最小的假网关（直接用 `shared/secure.ts`），一个标签页开 `shell/capture/index.html?fake`，一个标签页用 390×844 触摸模拟开手机网页，走一遍：等允许 → 出画面（直连）→ 轻点、滑动、双指、打中文、快捷键，核对假网关收到的 `InputMsg` → 断线重连 → 强制中转也能出画面。截图存到 `phone/shots/`，自己看一遍再交。

## C. 固定地址和记住的手机

为什么加：只有临时网址时，手机断线超过 10 分钟就得回电脑前重新扫码，人一出门就用不了。参考 Sharkode 的做法：网关的地址固定，配对过的设备随时能连。我们没有自己的服务器，固定地址用用户自己在 Cloudflare 上的域名开一条命名隧道。

### 三种连法（`RemoteState.via`）

- `tunnel`：临时网址（trycloudflare），每次都变。扫码 → 电脑上点允许 → 用到断开为止。记不住手机。
- `lan`：同一个 Wi‑Fi，明文网页，只在信得过的网络里用。记不住手机。
- `fixed`：`https://<用户定的域名>/`，一直不变。只有这种能「记住手机」。

### 固定地址怎么建（用户在「手机」页里点了才做）

1. 要先有 cloudflared，并且登录过（`~/.cloudflared/cert.pem` 在不在，只看在不在，不读内容）。没登录时界面给「登录 Cloudflare」，后台跑 `cloudflared tunnel login`，它自己开浏览器。
2. `cloudflared tunnel create --credentials-file <数据目录>/tunnel/<随机>.json sharkpool-<随机>`，拿到隧道号。
3. `cloudflared tunnel route dns --overwrite-dns <隧道号> <域名>`。
4. 记进 `<数据目录>/remote.json`（0600）：`{ fixed: { host, tunnel, cred }, always, devices: [{ id, key, name, added, seen }] }`。
5. 用的时候：`cloudflared tunnel --config /dev/null --no-autoupdate run --credentials-file <cred> --url http://127.0.0.1:<端口> <隧道号>`，日志里出现 `Registered tunnel connection` 就算通了。
6. 「不用了」：`cloudflared tunnel delete -f <隧道号>`，删掉凭据文件和记住的手机。域名上那条解析记录 cloudflared 删不了，界面上说一声。

### 记住的手机

- 电脑上点允许时多一个选择：「允许并记住」（只有 `via === "fixed"` 时有）。选了，`ok` 里带 `keep: { id, key }`：id 是 8 字节、key 是 32 字节的随机数（base64url）。电脑把它存进 `remote.json`，手机存进 `localStorage`（键名 `sp_remote_device`，值是 `{"id":…,"key":…}`）。
- 以后手机打开固定网址（地址里没有 `#口令`）：用存着的 key 当口令封 Hello，并在 Hello 那个 JSON 上多加一个明文字段 `d: <id>`。电脑按 d 找到 key，解得开就直接进 `live`，不再问。
- 主屏幕配对码（`home`）只给记住的手机：领到它就等于长期授权，「只允许这一次」的手机领不到。移除手机时，没领走的码一起作废。
- 电脑不认识这个 d：回一条明文 `{"no":"forgotten"}` 再断开。手机收到后删掉存着的 key，告诉人「这台手机已经被取消记住，回电脑上重新扫码」。
- 握手完，手机马上发一帧 `{t:"ping",at}`。电脑收到第一帧密文才算它连上了（`connect`）。这样别人把以前录下的 Hello 重放一遍，什么也触发不了。扫码的手机也一样。
- 同时只带一台手机。记住的手机来连、另一台正连着：是同一台（同一个 d）就顶掉旧连接；不是就回 `no: busy`。
- `always`（默认开）：只要建了固定地址、至少记住了一台手机，应用一开就起网关和隧道，停在 `standby`，等手机来。`standby` 时不开采集窗口、不起输入助手，屏幕录制的小点不亮。手机断开后回到 `standby`，不是 `off`。
- `standby` 和 `live` 时不让电脑自己睡（外壳用 `powerSaveBlocker` 的 `prevent-app-suspension`，屏幕可以黑）。手机连上时输入助手叫醒屏幕。
- 口令猜错超过次数：只结束这一次扫码，回 `standby`，不关网关。
- 手机上点「断开」只是这次不看了，存着的 key 不删。要取消记住，在电脑上点「忘掉」。

### 界面（app/src/pair.ts）

- 连法的分段：建了固定地址时是「固定地址 / 临时网址 / 同一个 Wi‑Fi」，默认选固定地址；没建时还是原来两个。
- 「等你点头」：`via === "fixed"` 时三个按钮「允许并记住」「只允许这一次」「不允许」，并说明记住意味着什么；别的连法还是两个。
- `standby`：标题「等记住的手机连进来」，告诉人在手机上打开哪个网址；两个按钮「再配一台手机」（`remote.start {via:"fixed"}`）、「先关掉」（`remote.always {on:false}`）。
- 权限那一块下面加两块：
  - 「固定地址」：没建时是说明 + 输入框（占位 `shark.你的域名.com`）+「建固定地址」；没有 cloudflared 或没登录时换成对应的一句话和「登录 Cloudflare」。正在建时显示进度；没建成显示 `fixed.why` 和重试；建好了显示网址和「不用了」。
  - 「记住的手机」：每台一行（名字、上次连是什么时候、「忘掉」）；一个开关「记住的手机随时能连」，旁边一句「开着的时候电脑不会自己睡眠，屏幕可以黑」。一台都没有时写「还没有。用固定地址扫码，点允许时选记住」。

### 手机网页（phone/src/）

- 进来时的先后：地址里有 `#口令`（新扫的码）→ 用它；没有但 `localStorage` 里有设备 → 用设备的 key；再没有才看 `sessionStorage` 里上次的口令。
- 新的几种状态要有人话：`forgotten`（被取消记住）；记住的手机连不上（电脑没开、群游没开、电脑睡了）时写清这三种可能，自动重试照旧。
- 用设备的 key 连上的，「断开」后给一个「重新连接」。

## 手机上的「进度」（2026-12-18 加）

用户要在手机上直接看「哪几段对话在做、做到哪、派出去的活怎么样了」，不用盯着屏幕画面找。

- 底栏「键盘」左边一个「进度」：有对话在做时带段数和一个呼吸的小点，有等人点头的小点变琥珀色。点开从底部滑出面板，按项目列最近的对话（正在做、待确认的在前，再是 24 小时内做完或中断的，最多 12 段）：总控图标、此刻在干什么、这一回合已用多久；正在做的下面列派出去的活和状态。点一段进详情：最近 6 步、全部派出去的活（做完的带结论）、总控最后的回复；待确认的有「去批准」。面板开着时，屏幕画面上的触摸不发给电脑。
- 数据：电脑 → 手机 `{t:"board"}`（连上时一次，之后有变化最多一秒一次，只在有手机连着时才算）和 `{t:"detail"}`（手机发 `{t:"watch", talk}` 说它在看哪段，最多 500 毫秒一次）。只有摘要，手机本来就看得到整块屏幕，这里不比屏幕多给什么；只经加密通道送。后台在 `hub/src/pool/board.ts`，手机页在 `phone/src/progress.ts`。
- 批准请求带着 `talk`（是哪段对话问的），「去批准」靠它把那一条放到顶部批准条的第一条（只改手机上的显示顺序）。
- 地址带 `?demo` 打开手机页是演示：不连电脑，用写死的假数据，用来截图验收。

## 手机上审批

只在已配对的会话中显示请求，核对请求编号、会话和当前状态。手机只能同意本次或拒绝，操作中不可重复点。内容超过 24 KiB 的请求不在手机上授权，须到 Mac 查看完整内容。切换页面、回到前台和网络中断后重新同步，过期请求不可执行。

## 连接方式和 cloudflared

配对页首次默认使用同一 Wi‑Fi，并记住上次选择。二维码页面会列出本机局域网地址和三步操作。地址变化或更换网络后请重新生成二维码。约 20 秒仍未连接时会显示网络隔离、VPN、防火墙和远程连接排查项。网页本身明文传送，画面和操作另外加密，只应在信任的 Wi‑Fi 中使用。缺权限时页面只讲怎么开权限，开全了才选连接方式。

局域网候选只来自可用的物理 IPv4 网卡，优先有线和 Wi‑Fi，排除 utun、bridge、awdl、llw、回环和 169.254 地址。存在多个候选时可在二维码旁选择地址并重新生成，只有一个时不显示选择器。

权限按钮会打开 macOS 对应的系统设置页。点击后后台会短时复查权限，回到群游窗口时状态会自动更新。屏幕录制授权通常还要退出并重新打开群游才会生效，辅助功能一般可以直接复查。

后台状态里的 `lan` 是当前可用的私有 IPv4 地址候选，优先列出物理网卡，忽略隧道、虚拟机和容器网卡。开始局域网配对时会重新扫描并刷新这个字段。手机消息里的 `rest`、`watch` 和 `ping` 都经过白名单形状校验，坐标、帧号、文字长度和 SDP 大小均有限制。

远程连接不要求域名。它使用 Cloudflare 提供的临时 cloudflared 组件，地址每次重新生成，断开后立即作废。画面和操作在应用端到端加密，隧道只转发密文。中国大陆网络可能较慢或无法连通，失败时可改用同一 Wi‑Fi。

没有 cloudflared 时页面不会直接报错。用户点击「下载并启用」后，应用才从 GitHub 官方 release 下载约 20 MB 的 `cloudflared-darwin-arm64.tgz` 或 `cloudflared-darwin-amd64.tgz`。每次 HTTPS 跳转都只允许 `github.com` 或 `*.githubusercontent.com`，限制大小和时间。归档先检查清单，只提取路径为 `cloudflared` 的普通文件，拒绝软链接和路径穿越。文件经过 `codesign --verify --strict`，并以 `codesign -dv --verbose=4` 核对 `Authority=Developer ID Application: Cloudflare Inc.` 和 `TeamIdentifier=68WVV388M8`。该编号于 2026-12-21 从官方 arm64 release 文件实测核实。下载中显示阶段和进度，可随时取消。下载取消或失败时删除临时文件，不留下半截安装。

安装文件放在 `<SHARK_HOME>/bin/cloudflared`，系统路径仍优先发现已有安装。安装完成后会继续生成二维码。
