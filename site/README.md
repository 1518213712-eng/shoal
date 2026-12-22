# 群游 Shoal 官网

字符印成的海。页面用一片连续的水讲清 macOS 应用的工作方式。用户对总控说一句话，总控把任务交给 Claude、Codex、Antigravity、Grok 等多家 AI，各家在界面里是一条字符鲨鱼。

## 本地预览

```sh
node site/build.mjs
node site/serve.mjs 4860
npx tsc --noEmit -p site/tsconfig.json
```

只监听本机。网址参数保留 `?lang=en`、`?theme=white` 和 `?static`。

## 画面与模块

- `src/scene.ts` 导出`drawScene(ctx, width, height, seconds, options)`。首屏和制作短片可以共用同一帧画法，包含字符月亮、阶梯水线、点阵和确定性鱼群。
- `src/hero.ts` 是本地派单演示，发送后文字沉过水线并拆成任务。
- `src/film.ts` 读取 `media/film/{wide,tall}-{zh,en}.mp4`、同名 `.vtt` 和 `-poster.webp`。
- `src/tour.ts` 的真实界面步骤读取 `media/shots/{team,ask,table,quota,phone}-{zh,en}-{black,white}.webp`。
- `fleet.ts`、`table.ts`、`deep.ts`、`nod.ts`、`end.ts` 沿用软件真实品种、分工、断线和确认逻辑。

画布只在视口内、页面前台运行。系统减少动态效果时绘制静止帧。界面文字支持中英文和黑白主题，语言和主题沿用 `prefs.ts` 的记忆选择。

## 字体

标题用 Shoal Serif（思源宋体 SC 裁字后改名），正文用 Noto Sans SC 400，等宽字用 JetBrains Mono。三个 WOFF2 子集已放在 `site/fonts/`。直接构建官网无需下载字体，`site/build.mjs` 会将三份 OFL 许可文本复制到 `site/dist/`。

修改页面文字或字幕后，在有 fontTools 和 brotli 的 Python 环境中重新生成子集。从 [Google Fonts](https://github.com/google/fonts/tree/main/ofl/notosanssc) 下载 `NotoSansSC[wght].ttf`，保存在仓库外。将文件路径作为参数传入，也可以设置环境变量 `NOTO_SANS_SC` 后省略参数。

```sh
python3 site/tools/fonts.py '/path/to/NotoSansSC[wght].ttf'
node site/build.mjs
```

脚本从 `app/fonts/` 读取 Shoal Serif 400 和 JetBrains Mono，按网页、样式、脚本、发布信息和字幕用字裁剪，另保留可打印 ASCII。Noto Sans SC 生成静态字重 400，手机菜单符号使用该字体的三横线字形。

## 截图和短片

都用演示数据，在本机做，不碰正式的应用和账号。先 `node tools/build.mjs`。

```sh
sh site/tools/capture.sh shots                      # 界面截图 → media/shots
node site/tools/film/shoot.mjs desk zh              # 拍界面长镜头 → 系统临时目录 shoal-film（desk、phone × zh、en）
node site/tools/film/build.mjs wide zh --look /tmp/look   # 每拍一张小样
node site/tools/film/build.mjs wide zh              # 出成片、字幕、封面 → media/film（wide、tall × zh、en）
node site/tools/check.mjs                           # 查网页
```

- `film/shoot.mjs` 把界面和演示后台一起放慢，逐帧截真像素，一条长镜头拍完整件事。
- `film/cut.ts` 是分镜，单位是拍（0.8 秒）；画面只有 `scene.ts` 印的海和拍来的界面，水面升降就是转场。
- `film/music.py` 现算配乐，和分镜用同一把拍子。需要 python3、numpy、Pillow、ffmpeg。
- 拍到的画面每种语言约 700 MB，出完片可以删，删了能重拍。
