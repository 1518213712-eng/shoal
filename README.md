# 群游 Shoal

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="site/media/shots/hero-zh-black.webp">
  <img src="site/media/shots/hero-zh-white.webp" alt="左边是 Mac 上的群游，总控正把一项任务分给几家 AI；右边是 iPhone App，列着同一段对话和每件活" width="100%">
</picture>

**只跟一个总控说话，几家 AI 分头游开，做完再游回来。人不在电脑前，用手机接着管。**

群游是一款开源的 macOS 应用。你说清楚要做成什么，总控把活拆开，派给你已经在用的 Claude、Codex、Antigravity、Grok 等几家 AI，核对之后再交给你。界面右边的水里，每条字符鲨鱼是一名成员，在做什么、做到哪一步，都看得见。

[官网](https://1518213712-eng.github.io/shoal/) · [English](README.en.md) · [设计文档](docs/design.md)

## 为什么做

订了几家 AI 之后，改一处东西常常要开好几个窗口：记着哪家还有额度，把任务和上下文搬过去，再把几份结果拼回来。人成了它们之间的传话筒。

群游把这部分接过去。你只跟总控说目标，它照你排好的分工表选人，结合难度和剩余额度派活，收到结果先核对，不过关就退回去重做。想看细节，随时点开任何一条鲨鱼。

## 能做什么

- **按活选人。** 每类任务各排首选和备选，比如一家写代码、另一家审查。首选用不了时，由备选接替。
- **过程看得见。** 几件活同时跑，进度分开显示。可以单独叫停一件，其他的照常做。
- **你来决定哪些操作可以放行。** 在 Mac、iPhone App 或手机网页上查看请求，选「允许一次」或「拒绝」。能记住授权时，还可以选「这段对话里都允许」或「本项目始终允许」。
- **额度放在一页。** 订阅还剩多少、什么时候恢复，API 还有多少余额，能查到的都列在一起。
- **额度用完，等它回来。** 停在半路的活等额度恢复后自己接着做。不想等，可以改派给别家。
- **接着以前的聊。** 从支持的命令行和桌面应用同步本机对话，在项目里继续。
- **手机上有整个群游。** 用手机浏览器或 iPhone App 看对话、派新活、批准请求，也能把手机当触控板和键盘，操作电脑屏幕。打开「游戏键」，就能长按或同时按下多个键。
- **扫码或输 6 位码配对。** 手机上显示 6 位数字，在 Mac 的「连接」页输进去就连上。
- **黑了、锁了都叫得回来。** 在手机上点亮屏幕、解锁 Mac。锁屏、熄屏以后电脑不睡：接着电源一直不睡，用电池时剩 20% 以上不睡。
- **清晰度自己挑。** 默认动起来先求顺，停下来补成电脑原来的像素，放大也看得清小字。也可以一直省流量，或者一直最清楚。
- **只聊天时不用录屏。** 手机只看对话时，Mac 不会一直开着录屏窗口。
- **画面断了，连接不断。** 看不到画面时，对话、批准和传文件照常，画面自己重新接。切走再回到手机上的群游，还停在原来那一页。
- **中转站。** 文件、照片和文字放进去，连着这台 Mac 的设备都能取，7 天后自动清掉。
- **剪贴板自动对上。** 这边复制，那边直接粘贴。两台 Mac 连着时一直对，iPhone App 打开着时对，手机浏览器用中转站里的粘贴框。
- **有事来找你。** iPhone App 会区分「1 条等你确认」和「1 条等你回答」。任务做完或中断时也能收到提醒。网页版要先设好固定地址，再加到主屏幕。
- **Mac 桌面小组件。** 默认关闭。在菜单「显示 → 桌面小组件」打开，能看几件在做、几件等你处理，也能打开群游或新建对话。
- **iPhone 主屏幕小组件。** 能看几件在做、几条等你确认或回答。用中号小组件还能新建对话或打开电脑屏幕。
- **Mac 也能连 Mac。** 在一台 Mac 上看另一台的进度，操作它的屏幕，中转站和剪贴板也能用。

一句话派下去，几家同时做。分工表自己排，动手前先问你。

<p align="center">
  <picture><source media="(prefers-color-scheme: dark)" srcset="site/media/shots/team-zh-black.webp"><img src="site/media/shots/team-zh-white.webp" alt="对话页：总控把一项任务分给几家 AI，右侧每条鲨鱼是一名成员" width="100%"></picture>
</p>

<p align="center">
  <picture><source media="(prefers-color-scheme: dark)" srcset="site/media/shots/table-zh-black.webp"><img src="site/media/shots/table-zh-white.webp" alt="分工表：每类任务的首选和备选" width="380" vspace="6"></picture>
  <picture><source media="(prefers-color-scheme: dark)" srcset="site/media/shots/ask-zh-black.webp"><img src="site/media/shots/ask-zh-white.webp" alt="批准：成员请求运行一条命令，等你决定" width="380" vspace="6"></picture>
</p>

iPhone App、主屏幕小组件和手机浏览器里的触控板。

<p align="center">
  <picture><source media="(prefers-color-scheme: dark)" srcset="site/media/shots/iphone-zh-black.webp"><img src="site/media/shots/iphone-zh-white.webp" alt="iPhone App：项目、对话、每件活的进度和额度" width="250" vspace="6"></picture>
  <img src="site/src/app-shots/widget-zh.webp" alt="iPhone 桌面上的小组件：几件在做，几件等你" width="250" vspace="6">
  <picture><source media="(prefers-color-scheme: dark)" srcset="site/media/shots/phone-zh-black.webp"><img src="site/media/shots/phone-zh-white.webp" alt="手机网页：上面是电脑画面，下面是触控板" width="250" vspace="6"></picture>
</p>

中转站：手机和电脑放进来的照片、文件、文字都在一处。

<p align="center">
  <picture><source media="(prefers-color-scheme: dark)" srcset="site/media/shots/shelf-zh-black.webp"><img src="site/media/shots/shelf-zh-white.webp" alt="电脑上的中转站页，每件写着来自 iPhone 还是这台电脑" width="100%"></picture>
</p>

配对：扫码，或者输入手机上显示的 6 位数字。

<p align="center">
  <picture><source media="(prefers-color-scheme: dark)" srcset="site/media/shots/connect-zh-black.webp"><img src="site/media/shots/connect-zh-white.webp" alt="连接页：6 位配对码的格子和二维码" width="100%"></picture>
</p>

额度：各家还剩多少，什么时候恢复。

<p align="center">
  <picture><source media="(prefers-color-scheme: dark)" srcset="site/media/shots/quota-zh-black.webp"><img src="site/media/shots/quota-zh-white.webp" alt="额度页：各家订阅的剩余额度和恢复时间" width="100%"></picture>
</p>

## 支持哪些服务

| 订阅账号 | 本机命令行 | 在群游里能做什么 |
|---|---|---|
| Claude Code、Codex、Antigravity、Grok | `claude`、`codex`、`agy`、`grok` | 当总控，也接活 |
| OpenCode、Kimi、千问、MiniMax、WorkBuddy | `opencode`、`kimi`、`qwen`、`mcode`、`codebuddy` | 接活 |
| ZCode | `zcode` | 识别账号、查额度。它的命令行没有逐步审批的接口，只有别的工具按分工表派活时才会用到 |

**模型 API** 预设了 Anthropic、OpenAI、Google Gemini、xAI、MiniMax、DeepSeek、OpenRouter、硅基流动、Kimi、智谱 GLM、千问和豆包，也可以填自定义的 OpenAI 或 Anthropic 兼容地址。

用 API 跑编程任务，仍要装一个匹配的命令行，可选的有 Claude Code、Codex、OpenCode、千问和 Antigravity，随协议和服务商变化。能不能当总控，看用的是哪个命令行。Google Stitch 是单独的出图工具，不需要命令行，也不能当总控。

用订阅账号当总控的 Codex 可以通过 ChatGPT 桌面端的 Computer Use 操作 Mac 应用。请先在 ChatGPT 桌面端设置里安装并打开 Computer Use，再到 Mac 系统设置里给「Codex Computer Use」开启屏幕录制和辅助功能权限，无需给群游授权。派出去的 Codex 和「只出方案」模式下的总控都不能使用这项功能。

## 怎么开始

先准备一个能当总控的账号：Claude Code、Codex、Antigravity、Grok 任意一家的订阅，或者 API 密钥。费用由服务商收取。

### 下载安装

[Releases](https://github.com/1518213712-eng/shoal/releases/latest) 里有 Mac 和 iPhone 两份安装包。

**Mac：`Shoal-0.3.9-arm64.dmg`**

1. 需要 Apple 芯片的 Mac，macOS 13 或更新版本。
2. 打开它，把「群游」拖进「Applications」。
3. 安装包没有经过苹果公证，第一次打开会被系统拦下。先双击一次，关掉提示，再到「系统设置 › 隐私与安全性」最下面点「仍要打开」。

介意未公证的安装包，可以自己从源码编译。

**iPhone：`Shoal-0.3.9-unsigned.ipa`**

1. 需要 iOS 26 或更新版本。只用浏览器的话，不用装。
2. 这个包没有签名，不能直接装，要先用自己的签名工具签名。
3. 签不上，就换 `Shoal-0.3.9-no-widget-unsigned.ipa`，它只少了 iPhone 主屏幕小组件，不影响 Mac 桌面小组件。

也可以用 Xcode 从 [ios](ios/README.md) 编译。App 没有上架 App Store。

### 在手机上用

1. 在 Mac 上点「连接」，按提示开启「屏幕录制」和「辅助功能」权限。
2. 选一种连接方式，在家就选「同一 Wi‑Fi」，再点「生成二维码」，用手机扫。
3. 在 Mac 上点允许。用 App 时选「允许并记住」，以后就能直接连。
4. 不方便扫码，就在 App 里点「用配对码连接」，选附近的电脑或填它的地址，再把手机上的 6 位数字输进 Mac 的「连接」页。在 Mac 上输过码，就不用再点允许。

在同一个 Wi‑Fi 里直接用配对码，这台 Mac 要先记住过一台设备，第一次请扫码。用自己的域名设了固定地址的（比如 `shark.example.com`），第一次就能用配对码，手机浏览器打开它也会显示 6 位数字。

### 从源码编译

- macOS 13 或更新版本。目前只在 Apple 芯片的 Mac 上用过，Intel 机型没有验证。
- Xcode 命令行工具，没装过就运行 `xcode-select --install`。
- Node.js 22.15 或更新版本。

```sh
git clone https://github.com/1518213712-eng/shoal.git
cd shoal
npm ci
npm run dev
```

第一次运行会编译几个原生小助手，并下载 Electron。

### 打开以后

1. 在「连接 AI」里登录订阅账号，或填入 API 密钥。缺命令行时按提示安装。
2. 选一个允许 AI 读写的项目文件夹。
3. 确认分工，发出第一项任务。没想好可以先试「找出这个项目的测试入口，列出运行命令，先别改文件」。

从源码编译的，想装成应用来用，再打一次包。画图标要用到 Python 3 和 Pillow：

```sh
python3 -m pip install pillow
npm run pack        # 生成 dist/群游.app，会替换同名的旧包
bash tools/swap.sh  # 换进「应用程序」，旧版和数据各留一份
```

## 怎么运作

```mermaid
flowchart TB
  you(["你"]) --> ui["桌面界面<br/>Electron"]
  phone(["手机浏览器、iPhone App<br/>或另一台 Mac"]) <-->|"局域网或 Cloudflare 隧道"| gate["手机网关"]
  ui <--> hub["本机后台<br/>只监听 127.0.0.1"]
  gate <--> hub
  gate <--> act["屏幕采集、键鼠助手"]
  hub <--> cli["各家命令行"]
  cli <--> ai["AI 服务"]
```

后台管项目、对话和派活。各家 AI 都通过你自己安装、自己登录的命令行工作，API 连接由命令行经本机中转发出。手机走单独的网关。

[文档索引](docs/README.md)里列出了全部说明。设计细节见[调度和审批](docs/design.md)、[账号和额度](docs/accounts.md)、[手机遥控](docs/remote.md)、[点亮和解锁](docs/power.md)、[中转站和剪贴板](docs/tray.md)。

## 隐私和安全

群游能在你的项目里读写文件、运行命令，配对后的手机能操作整台电脑。用之前请看完这一节。

**留在本机的。** 项目索引、对话、设置和配对记录存在 `~/.sharkpool`，开发版存在仓库的 `.dev/`，可以用 `SHARK_HOME` 改到别处。API 密钥以明文存在里面的 `channels.json`，文件权限是 `0600`。同一个系统用户下的程序，包括你允许运行命令的 AI，都可能读到它。群游没有自己的服务器和账号，也不收集使用数据。

**会发出去的。** 任务、对话上下文、相关文件内容和工具输出，会发给参与这件活的 AI 服务商、你配置的 API 中转站或外部工具。只接入信得过的地址。

**会读取的其他工具。** 下面这些在打开应用后自动进行，不会逐项询问：

- 检查本机装了哪些命令行、有没有登录。
- 查额度时，读取 Kimi、MiniMax、WorkBuddy 存在本机的登录令牌，或 ZCode 配置里的智谱密钥，只发给对应厂商自己的接口。
- 把支持的命令行和桌面应用的本机对话同步进来。每个账号都能在设置里改成手动。
- 读取百工镇和 Mac 实用工作台里可以导入的连接。这是作者的另外两个工具，没装就没有。点了导入才会保存。

另有两件事会改动别家的文件，都要你操作后才发生：统一同名技能时，会移走内容不同的副本并建立符号链接；在分工表里打开「终端和桌面端同样适用」，会改写各家的全局规则文件，关掉时删除写进去的那一段。

**用网页登录查额度。** 有些厂商没有开放额度接口。你点了登录之后，群游用自己的浏览器窗口打开对方的控制台，登录状态存在本机，之后自动刷新读数。Google 不允许在内嵌窗口里登录，所以打开它的登录页时，群游会使用 Safari 或 Firefox 的浏览器标识。这不符合 Google 的登录政策，介意就不要用这一项。

**两种「不再问」。** 先核对批准卡上的成员和项目文件夹。选「这段对话里都允许」，只放行这位成员在这个项目、这段对话里的操作，包括派给它的活。选「本项目始终允许」，这位成员在这个项目的所有对话里都能操作。两种授权都只管卡上的项目文件夹，访问文件夹外的文件时仍会逐次询问。两种授权都包括范围内正在等你确认和以后发来的请求。其他成员、其他项目和需要你回答的问题不受影响。在 Mac 的「设置 → 已授权免确认」里找到对应记录，点「收回」，下次就会再问。

**审批有边界。** 群游只能拦下命令行主动提出的请求，有些改动和命令可能不弹窗就执行。交给 AI 的文件夹，请先提交或备份。

**遥控等于把这台 Mac 交给对方那台设备。** 手机和另一台 Mac 都一样。它需要「屏幕录制」和「辅助功能」权限。同一 Wi-Fi 下，网页经 HTTP 加载，画面和操作另外加密，只在可信的网络里配对。在外面用时，流量经过 Cloudflare 隧道，要用到 `cloudflared`，没装时可以在「连接」页安装；建立直连会联系 Cloudflare 和小米的 STUN 服务。选了「允许并记住」的设备以后能直接连接，不用的请及时移除。同一个 Wi-Fi 里靠 Bonjour 重新找到这台 Mac，登记的名字是随机编号，不带电脑名。

**解锁要用 Mac 的登录密码。** 密码走加密通道传到 Mac，只在内存里用一次，不存盘，也不写进日志。iPhone App 可以选「用面容记住」，存在这部手机的钥匙串里，每次取都要认脸。连着错 5 次，停 10 分钟。

**关机要先在 Mac 上允许一次。** 没允许过，手机上关不了机。

**中转站和剪贴板。** 中转站的文件存在这台 Mac 的数据目录里，只有本人能读。有设备连着时才读剪贴板的内容，密码管理器标了保密的不传。不想自动对，在「中转站」页关掉。

**提醒不带对话正文。** 里面有对话的标题和一句状态，比如「1 条等你确认」或「1 条等你回答」。App 的提醒由它自己和 Mac 的连接送到。网页的提醒在 Mac 上加密后，经浏览器厂商的推送服务送到。

使用订阅账号时，请遵守各家的条款。发现安全问题，请[私下报告](https://github.com/1518213712-eng/shoal/security/advisories/new)，不要发在公开的 Issue 里。

## 已知限制

- 只支持 macOS。安装包只有 Apple 芯片版，没有经过苹果公证。每次更新后，「屏幕录制」和「辅助功能」权限可能要重新给一次。
- 完全关机的 Mac 叫不回来，要有人按开机键。合上盖子会睡。睡着以后，只能试着让同一个局域网里另一台开着群游的 Mac 叫醒它，不一定叫得醒。
- 电脑不睡有前提：「随时连得上」开着（默认就开），并且有设备连着、在等记住的设备，或者有活没做完。
- 解锁、iPhone 小组件、App 在后台收提醒，还没在足够多的真机上试过。两台 Mac 互连也一样。
- App 开着提醒会多用一点电。把它从后台划掉，或者手机关过机，就收不到了，再打开一次才行。
- iPhone 不让 App 在后台碰剪贴板，所以只在打开群游时对。剪贴板只传文字和图片。
- 重新签名以后，小组件不一定读得到 App 的数据，读不到就只显示按钮。
- 部分额度读取依赖厂商没有正式公开的接口或网页，对方改版后可能失效。
- 代码里还留着旧名 `shark-pool` 和「鲨鱼池」。

## 目录与开发

| 目录 | 内容 |
|---|---|
| [shared](shared/)、[product](product/) | 共用类型、协议、产品设置和翻译 |
| [app](app/src/)、[shell](shell/)、[native](native/) | 桌面界面、Electron 外壳、原生助手 |
| [hub](hub/src/) | 账号、命令行驱动、调度、手机网关 |
| [phone](phone/src/)、[ios](ios/)、[site](site/) | 手机网页、iPhone App 和官网 |
| [tools](tools/)、[docs](docs/) | 构建脚本和设计说明 |

```sh
npm run typecheck                    # 类型检查
SHARK_HOME=$(mktemp -d) npm test     # 测试
npm run build                        # 编译界面、后台和手机网页
node tools/i18n.mjs                  # 查中英文有没有漏翻
bash native/web/build.sh             # 开发版要登录 Google 的站点时，先编译这个助手
ios/test.sh unit                     # iPhone App 的单元测试，要装 Xcode
ios/build-ipa.sh                     # 出未签名的 iPhone 安装包
```

欢迎提 [Issue](https://github.com/1518213712-eng/shoal/issues) 和 Pull Request。报问题时请写上复现步骤、系统和命令行的版本，并删掉密钥、二维码和私人对话。提交改动请附上检查结果。

## 许可和致谢

代码以 [Apache-2.0](LICENSE) 发布，Copyright 2026 Calvin Du。

字符鲨鱼的画法来自 [ascii-sharks](https://github.com/stackedlol/ascii-sharks)（MIT）。字体、图标和其他第三方内容见[第三方声明](THIRD_PARTY_NOTICES.md)。各家 AI 的名称、商标和图标归各自权利人所有，群游和它们没有从属关系。
