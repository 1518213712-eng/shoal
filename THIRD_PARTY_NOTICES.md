# 群游 Shoal 第三方声明 / Third-party notices

本仓库中的第三方代码、字体和图标各自适用下列条款。项目的 [Apache-2.0 许可证](LICENSE) 不授予第三方商标使用权。

Third-party code, fonts and artwork retain their own terms. The project license grants no rights to third-party trademarks.

## 鲨鱼动画 / Shark animation

[ascii-sharks](https://github.com/stackedlol/ascii-sharks/tree/fff1af0a4d1ba6315d02982bd904b83ca016a14e) © 2026 drewdi · [MIT](app/src/ascii-sharks/LICENSE).
[本地改动 / Local changes](app/src/ascii-sharks/README.md) cover cell size, opacity, status lighting and drawing hooks in `renderer.ts`.

## 字体 / Fonts

[应用](app/fonts/README.md)和[官网](site/README.md#字体)随附下列 WOFF2 字体子集及对应的 SIL Open Font License 1.1 文本。The app and website ship WOFF2 subsets with the corresponding SIL OFL 1.1 texts.

| 字体 / Font | 来源 / Source | 使用范围 / Included in | 许可原文 / License |
|---|---|---|---|
| Shoal Serif | [Adobe 思源宋体 SC / Source Han Serif SC](https://github.com/adobe-fonts/source-han-serif) | 应用和官网 / App and website | [OFL 1.1](app/fonts/ShoalSerif-OFL.txt) |
| JetBrains Mono | [JetBrains](https://github.com/JetBrains/JetBrainsMono) | 应用和官网 / App and website | [OFL 1.1](app/fonts/JetBrainsMono-OFL.txt) |
| Noto Sans SC | [Google Fonts](https://github.com/google/fonts/tree/main/ofl/notosanssc) | 官网 / Website | [OFL 1.1](site/fonts/NotoSansSC-OFL.txt) |

思源宋体 SC 裁字后改名为 Shoal Serif，原字体的保留名称为 “Source”。应用仅在本机安装了[阿里巴巴普惠体 3.0](https://www.alibabafonts.com/#/font) 时使用它，否则使用 PingFang SC。两者均不随项目分发。

The Source Han Serif SC subsets are renamed Shoal Serif to respect the reserved font name “Source”. The app uses locally installed Alibaba PuHuiTi 3.0 with PingFang SC as fallback. Neither is bundled.

## 服务图标 / Provider icons

各家名称和[标识](app/icons/)归各自权利人所有，仅用于指明应用接入的服务，不在本项目的 Apache-2.0 授权范围内。权利人可通过 [Issues](https://github.com/1518213712-eng/shoal/issues) 要求移除。

Provider names and logos belong to their respective owners and identify the services supported by Shoal. The project's Apache-2.0 license does not cover them. Rights holders may request removal via [Issues](https://github.com/1518213712-eng/shoal/issues).

[MiniMax SVG](app/icons/minimax.svg) 来自 / from [Lobe Icons](https://github.com/lobehub/lobe-icons) · [MIT](https://github.com/lobehub/lobe-icons/blob/master/LICENSE).

```text
MIT License

Copyright (c) 2023 LobeHub

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## 人像 / Portraits

[app/person](app/person/) 里的两张人像由项目作者用 AI 生成，应用图标和截图里的头像也来自它们。

The two portraits in [app/person](app/person/) were generated with AI by the project's author. The app icon and the avatars in the screenshots come from them.

## 实现参考 / Implementation references

- [CodexBar](https://github.com/steipete/CodexBar) · MIT。用量解析仅参考其[文档](https://github.com/steipete/CodexBar/tree/main/docs)及[服务实现](https://github.com/steipete/CodexBar/tree/main/Sources/CodexBarCore/Providers)中的接口字段和额度窗口计算方法。The usage parsers refer to CodexBar for API fields and quota window calculations.
- [Min](https://github.com/minbrowser/min) · [Apache-2.0](https://github.com/minbrowser/min/blob/master/LICENSE.txt)。Google 登录请求的浏览器标识处理参考 [UASwitcher.js](https://github.com/minbrowser/min/blob/master/main/UASwitcher.js) 的做法。The Google sign-in request handling follows Min’s approach to switching the user agent.

本项目中的对应实现见 [web-parse.ts](shell/src/web-parse.ts) 和 [web.ts](shell/src/web.ts)。See these files for Shoal’s TypeScript implementations.

## 运行时 / Runtime

版本见 [package-lock.json](package-lock.json)。[构建脚本](tools/build.mjs)打包运行时依赖，[打包脚本](tools/pack.sh)复制 Electron.app。下表路径相对于安装依赖后的项目目录。文末附三份许可原文。

Versions come from the lockfile. The build bundles the runtime libraries. Packaging copies the Electron app. Paths below refer to the local dependency tree. The three license texts follow.

| 来源 / Source | 许可 / License | 本机文件 / Local file |
|---|---|---|
| [ws](https://github.com/websockets/ws) | MIT | `node_modules/ws/LICENSE` |
| [TweetNaCl.js](https://github.com/dchest/tweetnacl-js) · `tweetnacl` | Unlicense / public domain | `node_modules/tweetnacl/LICENSE` |
| [Electron](https://github.com/electron/electron) | MIT | `node_modules/electron/LICENSE` |
| [Chromium](https://www.chromium.org/) and bundled components | 各组件单独许可 / Various | `node_modules/electron/dist/LICENSES.chromium.html` |

分发应用时请另行随附适用的许可和声明。现有打包脚本没有自动复制本文件或 Electron 目录中与应用同级的许可文件。

When redistributing a build, include the applicable notices and licenses. The packaging script does not copy this file or the license files alongside Electron.app.

### ws

```text
Copyright (c) 2011 Einar Otto Stangvik <einaros@gmail.com>
Copyright (c) 2013 Arnout Kazemier and contributors
Copyright (c) 2016 Luigi Pinca and contributors

Permission is hereby granted, free of charge, to any person obtaining a copy of
this software and associated documentation files (the "Software"), to deal in
the Software without restriction, including without limitation the rights to
use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of
the Software, and to permit persons to whom the Software is furnished to do so,
subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS
FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER
IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN
CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
```

### tweetnacl

```text
This is free and unencumbered software released into the public domain.

Anyone is free to copy, modify, publish, use, compile, sell, or
distribute this software, either in source code form or as a compiled
binary, for any purpose, commercial or non-commercial, and by any
means.

In jurisdictions that recognize copyright laws, the author or authors
of this software dedicate any and all copyright interest in the
software to the public domain. We make this dedication for the benefit
of the public at large and to the detriment of our heirs and
successors. We intend this dedication to be an overt act of
relinquishment in perpetuity of all present and future rights to this
software under copyright law.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT.
IN NO EVENT SHALL THE AUTHORS BE LIABLE FOR ANY CLAIM, DAMAGES OR
OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE,
ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR
OTHER DEALINGS IN THE SOFTWARE.

For more information, please refer to <http://unlicense.org>
```

### electron

```text
Copyright (c) Electron contributors
Copyright (c) 2013-2020 GitHub Inc.

Permission is hereby granted, free of charge, to any person obtaining
a copy of this software and associated documentation files (the
"Software"), to deal in the Software without restriction, including
without limitation the rights to use, copy, modify, merge, publish,
distribute, sublicense, and/or sell copies of the Software, and to
permit persons to whom the Software is furnished to do so, subject to
the following conditions:

The above copyright notice and this permission notice shall be
included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE
LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION
OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION
WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
```
