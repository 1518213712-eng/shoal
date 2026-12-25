# 群游 Shoal 官网

从仓库根目录运行。要项目里已有的 esbuild、TypeScript 和本机 Chrome。文案和每屏内容以[设计.md](设计.md)为准。

```sh
node site/build.mjs          # 编到 site/dist
node site/serve.mjs 4860     # 只听本机，支持视频分段读取
```

`?lang=zh`、`?lang=en` 指定语言，`?water=dawn|reef|ember|abyss|ink` 指定水色，`?night=0|1` 指定昼夜，`?static` 看不动的那一版（固定深海夜）。选过的会记住。

## 三套排法

`index.html` 顶上那段内联脚本在画第一帧之前定好，之后不混用。

| `<html>` 上的类 | 什么时候 | 是什么 |
|---|---|---|
| `alive show` | 宽 ≥1024、高 ≥600 | 一镜到底。两块屏在 `#stage` 里按滚动换站位（`src/page/stage.ts`） |
| `alive` | 手机、窄窗口 | 一章一段往下排，只有手机那块屏是真的 |
| `calm` | `?static`、减少动态效果、没有 WebGL2 | 同一套排法，水和鱼换成静图。没有 JS 时也落在这里 |

## 谁管什么

- `src/sea.ts` 一个循环管全部：滚到哪一章、屏在哪、水多深、鱼在干什么。鱼跟着 `src/live` 报的事件走，用 `spot()` 找屏里那样东西的位置。
- `src/page/`：`theme.ts` 水色和昼夜，`school.ts` 鱼的位置与路线，`stage.ts` 站位，`parade.ts` iPhone App 那一章的几部手机，`pocket.mjs` 取截图，`night.ts` 夜里那条时间轴，`art.mjs` 重出静图、分享图和 README 的主图。
- `src/ocean/` 是鲨鱼引擎，短片也用它，只加不改。
- `src/live/` 是屏里的真软件，打包时由 `buildLive(输出目录)` 编进 `live/`。它没起来时屏里留静图，页面照样演。
- `src/i18n.ts` 是全部文案，中文原文当键。打包时直接写进页面，英文另出一页 `en/`。
- `src/base.css` 是和软件共用数值的玻璃、按钮、开关；`below.css` 是往下排的那一套；`hero.css` 只管一镜到底。

## 换东西

- **安装包**：改 `release.json`。`mac` 和 `iphone` 各写 version、url、size、minOS、arch；哪一栏没写版本或地址，那个按钮就不出现。`size` 是给人看的字，发布时照实际大小改。
- **iPhone App 截图**：放进 `dist/ios/look/eight/site/`（`widget-lock`、`widget-home`、`app-chat`、`app-screen`、`app-shelf`、`app-unlock`，各 `-zh.png`、`-en.png`），重新打包就换上。没有这几张时用 `dist/ios/look/seven/` 的顶着；小组件没有顶替图，那一停先不出现。压好的在 `src/app-shots/`，`from.json` 记着各自从哪张来。
- **短片**：同名换掉 `media/film/{wide,tall}-{zh,en}` 的 `.mp4`、`.vtt`、`-poster.webp`，重新打包。
- **文案**：改完跑一次 `python3 site/tools/fonts.py`（要 fontTools 和 brotli），把新字收进自带字体。
- **水色或鱼**：改完跑 `node site/src/page/art.mjs` 重出底图、分享图和主图（要 cwebp）；后面写 `sea`、`share`、`hero` 只出那一样。
- **README 的图**：软件界面变了跑 `site/tools/capture.sh`，拍好的在 `media/shots/`，分享图和主图也跟着重拼。只补一套写 `site/tools/capture.sh shots en black`。

## 自查

```sh
npx tsc -p site --noEmit
node site/tools/check.mjs             # 全部，十来分钟
node site/tools/check.mjs w390 keys   # 只跑几份
node site/tools/check.mjs fps:story fps:scroll   # 帧率单独跑，等电脑闲下来
```

份名：`files` `w1920` `w1440` `w1180` `w390` `w360` `static` `quiet` `keys` `fonts` `load` `sharp`。软件里删掉的功能记在 `GONE`，每页都搜。加 `--shots 目录` 留下每一屏的图。对比度按真实像素算：先截一张没有字的底，再拿字的颜色跟它底下最差的一格（4×6）比。一次只开一个无头浏览器，用随机端口，不出本机。
