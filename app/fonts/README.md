# 应用字体

界面字体 `Shark Sans` 通过 CSS `local()` 使用本机安装的阿里巴巴普惠体 3.0（Regular、Medium、SemiBold）。没有安装时使用系统的 PingFang SC。仓库和应用安装包均不分发普惠体。

| 内置文件 | 字体 | 许可证 |
|---|---|---|
| `slices/shoalserif-{400,600}-*.woff2` | Shoal Serif，思源宋体 SC（Regular、SemiBold）的裁字版。按 OFL 的保留字体名条款改名，保留原有版权和商标信息 | [SIL OFL 1.1](ShoalSerif-OFL.txt) |
| `jetbrainsmono.woff2` | JetBrains Mono（可变字重） | [SIL OFL 1.1](JetBrainsMono-OFL.txt) |

应用构建时将两份许可原文复制到 `app/dist/`。官网另行[生成子集](../../site/README.md#换东西)。来源见[第三方声明](../../THIRD_PARTY_NOTICES.md)。

## 重新生成桌面字体

在仓库根目录运行 `python3 tools/fonts.py`，需要 fontTools 4.62 和 Brotli 支持。提交生成的 `slices/` 和 `app/src/fonts.css`。再运行 `node tools/build.mjs` 构建应用。

两个字重的完整来源保存在 `source/`。本目录中同名的符号链接兼容官网裁字和影片脚本。应用只引用分片与 JetBrains Mono。原有版权、商标、[OFL 1.1](ShoalSerif-OFL.txt) 和[第三方声明](../../THIRD_PARTY_NOTICES.md) 同样适用于每片。

每个字重的拉丁字母、数字和标点放在同一片，符号和假名另放一片。常用汉字按照桌面源码、共享词典和演示数据中的出现次数排序，字频表固定在脚本中。其余汉字按 Unicode 顺序分片。脚本保留排版特性，重读每个输出文件，检查大小、字符集和分片之间的重复。浏览器根据 `unicode-range` 取用。画布预加载须给 `document.fonts.load` 传入实际绘制的文字。

生成时在默认启用的 `ccmp` 中按上下文调用 `pwid`，让西文弯引号和词内撇号使用窄字形，中文引号保留全角。脚本同时输出两份完整字体到 `dist/fonts/ShoalSerif-{400,600}.otf`，供 iPhone 使用。
