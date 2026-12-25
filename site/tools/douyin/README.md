# 抖音竖片

从仓库根目录运行。使用现有的 Node、esbuild、本机 Chrome、ffmpeg、ffprobe 和 Python Pillow。无需下载字体或素材。

```sh
node site/tools/douyin/render.mjs preview
node site/tools/douyin/render.mjs final
python3 -B site/tools/douyin/check.py
```

如果本机 Chrome 报 `sandbox initialization failed`，仅对这两次本地渲染在命令前加 `LOCAL_CHROME_NO_SANDBOX=1`。Chrome 使用临时配置和仅监听本机的随机端口。页面仅加载打包进来的字体、引擎、节拍表和本机实拍帧。

- preview 在 dist/douyin/work 下写入半尺寸小样。末尾可指定逗号分隔的帧号，封面为 -1。用 `python3 -B site/tools/douyin/proof.py 0 3 17 31 45 55` 生成六格 review.jpg。
- final 逐帧把 Chrome 合成结果送到 ffmpeg，编码一条无声视频，分别复用指定的混音与音效轨。输出会覆盖同名视频和封面，保留手写的发布文案。
- check.py 读取两版视频和文案。通过包时间戳核对关键帧，解码成片生成安全区总览和首尾对照，转压至 3 Mbps 后再抽六帧。小样和转压中间文件只在 work 目录中。

单独重出封面用 `node site/tools/douyin/render.mjs cover`。
