# 应用字体

界面字体 `Shark Sans` 通过 CSS `local()` 使用本机安装的阿里巴巴普惠体 3.0（Regular、Medium、SemiBold）。没有安装时使用系统的 PingFang SC。仓库和应用安装包均不分发普惠体。

| 内置文件 | 字体 | 许可证 |
|---|---|---|
| `shoalserif-400.woff2`、`shoalserif-600.woff2` | Shoal Serif，思源宋体 SC（Regular、SemiBold）的裁字版。按 OFL 的保留字体名条款改名，保留原有版权和商标信息 | [SIL OFL 1.1](ShoalSerif-OFL.txt) |
| `jetbrainsmono.woff2` | JetBrains Mono（可变字重） | [SIL OFL 1.1](JetBrainsMono-OFL.txt) |

应用构建时将两份许可原文复制到 `app/dist/`。官网另行[生成子集](../../site/README.md#字体)。来源见[第三方声明](../../THIRD_PARTY_NOTICES.md)。
