# 群游 Shoal

**只跟一个总控说话，几家 AI 分头游开，做完再游回来。人不在电脑前，用手机接着管。**

群游是一款开源的 macOS 应用。你说清楚要做成什么，总控把活拆开，派给你已经在用的 Claude、Codex、Antigravity、Grok 等几家 AI，核对之后再交给你。界面右边的水里，每条字符鲨鱼是一名成员，在做什么、做到哪一步，都看得见。

[官网](https://1518213712-eng.github.io/shoal/) · [English](README.en.md) · [设计文档](docs/design.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="site/media/shots/team-zh-black.webp">
  <img src="site/media/shots/team-zh-white.webp" alt="总控把一项任务分给几家 AI，右侧每条鲨鱼是一名成员" width="100%">
</picture>

## 为什么做

订了几家 AI 之后，改一处东西常常要开好几个窗口：记着哪家还有额度，把任务和上下文搬过去，再把几份结果拼回来。人成了它们之间的传话筒。

群游把这部分接过去。你只跟总控说目标，它照你排好的分工表选人，结合难度和剩余额度派活，收到结果先核对，不过关就退回去重做。想看细节，随时点开任何一条鲨鱼。

## 能做什么

- **按活选人。** 每类任务各排首选和备选，比如一家写代码、另一家审查。首选用不了时，由备选接替。
- **过程看得见。** 几件活同时跑，进度分开显示。可以单独叫停一件，其他的照常做。
- **动手前先问。** 成员请求运行的命令、修改的文件、调用的工具会先给你看，由你决定允许一次、本项目始终允许，还是拒绝。
- **额度放在一页。** 订阅还剩多少、什么时候恢复，API 还有多少余额，能查到的都列在一起。
- **额度用完，等它回来。** 停在半路的活等额度恢复后自己接着做。不想等，可以改派给别家。
- **接着以前的聊。** 从支持的命令行和桌面应用同步本机对话，在项目里继续。
- **手机上有整个群游。** 扫码配对后，用手机浏览器或 iPhone App 看对话、派新活、批准请求。手机能当触控板和键盘，窗口能排成竖屏来看，文件和剪贴板能互传。
- **人在外面也能开关机。** 在手机上锁屏、熄屏、睡眠、重启、关机，或者叫醒睡着的 Mac。可以约好时间开机，也可以让它在额度恢复时自己醒来接着做。
- **Mac 也能连 Mac。** 在一台 Mac 上看另一台的进度，操作它的屏幕，能做的事和手机一样。
- **有事来找你。** 等你点头、做完了、断了，推一条提醒到手机。

<p align="center">
  <picture><source media="(prefers-color-scheme: dark)" srcset="site/media/shots/table-zh-black.webp"><img src="site/media/shots/table-zh-white.webp" alt="分工表：每类任务的首选和备选" width="49%"></picture>
  <picture><source media="(prefers-color-scheme: dark)" srcset="site/media/shots/ask-zh-black.webp"><img src="site/media/shots/ask-zh-white.webp" alt="审批：成员请求运行一条命令，等你决定" width="49%"></picture>
</p>
<p align="center">
  <picture><source media="(prefers-color-scheme: dark)" srcset="site/media/shots/quota-zh-black.webp"><img src="site/media/shots/quota-zh-white.webp" alt="额度页：各家订阅的剩余额度和恢复时间" width="75%"></picture>
  <picture><source media="(prefers-color-scheme: dark)" srcset="site/media/shots/phone-zh-black.webp"><img src="site/media/shots/phone-zh-white.webp" alt="手机网页：查看电脑画面，批准请求" width="21.6%"></picture>
</p>

## 支持哪些服务

| 订阅账号 | 本机命令行 | 在群游里能做什么 |
|---|---|---|
| Claude Code、Codex、Antigravity、Grok | `claude`、`codex`、`agy`、`grok` | 当总控，也接活 |
| OpenCode、Kimi、千问、MiniMax、WorkBuddy | `opencode`、`kimi`、`qwen`、`mcode`、`codebuddy` | 接活 |
| ZCode | `zcode` | 识别账号、查额度。它的命令行没有逐步审批的接口，只有别的工具按分工表派活时才会用到 |

**模型 API** 预设了 Anthropic、OpenAI、Google Gemini、xAI、MiniMax、DeepSeek、OpenRouter、硅基流动、Kimi、智谱 GLM、千问和豆包，也可以填自定义的 OpenAI 或 Anthropic 兼容地址。

用 API 跑编程任务，仍要装一个匹配的命令行，可选的有 Claude Code、Codex、OpenCode、千问和 Antigravity，随协议和服务商变化。能不能当总控，看用的是哪个命令行。Google Stitch 是单独的出图工具，不需要命令行，也不能当总控。

## 怎么开始

先准备一个能当总控的账号：Claude Code、Codex、Antigravity、Grok 任意一家的订阅，或者 API 密钥。费用由服务商收取。

### 下载安装

1. 到 [Releases](https://github.com/1518213712-eng/shoal/releases/latest) 下载 `.dmg`。需要 Apple 芯片的 Mac，macOS 13 或更新版本。
2. 打开它，把「群游」拖进「Applications」。
3. 安装包没有经过苹果公证，第一次打开会被系统拦下。先双击一次，关掉提示，再到「系统设置 › 隐私与安全性」最下面点「仍要打开」。

介意未公证的安装包，可以自己从源码编译。

> 0.2.0 的安装包还在真机上试，Releases 里目前是 0.1.0，没有 iPhone App、额度恢复后自己接着做、开关机和 Mac 连 Mac。想先用这些，请从源码编译。

### 在手机上用

1. 在 Mac 上点「连接」，选一种连接方式，在家就选「同一 Wi‑Fi」，再点「生成二维码」，用手机扫。
2. 浏览器扫开就能用，不用装。每次配对都要在 Mac 上点一次允许。
3. 想装成 App，Releases 里有未签名的 `.ipa`，需要 iOS 26 或更新版本，还要用自己的签名工具签名。也可以用 Xcode 从 [ios](ios/README.md) 编译。App 没有上架 App Store。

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

设计细节见[调度和审批](docs/design.md)、[账号和额度](docs/accounts.md)、[手机遥控](docs/remote.md)、[开关机和叫醒](docs/power.md)。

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

**审批有边界。** 群游只能拦下命令行主动提出的请求，有些改动和命令可能不弹窗就执行。交给 AI 的文件夹，请先提交或备份。

**遥控等于把这台 Mac 交给对方那台设备。** 手机和另一台 Mac 都一样。它需要「屏幕录制」和「辅助功能」权限。同一 Wi-Fi 下，网页经 HTTP 加载，画面和操作另外加密，只在可信的网络里配对。在外面用时，流量经过 Cloudflare 隧道，要先装 `cloudflared`；建立直连会联系 Cloudflare 和小米的 STUN 服务。选了「允许并记住」的设备以后能直接连接，不用的请及时移除。同一个 Wi-Fi 里靠 Bonjour 重新找到这台 Mac，登记的名字是随机编号，不带电脑名。

**开关机要先在 Mac 上允许。** 重启、关机要在这台 Mac 上点过一次允许才能用。定时开机要装一个小助手，输一次管理员密码，不用时在「连接」页卸载。

**提醒默认不带对话内容。** 网页推送在电脑上加密后再发。用 Bark 收提醒时，默认只写「有一件事等你点头」这类话。

使用订阅账号时，请遵守各家的条款。发现安全问题，请[私下报告](https://github.com/1518213712-eng/shoal/security/advisories/new)，不要发在公开的 Issue 里。

## 已知限制

- 只支持 macOS。安装包只有 Apple 芯片版，没有经过苹果公证。每次更新后，「屏幕录制」和「辅助功能」权限可能要重新给一次。
- 完全关机的 Mac 不能用网络叫醒，睡着的要由同一个局域网里另一台开着的群游来叫。插着网线更可靠，只有 Wi-Fi 时不一定叫得醒。开了磁盘加密的 Mac，重启后要在它面前输一次密码。
- iPhone App 只在模拟器里测过，叫醒、定时和两台 Mac 互连还没在足够多的真机上试过。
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
