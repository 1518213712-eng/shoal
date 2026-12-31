# 桌面界面速查

在「设置 → 外观与语言」底部可选中复制群游版本号。构建时从 package.json 读取版本，有 SHARK_BUILD 时一并显示构建号。

入口是 `app/src/main.ts`。它加载样式、接好水面和弹层、启动第一屏和后台连接。下表路径相对 `app/src/`，省略了 `.ts`。

## 一次更新怎么到屏幕

1. 后台通过 WebSocket 发来消息。`live.take` 把快照和增量写进 `A`、`threads`，增加版本号。正文由 `need` 按需请求，请求期间的增量等正文到达后按序补上。
2. `act` 注册推送回调，更新 `ui.dirty`。`data.refresh` 把原始记录整理成项目、对话和分工表。`state` 保存当前选择，提供 `project()`、`talk()`、`sub()` 等查询。
3. `parts/loop` 逐帧检查标记。`drawAll` 更新整屏，`drawLive` 只更新流式回复和进度相关区域。对话在 `parts/chat` 选主线或子线，`thread` 生成带键的消息块，`bits.patch` 复用没变的节点。
4. 点击由 `parts/events` 按 `data-act`、`data-pop`、`data-panel` 分发。需要后台保存的操作走 `act` 或 `live.call`，再由推送对齐界面。

`live` 按线数和估算大小裁剪正文缓存，平时限 16 条线、16 MiB，保留当前查看的线。切换时 `releaseThreads` 收紧到 12 条线、6 MiB，保留指定主线，其余线合计还受 20 页的消息数限制。保留的线单独超限也不丢。

收到正文推送时，`act` 只为眼前的主线、子线和总览池子安排重绘。`parts/loop` 合并连续更新，距上次绘制超过 60 毫秒才处理局部重绘请求。窗口隐藏时跳过场景动画。打开整页管理界面后，水面通常暂停绘制，额度和配对页仍可更新。

## 桌面小组件

macOS 上从「显示 → 桌面小组件」开启，默认关闭。`native/glance` 用 AppKit 在桌面上显示小窗，需群游运行，不能从系统小组件库添加。拖动空白处可移动小窗，松手后记住位置。

点「正在做」打开群游。点「等你处理」查看待确认，没有待确认时打开群游。点加号新建对话，从更多菜单选「移除小组件」或取消勾选即可关闭。`glance` 在收到最新快照后只处理仍可见的待确认。

## 改哪里

| 区域 | 文件 |
| --- | --- |
| 项目树、标题、成员条、窄屏抽屉 | `parts/sidebar`、`parts/header`、`parts/chrome` |
| 水面文字、整页切换、主题、引导 | `parts/pool`、`parts/pages`、`parts/theme`、`parts/welcome` |
| 对话、滚动、搜索定位、引用、附件 | `parts/chat`、`parts/chat.css`、`deck`、`rank`、`outline`、`parts/quote`、`files` |
| 提问、输入、草稿、排队、发送 | `parts/questions`、`ask`、`parts/composer`、`parts/draft`、`drafts`、`parts/queue`、`parts/send` |
| 按钮、菜单、面板、撤销 | `parts/actions`、`parts/menus`、`parts/panels`、`pop`、`parts/notice` |
| 中转站（传文件、剪贴板开关、左边栏数字） | `tray`、`tray.css`。约定在 `product/tray.ts` |
| 连接页：配对码、谁能连进来、我能连谁、电源 | `pair`、`connect`、`pair.css` |
| 折叠、确认框 | `bits` 的 `fold()` 加 `fold.css`；`confirm` 加 `confirm.css` |
| 全局分工、对话分工、单个任务 | `table`、`plan`、`parts/plan-actions`、`parts/workers`。模型可选项在 `pick`，滑块样式在 `effort.css` |

## 不能破坏的约定

- 先设主题、调用 `paintWater()`，再 `opening.start()`。后台已连接且首屏绘制完成后才调 `opening.ready()`。
- 分工表是默认值。对话面板编辑独立副本，点「应用」才提交。缺少 `effort` 表示由总控决定，缺少 `fast` 表示沿用总控，`false` 明确指定标准速度。拖动中只预览，取消不提交。
- 草稿、撤回和异步附件按原项目和对话归还。切换对话释放旧请求、媒体和临时地址。消息键不要用数组下标，保留选择、播放、搜索定位和跟随末尾。长对话用浏览器跳过屏外排版。
- 文案经过 `t()`，插入 HTML 的动态文本要转义。保留样式类名和动作名。只用临时 `SHARK_HOME` 和演示端口测试，演示页打开后可用 `node app/src/parts/measure.mjs <端口> --check` 复测。
- 从对话里点项目名、面包屑或「已归档」都回项目总览；已经在总览时点它，不动没发出去的收件人和分工。
- 设置页临时改过的收件人由 `restoreRoute()` 还原，必须在 `setPage()` 离开设置页的当下做。等淡出完再还，会盖掉刚点进去的那段对话，话就发错人。
- 屏外消息的高度是估的。跳到某一条用 `landOn()`，它会等真高出来再对准；打开对话停在末尾由 `parts/chat.ts` 的 `settle()` 补几帧。这几帧里的滚动事件不是用户滚的，不能拿来判断要不要跟随。
- 菜单每一级的第一项都是「返回」。拖动收到 `pointercancel` 一律当没拖过。
- 桌面端的 `t()` 从 `product/i18n` 引入，它包含 `shared` 的词典；从 `shared/i18n` 引入会漏掉桌面专有的英文，`review.test.ts` 会查出来。
- 演示后台加 `--long` 多一段 600 多条的对话，用来看跳转和跟随末尾。
- 不用系统自带样子的控件：下拉用 `data-pop` 菜单，折叠用 `fold()`，问一句用 `confirmDanger()`。`node app/src/parts/controls.mjs` 走遍每页和弹出层，找到一处就算不过。
- 确认框只用自己的 `.confirm-box`，别借 `.reader` 这类别处的类名，后加载的样式会盖掉它的宽度和内边距。
- 字体只写 `var(--sans)`、`var(--mono)`。光写 `system-ui` 时中文由系统临时补字，补出来的比旁边的英文重一档。
- 拖进来的文件：在中转站页或左边栏那一项上归中转站，别处还是对话的附件。`tray` 在捕获阶段先接，接了就不再往下传。
- 中转站的未读数只在窗口有焦点、这一页开着时清零，窗口在后面不算看过。
- 外壳给不了的动作不列出来：没有 `shark.drag` 不能拖出去，没有 `shark.saveAs` 时只有文字能「存到…」。

## 看界面的脚本

在仓库根目录先设 `export SHOAL_BASE="$PWD"`，用当前代码起演示后台和一个无头浏览器，用随机端口和临时主目录，跑完自己收走。共用的部分在 `parts/browser.mjs`。

| 命令 | 做什么 |
| --- | --- |
| `node app/src/parts/controls.mjs` | 找自带控件和中英文粗细不一的字，用 `--old` 对照旧版前要先在系统临时目录 /tmp 下备好名为 shoal-base 的旧版构建 |
| `node app/src/parts/keys.mjs` | 只用键盘走配对码、折叠、菜单、确认框和中转站 |
| `node app/src/parts/shots.mjs <目录> <词>` | 拍图，量确认框，查溢出。词按名字筛，例如 `中文-深`；`其它,中文-深` 拍没列进清单的页 |

演示页的状态写在地址里，用逗号隔开，如 `?demo=codes,old`：`codes` 有设备在等配对码，`old` 有上一版的定时助手，`empty` 中转站是空的，`alone` 没有设备连着，`ask`、`denied` 是剪贴板权限，`off`、`bare`、`asking`、`live`、`fixed`、`error`、`standby`、`starting` 是连接的各个阶段。演示里配对码 000000 是没找到，111111 是门没开，别的都能连上。
