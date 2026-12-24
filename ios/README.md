# 群游 iPhone 版

原生应用，扫码连接电脑上的群游：看画面、操作电脑、看进度、点批准。用的协议和手机网页一样，电脑端不用改，网页那条路照旧能用。规则以 `docs/remote.md` 为准。

最低 iOS 26，只有 iPhone，竖屏横屏都行。

## 装到自己的手机上

要一台装了 Xcode 26 或更新版本的 Mac，一根数据线，一个 Apple 账号。

1. 双击 `ios/Shoal.xcodeproj` 打开。第一次会下载 WebRTC（约 46 MB），等右上角的进度走完。
2. Xcode → Settings → Accounts，加上自己的 Apple 账号。
3. 左边点最上面的 Shoal，中间选 TARGETS 里的 Shoal → Signing & Capabilities，勾上 Automatically manage signing，Team 选自己。
4. 免费账号常会提示包名被占用：把 Bundle Identifier 改成别的，比如最后加上自己的名字。
5. 手机连上电脑，解锁，点「信任」。手机上打开「设置 → 隐私与安全性 → 开发者模式」，会重启一次。
6. Xcode 顶上选中这部手机，按 ⌘R。
7. 免费账号第一次打开会被拦：手机上「设置 → 通用 → VPN 与设备管理」，点自己的账号，点信任。

第一次连同一个 Wi‑Fi 里的电脑时，手机会问能不能访问本地网络，要点允许。

| | 免费账号 | 付费账号（每年 99 美元） |
|---|---|---|
| 装一次能用多久 | 7 天，到期重新按一次 ⌘R | 一年 |
| 能装几台 | 自己的，最多 3 台 | 登记过的，每种设备 100 台 |
| 同时装几个自己的应用 | 3 个 | 不限 |
| 给别人用 | 不行 | TestFlight 或上架 |
| 这个应用的功能 | 都能用 | 都能用 |

重装不会丢记住的电脑，前提是包名和账号没换。

## 出安装包

```
ios/build-ipa.sh               # dist/ios/Shoal-0.2.0-unsigned.ipa，没签名
ios/build-ipa.sh ABCDE12345    # 用这个团队签名。要先在 Xcode 里登录过账号，并用它装过一次
```

没签名的包不能直接装，要用别的工具签过才行。脚本出包以后会解开检查：架构、最低系统、权限说明、有没有带出本机路径。

## 测试

```
ios/test.sh            # 全部
ios/test.sh unit       # 只跑单元测试
ios/test.sh picture    # 联调：画面和操作
ios/test.sh stay       # 联调：断线、后台、记住的电脑、批准
```

要先在仓库根目录装好依赖，并且电脑上有 Chrome、`shell/capture/dist/capture.js` 已经构建过。它自己建一台名字带 `shoal-test` 的模拟器，用完删掉；新模拟器头几分钟会拖慢电脑，脚本等它缓下来才开测，全部跑完大约十五分钟；端口随机，不碰正式的后台。

- 单元测试对着电脑端正在用的 `shared/secure.ts`、`validate.ts`、`waters.ts` 核对，不是对着抄来的答案。直接在 Xcode 里跑时没有对照端，这几条会跳过。
- 联调用 `tests/gateway.ts` 当假电脑，画面来自真的采集窗口代码，直连也是真的 WebRTC。

截图：先把调试版装进模拟器，再 `ios/tools/look.sh <模拟器> <目录> asks:zh:dark:abyss home:en:light:reef:side …`。演示模式的启动参数是 `-demo <哪一屏> -water <水色>`，数据都是写死的，哪一屏有哪些看 `Shoal/Core/Demo.swift`。

## 目录

| | |
|---|---|
| `Shoal/Core` | 加密、消息、手势、批准的规矩、文案。不碰界面，都有测试 |
| `Shoal/Link` | 连接、直连、画面 |
| `Shoal/Water` | 那片水和点阵鲨鱼（Metal，着色器在应用里编译，不用装 Metal 工具链） |
| `Shoal/Views` | 界面 |
| `tools` | 生成图标、截图。共用文案和水色从根目录运行 `node tools/mobile.mjs --swift ios/Shoal/Core/Mobile.swift`，iOS 专用词见 `strings.py` |
| `project.yml` | 工程的来源。改了以后跑 `xcodegen generate` |

## 用了别人的什么

| | 用在哪 | 许可 |
|---|---|---|
| [WebRTC](https://github.com/stasel/WebRTC) 159.0.0 | 画面直连。唯一的第三方库 | BSD 三条款 |
| ascii-sharks（drewdi） | 鲨鱼的身形，移植成 Swift | MIT |

许可原文在 `Shoal/Licenses`，应用里「设置 → 开源许可」也能看到。

## 隐私

没有统计，不上报。记住的电脑和钥匙存在钥匙串里，只留在这部手机，不进 iCloud，也不进备份。明文连接只对本地网络放开，内容本身另有一层端到端加密。

手机会用配对钥匙派生的密钥加密保存最近一台电脑的对话列表和最近一段的末 40 条内容。文件放在 iOS 可清理的缓存目录。应用上锁时清空内存中的列表和正文，解锁后再读取。

[构建 3 的协议覆盖、画面对照与验收说明](验收.md)
