# 字符三维海洋

从 `site/src/ocean/index.ts` 导入 `createOcean`、`Frame`、`Fish` 和 `Vec`。网页只需要一个未创建过其他绘图上下文的 canvas。没有 WebGL2 时工厂返回 `null`，可用同目录的 `ocean.webp` 或 `small.webp` 代替。

## 示例一 · 画单条鱼

```ts
import { createOcean, type Frame } from "./ocean"

const ocean = createOcean(document.querySelector("canvas")!, { cell: 8 })
const frame: Frame = {
  time: 1.5, water: "abyss", light: 1,
  camera: { position: [0,0,3], target: [0,0,0], fov: 42 },
  fish: [{
    kind: "greathammer", color: "#e07a55",
    position: [-0.25,0,0], direction: [1,0,0.55], size: 3.2,
    roll: 0.48, swing: 0.08, brightness: 1
  }]
}
ocean?.resize(1600, 900)
ocean?.draw(frame)
// 离开场景且不再使用时调用 ocean?.dispose()
```

## 接口和单位

- `createOcean(canvas, { cell = 7, layer = "all", preserve = false })`。格宽高相等。默认画整片海。网页分层时用两个同尺寸画布，底层 `"far"` 画水和没有设置 near 的鱼，中间放 DOM 标题，上层 `"near"` 背景透明，只画 near 为 true 的鱼。两层传相同帧。层内按深度测试，跨层由 DOM 决定遮挡。读回画布可设 preserve 为 true。
- `resize(width, height, cell?)` 设置实际缓冲区像素，格宽也用实际像素。省略 cell 用创建时的值。高分屏将 CSS 宽高、格宽和文字像素坐标一起乘以像素比。初始尺寸取 canvas 的 width 和 height。
- `draw(frame)` 一次画一帧。调用方管理动画和暂停。画布尺寸、选项、字形环境、GPU 和输入相同即可重复渲染。跨平台的字体栅格化可能有差异。
- `dispose()` 释放着色程序、模型、纹理和帧缓冲。之后停止调用 draw。

右手坐标，X 向右、Y 向上、Z 朝观察者。世界长度单位自定，所有位置、鱼长、镜头距离保持一致。镜头看向负 Z 时，距离 d 的可见高度为 `2*d*tan(fov*π/360)`。近远裁剪约为 0.01 和 1000。

| Frame 字段 | 约定 |
|---|---|
| time | 秒，必填，离线时用帧号除以帧率 |
| camera | position 与 target 为三维点，不能相同。up 是参考上方向，默认 [0,1,0]。fov 是垂直视角，单位度，建议 25–60 |
| water | 默认 abyss。也可传 dawn、reef、ember、ink，取 shared/waters.ts 的夜色。需要破晓日色等可直接传 Tint 对象 |
| light、fog | 光照强度默认 1，雾密度默认 0.14，取非负值。距镜头两单位之后开始衰减，fog 为 0 时关闭 |
| fish | Fish 数组，空数组只画水 |
| points | 可选的 [x,y] 数组，画布左上角为原点，向右、向下为正，单位像素。可由文字画布的非透明像素生成 |

| Fish 字段 | 约定 |
|---|---|
| kind、color | 鱼种键与 #RRGGBB。直接取 site/src/vendors.ts 中的 kind 和 night |
| position、direction、size | 必填。身体纵轴中点、指向鼻尖的非零向量、整条鱼的标称长度 |
| roll | 绕头向轴旋转的弧度，默认 0 |
| swing、phase | 尾部横摆幅度占鱼长的比例，默认 0.09。行波相位默认 3 × time 弧度。swing 为 0 同时冻结光网，适合静止特写 |
| brightness | 默认 1，控制鱼身明暗 |
| off | 默认 0。由尾至头熄灭的长度比例，1 全灭 |
| gather | 默认 1。0 聚在文字像素处，1 形成鱼身。反向插值会散回文字。没给 points 时从画面中心展开 |
| near | 默认 false，用于分层 |

九个键按厂商顺序为 greathammer、mako、thresher、classic、tiger、zebra、whale、nurse、hammerhead。

## 官网的水：`pool`（可选）

`Frame` 上多一个可选的 `pool`，给了才换成软件里那片 4×6 小格的水：一条水面线、沿格子走的光网、从水面落下来的光柱、从一点漫开的换色。不给 `pool` 就还是原来的海，短片走的是那条路，两边互不影响。

| Pool 字段 | 约定 |
|---|---|
| surface | 水面离画面顶上多远，CSS 像素。越往下潜越是负数 |
| tint | 一套水色，多带两样：`top`（压得住字的最浓那档）和 `night` |
| flood | 换水色时从 x、y 漫开，半径 r 以内已经是 `to` |
| over | 0–1，水面以上露出来的是从上往下看的光网，开场用 |
| lamp、rings | 鼠标那盏灯；最多六圈波纹，`r` 为负时是一团光 |
| quiet | 有字的那块：左、上、右、下，光在里面收着 |
| ratio | 一个 CSS 像素合几个实际像素 |

## 示例二 · 离线聚散

场景模块默认导出一个函数，接收秒数、尺寸参数和绝对帧号，返回 Frame 或 Promise&lt;Frame&gt;。模块由 esbuild 打包到本地 Chrome 中执行，可以使用浏览器 API。下面是放在 `site/tools/ocean` 中的 `demo.mjs` 示例。

```js
import { VENDORS } from "../../src/vendors"

export default function scene(time, { width, height, cell, fps }, frameNumber) {
  const c = document.createElement("canvas")
  c.width = 320
  c.height = 96
  const ctx = c.getContext("2d")
  ctx.font = "bold 76px sans-serif"
  ctx.fillText("Shoal", 55, 74)
  const pixels = ctx.getImageData(0, 0, 320, 96).data
  const points = []
  for (let i = 0; i < 320 * 96; i += 1) {
    if (pixels[i*4+3] > 128) points.push([width/2+i%320-160, height/2+Math.floor(i/320)-48])
  }
  const { kind, night } = VENDORS[1]
  return {
    time, points, camera: { position:[0,0,3], target:[0,0,0], fov:40 },
    fish: [{ kind, color:night, position:[0,0,0], direction:[-1,0.1,0.4],
      size:3, gather:Math.min(1,time), roll:-0.3 }]
  }
}
```

从仓库根目录运行。以下命令用随附的 showcase.mjs，可换成自己的场景。起止帧都包含，序列文件名是六位绝对帧号。默认 1920×1080、30 fps、格宽 8、起始帧 0。单帧默认输出 still.png，序列默认输出 frames 目录。ffmpeg 需在 PATH 中，使用偶数宽高，已有视频不会被覆盖。

```sh
node site/tools/ocean/still.mjs site/tools/ocean/showcase.mjs --width 1600 --height 900 --cell 8 --frame 0 --out dist/look/shark-claude.png
node site/tools/ocean/frames.mjs site/tools/ocean/showcase.mjs --width 1080 --height 1920 --fps 30 --start 0 --end 29 --cell 14 --out dist/look/frames
node site/tools/ocean/frames.mjs site/tools/ocean/showcase.mjs --width 1920 --height 1080 --fps 30 --start 0 --end 29 --cell 9 --ffmpeg dist/look/demo.mp4
```

可用 CHROME_PATH 指定 Chrome。只运行可信的本机场景。工具用临时用户目录和随机调试端口，结束时清理。运行 `node site/build.mjs` 后，`node site/tools/ocean/look.mjs` 会在 dist/look 生成验收图、分享图及静帧，并检查重复渲染和 30 帧静止鱼的像素差。更新网站素材时将 og.png、ocean.webp 和 small.webp 复制到本目录再构建。
