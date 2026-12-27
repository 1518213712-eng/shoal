// 试界面：假账号、假引擎，数据是编的，全在临时目录里。不碰真的登录，不花额度。
// tsx tools/try/stage.ts [端口] [--fresh] [--en] [--long] [--dark | --locked] [--door] [--keep=目录]
// --door：真后台加一条假隧道。手机从 http://127.0.0.1:<端口+2>/ 进来，配对码、断线、中转站都走真的那一套。
//   /stage/door?to=cut 断一次，off 一直连不上，on 恢复。
// --feed=程序：假助手真的出画面，3024×1964 的密排小字，发送走 native/input 那一套。程序由 native/input/tests/feeder.mjs 编出来。
//   /stage/scene?to=still 静止，scroll 整屏滚动，tick 只有右上角一小块半秒变一次，tock 是一秒变一次，stop 停下。采集页自己开：http://127.0.0.1:<端口+1>/capture/index.html
// --keep：数据放在这个目录里，停下来不删；再用同一个目录起，就是同一台电脑重启了一次。用完自己删。
// 跑着的时候换屏幕的样子：curl "http://127.0.0.1:<端口>/stage/screen?to=on"，to 是 on、dark、locked、asleep（又黑又锁）。
// 打开 http://127.0.0.1:<端口>/?demo#key=<40 个 s>
import { randomUUID } from "node:crypto";
import http from "node:http";
import { WebSocket, WebSocketServer } from "ws";
import { buildSync } from "esbuild";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Duplex } from "node:stream";
import { crc32, deflateSync } from "node:zlib";
import type { Effort, Item, Job, Lang, Lane, Lead, Mark, Member, Model, Project, Ses, Skill, SkillAt, SkillBook, SkillDone, Step, Sync, Talk, Tokens, Verb, Why } from "../../product/contract";
import { serve } from "../../hub/src/server";
import { Tray } from "../../hub/src/tray";
import { setLang, t } from "../../shared/i18n";
import type { Calls, Harness } from "../../product/contract";
import { mark as trace, type Trail } from "../../product/trail";
import { Queue } from "../../hub/src/setup/queue";
import { SetupError } from "../../hub/src/setup/app-install";
import { channel, needCli } from "../../hub/src/accounts/api";
import { choices, vendors } from "../../hub/src/accounts/vendors";
import type { Accounts } from "../../hub/src/accounts/accounts";
import type { Run, RunEnd, RunOpts } from "../../hub/src/engine/types";

const port = Number(process.argv[2] ?? 4793), empty = process.argv.includes("--empty"), fresh = process.argv.includes("--fresh"), lang = (process.argv.includes("--en") ? "en" : "zh") as Lang;
setLang(lang);
process.on("uncaughtException", () => console.error("演示后台未捕获异常"));
process.on("unhandledRejection", () => console.error("演示后台异步任务异常"));

// 演示数据不经过产品词典，英文演示需要连同历史对话和技能说明一起换掉。
const EN_DEMO: Record<string, string> = {
  "书房的 Mac": "Studio Mac", "小林的 iPhone": "Sam's iPhone", "客厅的 Mac mini": "Living room Mac mini", "海边傍晚.png": "Beach at dusk.png", "七天预报改版说明.md": "Seven-day forecast notes.md",
  "首页放七格，窄屏改成横着滑。\n断网时显示上一次的数据，并写明是几点的。": "Seven columns on the home page, a sideways scroll on narrow screens.\nWhen offline, show the last data and say what time it is from.",
  "会议室 Wi-Fi 在三楼东侧，访客网络的名字是 Weather Guest。": "The meeting room is on the third floor, east side. The guest network is called Weather Guest.",
  "降水数据.csv": "Rainfall.csv", "日期,毫米\n12-20,0\n12-21,4.2\n12-22,11.6\n": "date,mm\n12-20,0\n12-21,4.2\n12-22,11.6\n",
  "天气小站": "Weather desk", "GEO 内容": "GEO content", "读书笔记": "Reading notes", "旧官网": "Old site",
  "给自己看的天气网页，首页要一眼看懂": "A weather page for the team, with the forecast clear at a glance",
  "每周三篇，写给搜索引擎和 AI 看的文章": "Three weekly articles for search engines and AI systems", "已经下线": "Offline",
  "千问": "Qwen", "智谱": "Zhipu", "公司网关": "Company gateway", "硅基流动": "SiliconFlow",
  "改文案的": "Copy editor", "简单改动": "Small changes", "实现功能": "Feature work", "调研搜索": "Research",
  "审查找茬": "Review", "画面美术": "Visual design", "难题架构": "Architecture",
  "调整文案、批量重命名": "Adjust copy and rename in bulk", "编写代码、补充测试": "Write code and add tests",
  "阅读代码、检索资料": "Read code and gather references", "审查方案与代码问题": "Review plans and code",
  "界面、动效、图像生成": "Interface, motion and image work", "复杂或不确定性高的任务": "Complex or uncertain work",
  "项目里的文件它会直接改，不来问": "It edits project files directly without asking",
  "排查首页首屏加载慢": "Find why the home screen loads slowly", "重构七天预报卡片与接口": "Refactor the seven-day forecast card and API",
  "天气图标对不齐": "Weather icons do not line up", "预报表总是超时，能不能换一家接口": "The forecast table keeps timing out. Can we try another API",
  "给图标换一套线条的": "Switch the icons to an outline set", "接口偶尔超时": "The API sometimes times out",
  "为什么不用网格自动排": "Why not use grid auto-fit", "试着加地图": "Try adding a map", "本周三篇选题": "Three topics for this week",
  "首页布局重排": "Rearrange the home page", "首页太挤了，重新排一下，先看重点": "The home page is crowded. Reorder it so the key information comes first",
  "重写首页网格": "Rewrite the home grid", "补深色模式": "Finish dark mode", "挑毛病": "Find issues",
  "找三个做得好的天气首页": "Find three well-designed weather home pages", "预报接口换一家": "Switch the forecast API",
  "图标换成线条的": "Use outline icons", "加个雷达图": "Add a radar chart", "天气图标对不齐": "Weather icons do not line up",
  "有个地方要你定。": "There is one choice for you.", "七天的卡片放在哪儿": "Where should the seven-day card go",
  "首页最上面": "At the top of the home page", "当天天气下面": "Below today's weather", "单独一页": "On its own page",
  "写七天天气卡片": "Build the seven-day weather card", "挑一挑七天卡片的设计": "Review the seven-day card design", "把「明日」改成「明天」": "Use 'tomorrow' consistently",
  "只改 src 里相关的文件，做完跑一遍测试。": "Only edit the relevant files under src and run the tests afterward.",
  "算星期几要用，项目里还没有日期库": "We need it to calculate weekdays, and the project has no date library yet",
  "在 src/home/WeekCard.tsx 新建组件，横向七格，每格日期、图标、最高最低温。\n样式写进 src/home/week.css，不动别的文件。\n做完跑 npm test -- WeekCard。": "Create a component in src/home/WeekCard.tsx with seven columns for dates, icons and high/low temperatures.\nPut the styles in src/home/week.css and leave other files alone.\nRun npm test -- WeekCard when finished.",
  "一打开就看到，当天的往下挪": "It is visible immediately, with today's card moved down",
  "不动现在的布局": "Keep the current layout", "首页放一个入口": "Put an entry point on the home page",
  "分好了，几件同时做，交回来我再看。": "It is split up. They are running in parallel and I will review the results.",
  "拆成几件，分头做。": "I split it into a few parts and sent them out.", "做完了，测试都过。": "Done. All tests pass.",
  "查接口一次最多给几天": "Check how many days the API returns at once", "查新接口的限流和字段": "Check the new API's fields and rate limits",
  "查最近一周在搜什么": "Find what people searched for this week", "看社区在聊什么": "See what the community is discussing",
  "对比三家天气接口": "Compare three weather APIs", "重写预报请求和缓存": "Rewrite forecast requests and caching",
  "量一遍每个图标的留白": "Measure the spacing around every icon", "对着设计稿看一遍": "Compare it with the design file",
  "找轻一点的地图库": "Find a lighter map library", "加重试和超时": "Add retries and a timeout",
  "分析首屏打包体积与代码拆分": "Analyze the initial bundle and code splitting", "排查预报接口首屏瀑布流耗时": "Trace the forecast request waterfall on first load",
  "已检查": "Done", "检查字体加载": "Check font loading", "检查图片缓存": "Check image caching", "分析脚本依赖": "Analyze script dependencies",
  "核对资源压缩": "Check resource compression", "检查预加载": "Check preloading",
  "核对降水概率与时区参数": "Check precipitation probability and timezone parameters", "梳理七天预报重构方案": "Outline the seven-day forecast refactor",
  "确定网格断点与卡片结构": "Set the grid breakpoint and card structure", "对比构建产物与请求时序": "Compare build output with request timing",
  "核对多天预报接口字段与限流": "Check multi-day forecast fields and rate limits", "分析首屏打包体积与代码拆分": "Analyze the initial bundle and code splitting",
  "重写七天预报组件与单元测试": "Rewrite the seven-day forecast component and unit tests",
  "把首页的七天预报卡片和接口一起重构一下，顺便检查断网和窄屏表现。": "Refactor the seven-day forecast card and API, then check offline and narrow-screen behavior.",
  "接着做吧，把组件、接口调研和窄屏审查分出去并行跑。": "Continue. Send the component work, API research and narrow-screen review out in parallel.",
  "首屏打开有点慢，帮我同时查一下包体积和接口耗时。": "The first screen is slow. Check bundle size and API timing in parallel.",
  "先看首页现有的天气组件。": "First inspect the existing weather component on the home page.", "对照接口字段，确认七天预报的数据来源。": "Check the API fields and confirm the source for the seven-day forecast.",
  "再检查窄屏布局和断网时的显示。": "Then check the narrow-screen layout and offline display.", "卡片放几天合适": "How many days should the card show",
  "看过了，首页现在只有当天的天气。": "I checked it. The home page only shows today's weather.",
  "想先看旧版，在终端里跑这一条：": "To preview the old version, run this in the terminal:", "做完我会自己看一遍再告诉你。": "When it is done, I will review it and let you know.",
  "新组件": "new component", "横向七格": "seven columns", "接口多取六天": "request six additional days from the API", "写组件和样式": "Write the component and styles", "接数据、补测试": "Connect the data and add tests", "谁": "Who", "做什么": "Task", "改哪里": "Files",
  "我打算这样分：": "Here is how I would split it:", "卡片": "Card", "数据": "Data", "窄屏": "Narrow screens",
  "接口": "API", "天气": "weather", "首页": "home page", "明日": "tomorrow",
  "失败时退回当天": "fall back to today on failure", "不横向滚动": "without horizontal scrolling", "两行": "two rows",
  "看 docs 里的设计，挑出会让人看不懂的地方。只看不改。": "Review the design in docs and flag anything confusing. Do not edit.",
  "重排好了：当天的温度放最大，其余收成一行。\n\n- 手机上单列\n- 深色模式也看过": "Rearranged. Today's temperature is largest and the rest fits on one line.\n\n- One column on phones\n- Dark mode checked too",
  "换好了：接口改成另一家，失败时退回原来的数据，缓存加上了。": "Done. The API now uses another provider, falls back to the old data on failure and caches the result.",
  "两个图标的基线统一了，都按 24 的画布居中。": "The two icon baselines now match. Both are centered on a 24px canvas.",
  "标题从 32 调到 40，其余不变。": "The title changed from 32 to 40. Everything else is unchanged.",
  "做出来了，但是太重，先没合进去。": "It is built, but too heavy, so it was left out for now.",
  "有时候打开是空白，查一下": "Sometimes it opens blank. Please investigate.", "把首页的七天预报卡片和接口一起重构一下": "Refactor the seven-day forecast card and API together",
  "好，我把三件事拆开并行推进：Codex 负责组件与单测，Antigravity 核对接口字段与限流，Grok 审查窄屏排布与断网兜底。": "I split the three parts into parallel work: Codex handles the component and tests, Antigravity checks API fields and limits, and Grok reviews narrow-screen layout and offline fallback.",
  "先梳理首页现有结构：目前主卡片只展示当天温度和体感，七天数据还没接进来。": "First map the current home-page structure. The main card only shows today's temperature and feels-like value, and the seven-day data is not connected yet.",
  "旧接口在高峰期偶发超时，需要同时确认备选数据源的字段和限流。": "The old API occasionally times out at peak hours, so I also need to check the fields and rate limits of an alternative source.",
  "窄屏下横向七列会挤成一团，应该在 640px 以下折成两行排布。": "Seven horizontal columns will be cramped on narrow screens. Below 640px they should wrap into two rows.",
  "样式层保持克制，不加阴影和多余边框，靠字号层级和细线区分主次。": "Keep the styling restrained. Use type scale and fine rules for hierarchy instead of shadows and extra borders.",
  "先读 WeekCard 和 forecast 接口，确认状态管理和缓存落点。": "Read WeekCard and the forecast API first, then confirm state management and cache placement.",
  "单测要覆盖空数据和超时回退，防止首页在弱网下白屏。": "Tests should cover empty data and timeout fallback so the home page does not go blank on a weak connection.",
  "改完后先跑一遍类型检查与单元测试，有失败当场定位修掉。": "Run type checking and unit tests after the edit, then fix any failure immediately.",
  "主框架定稳后，把组件细化、接口核对和窄屏审查三件事并行派出去。": "Once the main structure is stable, send component details, API checks and narrow-screen review out in parallel.",
  "桌面端用 7 列等宽网格；640px 以下改成两行，第一行 4 天、第二行 3 天，避免横向滚动条。": "Use a seven-column grid on desktop. Below 640px, wrap into four days and three days to avoid horizontal scrolling.",
  "主包体积偏大，同时首页挂载后串行发了三次天气接口请求。": "The main bundle is large, and the home page sends three weather requests in sequence after mounting.",
  "已经拆成两路并行排查，等两边结果交回后我合在一起给你优化方案。": "I split the investigation into two parallel tracks. I will combine both results into an optimization plan.",
  "已完成 `WeekCard` 七天横向网格重构：\n\n- 桌面端 7 列等宽，窄屏（`< 640px`）自动折成两行\n- 补齐 6 项单元测试，覆盖空数据与断网回退": "`WeekCard` now uses a seven-day grid:\n\n- Seven equal columns on desktop, wrapping below 640px\n- Six unit tests covering empty data and offline fallback",
  "WeekCard 已改为横向七格并补齐窄屏两行布局，6 项测试全部通过。": "WeekCard now has seven columns and a two-row narrow-screen layout. All six tests pass.",
  "做完了。WeekCard 横向七格，窄屏两行；测试 6 个都过。\n\n没动接口，数据还是写死的示例。": "Done. WeekCard has seven columns, two rows on narrow screens and six passing tests.\n\nThe API was not changed. The data is still a fixed example.",
  "两份都看过了，测试也跑了：首页能看七天，窄屏是两行，断网时退回当天。\n\n没做的：下雨概率，接口里有，要加说一声。": "I checked both results and ran the tests. The home page shows seven days, narrow screens use two rows and offline mode falls back to today.\n\nNot included: rain probability. The API has it if you want it added.",
  "收到：": "Received: ", "好，不装。": "Okay, I will not install it. ", "额度已用尽": "Quota exhausted", "这一家的命令行没有回应": "This CLI did not respond",
  "已经启用了": "Enabled", "已经能读到": "Already readable", "技能名不对": "Invalid skill name", "没有这个技能": "No such skill",
  "这一家没有这个技能": "This agent does not have this skill", "这一家还没装，没有地方放": "This agent is not installed, so there is nowhere to put it",
  "那里已经有同名的真实文件夹，没有动": "A real folder with that name already exists there, so nothing changed", "要给绝对路径": "Use an absolute path",
  "公共文件夹里已经有同名的技能": "A skill with that name already exists in the shared folder", "各份内容已经一致，不用统一": "All copies already match, so there is nothing to unify",
  "项目里的文件它会直接改，不来问": "It edits project files directly without asking", "温度一律显示整数，不带小数": "Always show temperatures as whole numbers",
  "接口用 open-meteo，不用密钥": "Use open-meteo without an API key", "从本地文件夹导入的演示技能": "A demo skill imported from a local folder",
  "这一份是主份，{who} 的链接还指着它，先关那几家": "This is the primary copy and {who}'s link still points to it. Disable those links first",
  "这一份是从 {dir} 读到的，不能单独关；要关就关那个文件夹里的": "This copy is read through {dir} and cannot be disabled alone. Disable the copy in that folder",
  "{who} 里没有这个技能": "{who} does not have this skill",
  "全项目界面文字里的「明日」改成「明天」。": "Change every interface label from 'tomorrow' to 'tomorrow'.",
  "密钥验证未通过，请更换后重试": "Key verification failed. Try another key", "该命令行不支持所选接口": "This CLI does not support the selected endpoint",
  "请在浏览器中登录": "Sign in in your browser", "请在桌面应用中登录": "Sign in in the desktop app", "正在安装": "Installing", "已登录": "Signed in", "已安装": "Installed", "尚未安装桌面应用": "The desktop app is not installed",
  "下载命令行失败，请检查网络后重试": "The CLI download failed. Check your network and try again.",
  "Google · Stitch（仅生图）": "Google · Stitch (images only)",
  "前端界面设计与实现：工作区骨架、视觉层级、多端适配与真实浏览器截图自查": "Frontend interface design and implementation, from workspace structure and hierarchy to responsive layouts and real-browser screenshot checks",
  "交互流程梳理与减法：理清用户目标、最少决策路径与中断恢复方案": "Interaction-flow simplification that clarifies goals, the shortest decision path and recovery after interruption",
  "网页与桌面界面动效设计与体检：微交互反馈、转场节奏与降动效兜底": "Motion design and review for web and desktop interfaces, including micro-feedback, transitions and reduced-motion fallbacks",
  "品牌官网与多屏落地页视觉规划：桌面与移动锚点、构图层次与前景遮挡交付": "Visual planning for brand sites and multi-screen landing pages, with desktop and mobile anchors, composition and foreground overlays",
  "Cloudflare Workers、KV、D1、R2、Tunnel 与安全配置实践": "Cloudflare Workers, KV, D1, R2, Tunnel and secure configuration practices",
  "审查与编写生产级 Cloudflare Workers 代码，规避流式处理与全局状态隐患": "Review and write production Cloudflare Workers code while avoiding streaming and global-state pitfalls",
  "Wrangler CLI 部署、本地调试与资源绑定操作参考": "Wrangler CLI reference for deployment, local debugging and resource bindings",
  "Durable Objects SQLite 存储、闹钟、WebSocket 与 Vitest 测试指南": "Durable Objects guide to SQLite storage, alarms, WebSockets and Vitest testing",
  "基于 Cloudflare Agents SDK 构建有状态对话、定时任务": "Build stateful conversations and scheduled jobs with the Cloudflare Agents SDK",
  "分析 Core Web Vitals（LCP、INP、CLS）、阻塞资源与缓存命中率": "Analyze Core Web Vitals (LCP, INP and CLS), blocking resources and cache hit rate",
  "端到端接入 Cloudflare Turnstile 校验组件与后端 siteverify Worker": "Integrate Cloudflare Turnstile end to end with a backend siteverify Worker",
  "使用 Sandbox SDK 搭建隔离代码执行与预览环境": "Build isolated code execution and preview environments with the Sandbox SDK",
  "事务邮件发送、路由解析与 SPF/DKIM/DMARC 配置核对": "Transactional email delivery, routing and SPF/DKIM/DMARC configuration checks",
  "通过 orca CLI 操作 worktree、终端会话与内嵌浏览器": "Use the orca CLI to manage worktrees, terminal sessions and the embedded browser",
  "在后台安全驱动本机应用窗口无障碍树、点击与截图": "Safely drive local app accessibility trees, clicks and screenshots in the background",
  "拆分多工作树并发任务、监督状态与汇总多个 agent 产出": "Split concurrent worktree tasks, monitor status and summarize multiple agent outputs",
  "多分支 worktree 创建、同步、冲突排查与安全清理流程": "Create and sync multi-branch worktrees, resolve conflicts and clean them up safely",
  "TypeScript 严格模式类型收窄、边界校验与无 any 重构清单": "A TypeScript strict-mode checklist for narrowing types, validating boundaries and removing any",
  "先写失败用例再实现，聚焦状态迁移与边界回归测试": "Write a failing test first, then implement with focus on state transitions and boundary regressions",
  "macOS 辅助功能、屏幕录制权限与 Swift CLI 构建规范": "macOS accessibility, screen-recording permissions and Swift CLI build conventions",
  "Electron preload 桥接白名单、CSP 收敛与本地口令校验": "Electron preload bridge allowlists, tighter CSP and local passcode checks",
  "中英词典同步检查：占位符一致、复数格式与界面自然度把关": "Keep Chinese and English dictionaries in sync, checking placeholders, plurals and natural interface copy",
  "检查硬编码色值、冗余阴影与暗黑/浅色双主题对比度": "Check hard-coded colors, redundant shadows and contrast in dark and light themes",
  "本地 SQLite 幂等迁移、备份回滚与大表索引核查": "Idempotent local SQLite migrations, backup rollback and large-table index checks",
  "代码评审重点清单：安全边界、错误处理、并发竞态与可回滚性": "A code-review checklist for security boundaries, error handling, races and rollback safety",
  "按变更日志提炼面向用户的版本说明，避免内部术语堆砌": "Turn change logs into user-facing release notes without piling on internal jargon",
  "校验文件读写路径、软链接逃逸防护与目录白名单收口": "Validate file paths, prevent symlink escapes and enforce directory allowlists",
  "使用约定": "Usage conventions", "快速检查": "Quick checks", "检查项": "Check", "预期结果": "Expected result",
  "类型与语法": "Type and syntax", "无新增错误与告警": "No new errors or warnings", "交互闭环": "Interaction loop", "入口操作可完成且状态可回退": "The entry point completes and can recover", "窄屏与暗色": "Narrow and dark views", "无横向裁切，文字对比可读": "No horizontal clipping and readable contrast",
  "工作区核心原则": "Workspace principles", "首屏把空间交给主数据、判断依据和下一步动作。": "Give the first screen to primary data, the reasoning and the next action.", "用留白、细线和微明度分层，不给每个区块套白卡片。": "Use whitespace, fine rules and subtle contrast instead of boxing every section in a white card.", "状态绝不只靠颜色传达，保留可见键盘焦点环与 `390px` 窄屏重构。": "Never rely on color alone for state. Keep visible keyboard focus and a 390px narrow-screen layout.",
};
const CJK = /[\u3400-\u9fff]/;
const demoText = (value: string): string => {
  if (lang !== "en") return value;
  let out = EN_DEMO[value] ?? t(value);
  if (out === value) for (const [zh, en] of Object.entries(EN_DEMO).sort((a, b) => b[0].length - a[0].length)) out = out.replaceAll(zh, en);
  return out.replace(/[\u3400-\u9fff]+/g, "the demo");
};
const localize = <T>(value: T): T => {
  if (typeof value === "string") return demoText(value) as T;
  if (Array.isArray(value)) return value.map((item) => localize(item)) as T;
  if (value && typeof value === "object") { for (const [key, item] of Object.entries(value)) (value as Record<string, unknown>)[key] = localize(item); }
  return value;
};
const keep = process.argv.find((a) => a.startsWith("--keep="))?.slice(7), spot = (name: string, prefix: string) => {
  if (!keep) return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  fs.mkdirSync(path.join(keep, name), { recursive: true });
  return fs.realpathSync(path.join(keep, name));
};
const home = spot("home", "shark-stage-"), work = spot("work", "shark-work-"), again = fs.existsSync(path.join(home, "state.json"));
const NOW = Date.now(), MIN = 60000, H = 60 * MIN, D = 24 * H;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---------- 账号 ----------
const E5: Effort[] = ["low", "medium", "high", "xhigh", "max"], E4: Effort[] = ["low", "medium", "high", "xhigh"], E3: Effort[] = ["low", "medium", "high"];
const mod = (id: string, name: string, efforts?: Effort[], ctx = 200000): Model => ({ id, name, ctx, ...(efforts ? { efforts } : {}) });
const sub = (id: Member["harness"], name: string, plan: string, models: Model[], more: Partial<Member> = {}): Member => ({ id, kind: "sub", base: id, name, plan, harness: id, models, state: "ready", ...more });
const members: Member[] = [
  sub("claude", "Claude", "Max", [{...mod("claude-opus-5-5", "Opus 5.5", E5),fast:"fast"}, mod("claude-sonnet-5-5", "Sonnet 5.5", E5), mod("claude-haiku-5-5", "Haiku 5.5", E5), {...mod("claude-fable-5-2", "Fable 5.2", E5),fast:"fast"}], { wins: [{ name: "5h", left: 62, reset: NOW + 2.4 * H }, { name: "week", left: 41, reset: NOW + 3 * D }] }),
  sub("codex", "Codex", "ChatGPT Pro", [{...mod("gpt-6.3-astra", "GPT-6.3 Astra", ["low", "medium", "high", "xhigh", "max", "ultra", "persistent"], 400000),fast:"fast"}, mod("gpt-6.1-sol", "GPT-6.1 Sol", E4, 400000)], { wins: [{ name: "5h", left: 88, reset: NOW + 4 * H }, { name: "week", left: 73, reset: NOW + 5 * D }] }),
  sub("gemini", "Antigravity", "Google AI Pro", [mod("gemini-4-neon", "Gemini 4 Neon", E3, 1000000), mod("gemini-4-argon", "Gemini 4 Argon", E3, 1000000)], { base: "antigravity", wins: [{ name: "5h", left: 95, reset: NOW + 3 * H }], note: "项目里的文件它会直接改，不来问" }),
  sub("grok", "Grok", "SuperGrok", [mod("grok-4.7", "Grok 4.7", E3, 256000)], { wins: [{ name: "2h", left: 100, reset: NOW + 1.2 * H }, { name: "week", left: 8, reset: NOW + 4 * D }] }),
  sub("opencode", "OpenCode", "Go", [mod("deepseek-v4.1-flash", "DeepSeek V4.1 Flash"), mod("glm-5.1", "GLM 5.1")], { wins: [{ name: "week", left: 3, reset: NOW + 1.6 * D }, { name: "month", left: 22, reset: NOW + 12 * D }], spent: NOW + 1.6 * D }),
  sub("kimi", "Kimi", "Allegretto", [mod("kimi-k3", "Kimi K3")], { quota: { via: "web", need: true } }),
  sub("workbuddy", "WorkBuddy", "", [mod("workbuddy-auto", "WorkBuddy Auto")], {}),
  sub("zcode", "ZCode", "GLM Coding Plan", [mod("glm-5.1", "GLM 5.1")], { wins: [{ name: "5h", left: 64, reset: NOW + 2 * H }, { name: "week", left: 37, reset: NOW + 3 * D }, { name: "month", left: 81, reset: NOW + 19 * D }], quota: { via: "cli", at: NOW - 2 * MIN } }),
  sub("qwen", "千问", "", [], { state: "missing" }),
  sub("minimax", "MiniMax", "Coding Plan", [mod("minimax-m3", "MiniMax M3")], { wins: [{ name: "5h", left: 71, reset: NOW + 1 * H }, { name: "week", left: 54, reset: NOW + 4 * D }], quota: { via: "web", at: NOW - 10 * MIN } }),
  { id: "api-deepsee", kind: "api", base: "deepseek", name: "DeepSeek", plan: "DeepSeek", harness: "opencode", models: [mod("deepseek-chat", "deepseek-chat"), mod("deepseek-reasoner", "deepseek-reasoner")], state: "ready", money: { left: 36.42, unit: "¥", at: NOW } },
  { id: "api-anthropic", kind: "api", base: "anthropic", name: "Anthropic", plan: "Anthropic", harness: "claude", models: [mod("claude-sonnet-5-5", "Sonnet 5.5")], state: "ready", quota: { via: "web", need: true } },
  { id: "api-xai", kind: "api", base: "xai", name: "xAI", plan: "xAI", harness: "opencode", models: [mod("grok-4.7", "Grok 4.7")], state: "ready", quota: { via: "web", need: true, page: "https://console.x.ai" } },
  { id: "api-zhipu", kind: "api", base: "zhipu", name: "智谱", plan: "智谱", harness: "opencode", models: [mod("glm-5.1", "GLM 5.1")], state: "ready", quota: { page: "https://open.bigmodel.cn/usercenter/finance" } },
  { id: "api-gateway", kind: "api", base: "custom", name: "公司网关", plan: "gateway.example.com", harness: "opencode", models: [mod("team-chat", "team-chat")], state: "ready", quota: { none: true } },
  { id: "ag-copywrit", kind: "agent", base: "claude", name: "改文案的", harness: "claude", models: [mod("claude-haiku-5-5", "Haiku 5.5", E5)], state: "ready", agent: { of: "claude", model: "claude-haiku-5-5", effort: "medium", job: "只改界面上的字：短、准、像人说的话，不改代码逻辑", call: true } },
];
// --fresh 只保留订阅账号，避免新手引导被演示历史、接口和技能占满。
if (fresh) {
  const subs = members.filter((m) => m.kind === "sub");
  members.splice(0, members.length, ...subs);
  for (const m of members) {
    m.state = "missing";
    m.cli = { has: false };
    m.app = { has: false };
    delete m.wins;
    delete m.quota;
  }
}
for (const m of members) {
  if (m.kind === "api") m.harnesses = choices(m.base);
  if (m.kind !== "sub") continue;
  m.cli = m.state === "missing" ? { has: false } : { has: true, version: "2.1.3" };
  if (m.id === "claude") m.cli.bundled = true;
  if (m.id === "codex") m.cli.latest = NOW;
  m.app = ["grok", "qwen", "minimax", "zcode"].includes(m.id) ? { has: false } : { has: true, version: "3.1.0" };
}
const accounts = (changed: () => void) => {
  const bench = () => [{ id: "bench-1", name: "Google Stitch" }, { id: "bench-2", name: "OpenAI" }].filter((x) => !members.some((m) => m.name === x.name));
  const find = (who: string) => members.find(m => m.id === who)!;
  const choose = (list: Harness[], requested?: Harness) => {
    const h = requested ?? list.find(h => find(h).cli?.has);
    if (!h || !list.includes(h) || !find(h).cli?.has) throw new Error(t("该命令行不支持所选接口"));
    return h;
  };
  const failedFreshInstall = new Set<string>();
  const queue = new Queue(async ({ who, form, step }, signal, progress) => {
    const m = find(who);
    if (step === "login") progress(t("请在浏览器中登录"), "https://example.invalid/login", "DEMO-1234");
    else progress(t("正在安装"));
    await new Promise<void>(resolve => {
      const timer = setTimeout(resolve, 2500);
      signal.addEventListener("abort", () => { clearTimeout(timer); resolve(); }, { once: true });
    });
    signal.throwIfAborted();
    if (step === "login") {
      if (form === "app") return t("请在桌面应用中登录");
      m.state = "ready";
      m.wins = [{ name: "5h", left: 100 }];
      return t("已登录");
    }
    // Codex 首次安装故意失败，方便验证引导里的重试反馈。失败只发生一次。
    if (fresh && step === "install" && form === "cli" && who === "codex" && !failedFreshInstall.has(who)) {
      failedFreshInstall.add(who);
      throw new SetupError("下载命令行失败，请检查网络后重试");
    }
    const old = m[form]?.version;
    m[form] = { has: true, version: "2.1.9" };
    if (form === "cli" && m.state === "missing") m.state = "login";
    return old ? old + " → 2.1.9" : t("已安装");
  }, changed);
  return {
    setups: () => queue.list(),
    // 演示里没有外壳，也就没有「登录官网读到的数」；后台每十分钟会问一次有哪些站点要重读
    web: () => undefined, webSites: () => [],
    setup: (a: Calls["tool.setup"][0]) => queue.add(a),
    stopTool: (who: string) => queue.stop(who),
    open: async (who: string) => { if (!find(who)?.app?.has) throw new Error(t("尚未安装桌面应用")); },
    setApi: ({ id, harness }: Calls["api.set"][0]) => {
      const m = find(id);
      m.harness = choose(m.harnesses!, harness);
      changed();
    },
    bench, importBench: async (ids: string[]) => {
      const items = bench().filter((x) => ids.includes(x.id));
      await wait(1300);
      for (const x of items) {
        const tool = x.id === "bench-1";
        members.push({ ...x, kind: "api", base: tool ? "stitch" : "openai", harness: tool ? "gemini" : "codex", tool, models: tool ? [] : [mod("m-1", "m-1")], state: "ready" });
      }
      changed(); return { added: items.length, skipped: [] };
    },
    members: () => members, vendors, town: () => [{ id: "t1", name: demoText("硅基流动") }, { id: "t2", name: "OpenRouter" }],
    // 演示里的「Mac 实用工作台」：三条假的，点导入后第三条当成用户没点允许
    bench: () => [{ id: "b1", name: "Claude" }, { id: "b2", name: "Gemini" }, { id: "b3", name: demoText("Google · Stitch（仅生图）") }],
    importBench: async () => { await new Promise((r) => setTimeout(r, 1500)); return { added: 2, skipped: [demoText("Google · Stitch（仅生图）")] }; },
    check: async () => undefined,
    login: (who: string) => queue.add({ who, form: "cli", step: "login" }),
    addApi: async (a: Calls["api.add"][0]) => {
      await wait(900);
      if (a.key === "bad") throw new Error(t("密钥验证未通过，请更换后重试"));
      const tool = vendors().find((v) => v.id === a.vendor && v.tool);
      if (tool) {
        const id = randomUUID();
        members.push({ id, kind: "api", base: tool.id, name: tool.name, tool: true, harness: "gemini", models: [], state: "ready" });
        changed(); return { id };
      }
      const c = channel(a);
      const harnesses = choices(c.preset, c.protocol);
      members.push({
        id: c.id, kind: "api", base: a.vendor, name: c.name, plan: vendors().find(v => v.id === a.vendor)?.name,
        // 和真后台一样：还没装能跑它的命令行，也先收下，写明缺什么。
        ...(harnesses.some((h) => find(h).cli?.has) ? { harness: choose(harnesses, c.harness), state: "ready" as const } : { harness: harnesses[0]!, state: "missing" as const, why: needCli(c) }), harnesses, models: [mod("m-1", "m-1")]
      });
      changed();
      return { id: c.id };
    },
    dropApi: (id: string) => void members.splice(members.findIndex((m) => m.id === id), 1), importTown: () => undefined,
    addAgent: (a: { name: string; of: string; model: string; effort: Effort; job: string }) => { const id = `ag-${Date.now()}`, b = members.find((m) => m.id === a.of)!; members.push({ id, kind: "agent", base: b.base, name: a.name, harness: b.harness, models: b.models.filter((m) => m.id === a.model), state: "ready", agent: { ...a, call: true } }); return { id }; },
    setAgent: (a: { id: string } & Record<string, unknown>) => { const m = members.find((x) => x.id === a.id)!; if (typeof a.name === "string") m.name = a.name; Object.assign(m.agent!, a); },
    dropAgent: (id: string) => void members.splice(members.findIndex((m) => m.id === id), 1),
    launch: async (id: string, model?: string) => ({ harness: members.find((m) => m.id === id)!.harness, bin: "/usr/bin/false", env: {}, ...(model ? { model } : {}), close() { /* 没开什么 */ } }),
    spent: () => undefined, left: (id: string) => { const m = members.find((x) => x.id === id); return (m?.spent ?? 0) > Date.now() ? 0 : m?.wins ? Math.min(...m.wins.map((w) => w.left)) : null; }, stop: () => queue.stop(),
  } as unknown as Accounts;
};

// ---------- 假引擎：照着角色说几句、做几步 ----------
const STEPS: [Verb, string][] = [["read", "src/home/WeekCard.tsx"], ["search", "forecast"], ["think", "卡片放几天合适"], ["edit", "src/home/WeekCard.tsx"], ["run", "npm test -- WeekCard"], ["edit", "src/home/week.css"], ["web", "open-meteo.com/en/docs"], ["run", "npm run typecheck"]];
const SAY = "看过了，首页现在只有当天的天气。\n\n我打算这样分：\n\n1. **卡片**：新组件 `WeekCard`，横向七格\n2. **数据**：接口多取六天，失败时退回当天\n3. **窄屏**：两行，不横向滚动\n\n| 谁 | 做什么 | 改哪里 |\n|---|---|---|\n| Codex | 写组件和样式 | `src/home/` |\n| Gemini | 接数据、补测试 | `src/api/` |\n\n```ts\nexport interface Day { date: string; high: number; low: number }\n```\n\n想先看旧版，在终端里跑这一条：\n\n```bash\ncd web && npm run preview -- --host 127.0.0.1 --port 4173 --strictPort --open /home\n```\n\n做完我会自己看一遍再告诉你。";
const STRUCTURE_SAY = "我看过这个项目了。\n\n- `app/src/` 是桌面端界面，原生 TypeScript 和 Canvas 负责窗口内容\n- `hub/src/` 是后台，管理项目、对话、账号和各家命令行\n- `shared/` 放前后端共用的协议和类型\n- `phone/src/` 是手机遥控网页，`shell/` 是 Electron 外壳\n\n入口从 `app/src/main.ts` 开始，后台由 `hub/src/server.ts` 提供本机服务。";
const thoughts = () => [t("先看首页现有的天气组件。"), t("对照接口字段，确认七天预报的数据来源。"), t("再检查窄屏布局和断网时的显示。")];
const start = (o: RunOpts): Run => {
  let over = false, end!: (e: RunEnd) => void; const done = new Promise<RunEnd>((r) => { end = (e) => { over = true; r(e); }; }), chief = o.tools.some((x) => x.name === "dispatch");
  let t: Tokens = { in: 900, read: 6200, write: 2400, out: 60 }, used = 7000 + Math.random() * 9000;
  const failed = () => {
    if (over) return;
    console.error("演示回合异常中断");
    end({ ok: false, why: "error" });
  };
  const type = async (s: string) => { for (let i = 0; i < s.length && !over; i++) { o.on.text(s.slice(i, i + 1)); await wait(22); } if (!over) o.on.pause(); };
  const steps = async (n: number, from = 0) => { for (let i = 0; i < n && !over; i++) { const [v, w] = STEPS[(from + i) % STEPS.length]!, id = `${Math.random()}`, what = demoText(w); o.on.step(id, v, what, v === "edit" ? path.join(o.cwd, w) : undefined); await wait(650 + Math.random() * 300); if (over) return; o.on.stepEnd(id, v !== "web", v === "run" ? "Test Files  1 passed (1)\n     Tests  6 passed (6)" : ""); used += 900; t = { in: t.in + 120, read: t.read + used, write: t.write + 900, out: t.out + 160 }; o.on.tokens(t); o.on.context(used, 200000); } };
  const progress = async () => {
    const id = randomUUID();
    o.on.step(id, "think", demoText(STEPS[2]![1]));
    await wait(2600); if (over) return;
    o.on.stepEnd(id, true, thoughts().join("\n"));
    await steps(6, 3);
  };
  void (async () => {
    o.on.session(o.session ?? `native-${Date.now()}`); await wait(700); if (over) return;
    if (chief && o.prompt.includes("<results>")) { await steps(1, 4); await type(demoText("两份都看过了，测试也跑了：首页能看七天，窄屏是两行，断网时退回当天。\n\n没做的：下雨概率，接口里有，要加说一声。")); return end({ ok: true }); }
    if (chief && /(问我|ask me)/i.test(o.prompt)) { await type(demoText("有个地方要你定。")); if (over) return; await o.on.call("ask_user", localize({ question: "七天的卡片放在哪儿", options: [{ title: "首页最上面", why: "一打开就看到，当天的往下挪", best: true }, { title: "当天天气下面", why: "不动现在的布局" }, { title: "单独一页", why: "首页放一个入口" }] })); return end({ ok: true }); }
    if (chief) {
      await progress(); if (over) return; await type(demoText(/介绍这个项目的结构|project structure/i.test(o.prompt) ? STRUCTURE_SAY : SAY));
      if (over) return;
      await o.on.call("dispatch", localize({ jobs: [{ lane: "build", title: "写七天天气卡片", task: "在 src/home/WeekCard.tsx 新建组件，横向七格，每格日期、图标、最高最低温。\n样式写进 src/home/week.css，不动别的文件。\n做完跑 npm test -- WeekCard。", writes: ["src/home"] }, { lane: "search", title: "查接口一次最多给几天", task: "查 open-meteo 的 forecast 接口一次最多给几天、要不要密钥，给出处。", writes: [] }, { lane: "small", title: "把「明日」改成「明天」", task: "全项目界面文字里的「明日」改成「明天」。", writes: ["src/text"] }, { lane: "review", title: "挑一挑七天卡片的设计", task: "看 docs 里的设计，挑出会让人看不懂的地方。只看不改。", writes: [] }] }));
      await type(demoText("分好了，几件同时做，交回来我再看。")); return end({ ok: true });
    }
    // DRY=1：查接口那一件做到一半额度用完，看「等恢复还是改派」那一屏
    if (process.env.DRY && /查接口|interface/i.test(o.prompt) && !o.session) { await steps(2); members.find((m) => m.id === "gemini")!.wins = [{ name: "5h", left: 0, reset: Date.now() + 140 * MIN }]; return end({ ok: false, why: "quota", error: demoText("额度已用尽") }); }
    const slow = /卡片|card/i.test(o.prompt);
    if (slow) { await steps(2); if (over) return; const a = await o.on.ask(localize({ kind: "run", title: "npm install date-fns", detail: "npm install date-fns --save", why: "算星期几要用，项目里还没有日期库" })); if (!a.ok) await type(`${demoText("好，不装。")}${a.say ?? ""}`); }
    await progress(); await type(demoText("做完了。WeekCard 横向七格，窄屏两行；测试 6 个都过。\n\n没动接口，数据还是写死的示例。")); end({ ok: true });
  })().catch(failed);
  return { done, say: (s, id) => { if (over) return false; setTimeout(() => { if (!over) { o.on.heard(id); void type(`收到：${s.slice(0, 20)}`).catch(failed); } }, 900); return true; }, stop: () => end({ ok: false, stopped: true, why: "you" }) };
};

// ---------- 编一点历史 ----------
const save = (f: string, v: unknown) => { const p = path.join(home, f); if (again && fs.existsSync(p)) return; fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, JSON.stringify(v)); };
let n = 0; const id = (p: string) => `${p}-${String(++n).padStart(6, "0")}`;
const tok = (k: number): Tokens => ({ in: k * 60, read: k * 780, write: k * 120, out: k * 40 });
const day = (b: number) => { const d = new Date(NOW - b * D); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
interface J { who: string; title: string; a: number; b: number; model?: string; effort?: Effort; result?: string; cut?: Why; ses?: number; pair?: string; steps?: number }
interface T { title: string; at: number; mins: number; ask: string; say: string; effort?: Effort; jobs?: J[]; from?: string; mode?: "solo"; boss?: string; gone?: "archived" | "deleted"; cut?: Why; more?: { at: number; text: string; reply: string }[]; marks?: Mark[]; used?: number; leads?: { at: number; who: string; model?: string; effort?: Effort }[]; lanes?: Lane[] }
function talk(p: Project, x: T): Talk {
  const me = id("t"), at = NOW - x.at, end = at + x.mins * MIN, ses: Ses[] = [], items: Item[] = [];
  const firstModel = (who: string) => members.find((m) => m.id === who)!.models[0]!.id;
  const leads: Lead[] = (x.leads ?? []).map((l) => ({ at: at + l.at * x.mins * MIN, who: l.who, model: l.model ?? firstModel(l.who), effort: l.effort ?? "high" }));
  const tail = leads.at(-1), boss = tail?.who ?? x.boss ?? p.boss, model = tail?.model ?? firstModel(boss), effort = tail?.effort ?? x.effort ?? "high";
  const leadAt = (ms: number) => (leads.findLast((l) => l.at <= ms) ?? leads[0])?.who ?? boss;
  const jobs = (x.jobs ?? []).map((j): Job => {
    const num = j.ses ?? 1; let s = ses.find((y) => y.who === j.who && y.n === num);
    if (!s) ses.push((s = { id: id("s"), who: j.who, n: num, model: j.model ?? firstModel(j.who), effort: j.effort ?? "medium", used: 24000 + Math.random() * 60000, cap: 170000, at: end }));
    const job: Job = { id: id("j"), ses: s.id, who: j.who, lane: "build", title: j.title, state: "done", task: `${j.title}。\n只改 src 里相关的文件，做完跑一遍测试。`, result: j.result ?? "做完了，测试都过。", steps: j.steps ?? 9, files: ["src/home/WeekCard.tsx"], from: at + j.a * x.mins * MIN, to: at + j.b * x.mins * MIN, tokens: tok(40), ...(j.cut ? { cut: j.cut } : {}), ...(j.pair ? { pair: j.pair } : {}) };
    job.trail = lively(job.to! - job.from, n);
    const line: Item[] = [{ id: id("i"), at: job.from, t: "say", text: job.task, by: leadAt(job.from) }, { id: id("i"), at: job.from + 2000, t: "steps", list: STEPS.slice(0, 6).map(([verb, what], i): Step => ({ id: `${i}`, at: job.from + i * 9000, verb, what, ok: true, ...(verb === "run" ? { out: "Tests  6 passed (6)" } : {}) })) }, j.cut ? { id: id("i"), at: job.to!, t: "cut", why: j.cut, text: "" } : { id: id("i"), at: job.to!, t: "say", text: job.result! }];
    save(`threads/${s.id}.json`, [...(fs.existsSync(path.join(home, `threads/${s.id}.json`)) ? JSON.parse(fs.readFileSync(path.join(home, `threads/${s.id}.json`), "utf8")) : []), ...line]); return job;
  });
  items.push({ id: id("i"), at, t: "me", text: x.ask });
  if (!x.from) items.push({ id: id("i"), at: at + 500, t: "note", note: { k: "bring", notes: 2, files: 1 } });
  items.push({ id: id("i"), at: at + 3000, t: "steps", list: STEPS.slice(0, 3).map(([verb, what], i): Step => ({ id: `${i}`, at: at + i * 4000, verb, what, ok: true })) });
  if (jobs.length) items.push({ id: id("i"), at: at + 20000, t: "say", text: "拆成几件，分头做。" }, { id: id("i"), at: at + 21000, t: "team", jobs: jobs.map((j) => j.id) });
  if (x.cut) items.push({ id: id("i"), at: end, t: "cut", why: x.cut, text: "" }); else items.push({ id: id("i"), at: end - 4000, t: "say", text: x.say }, { id: id("i"), at: end, t: "end", ms: x.mins * MIN, jobs: jobs.length, files: 3 });
  // 换总控的地方，对话里也留一行，和真后台写的一样
  leads.slice(1).forEach((l, i) => items.push({ id: id("i"), at: l.at, t: "note", note: { k: "lead", from: leads[i]!.who, to: l.who, model: l.model, effort: l.effort } }));
  items.sort((m, n) => m.at - n.at);
  const rounds = [{ from: at, to: end }], marks: Mark[] = [{ at, kind: "say", who: "me", text: x.ask.slice(0, 80) }, ...(x.marks ?? []).map((m) => ({ ...m, at: at + m.at * x.mins * MIN })), ...(x.cut ? [{ at: end, kind: "cut" as const, who: boss, text: "", why: x.cut }] : [])]; let last = end;
  for (const m of x.more ?? []) { const a = end + m.at * MIN, b = a + 3 * MIN; items.push({ id: id("i"), at: a, t: "me", text: m.text }, { id: id("i"), at: b - 1000, t: "say", text: m.reply }, { id: id("i"), at: b, t: "end", ms: 3 * MIN, jobs: 0, files: 1 }); rounds.push({ from: a, to: b }); marks.push({ at: a, kind: "say", who: "me", text: m.text }); last = b; }
  const tokens: Record<string, Tokens> = {}; for (const l of leads.length ? leads : [{ who: boss }]) tokens[l.who] = tok(60 + x.mins); for (const j of jobs) tokens[j.who] = tok(30 + j.title.length * 4);
  const t: Talk = { id: me, project: p.id, title: x.title, mode: x.mode ?? "split", boss, model, effort, perm: "ask", ...(leads.length ? { leads } : {}), ...(x.lanes ? { lanes: x.lanes } : {}), ...(x.from ? { from: { id: x.from, at: at - 60000 } } : {}), ...(x.gone ? { gone: x.gone } : {}), state: "done", at, touched: last, ses, jobs, marks, rounds, used: x.used ?? 30000 + x.mins * 1500, cap: 170000, tokens, end: x.say.slice(0, 120) };
  save(`talks/${me}.json`, { talk: t, back: { boss: { who: boss, model: t.model, id: randomUUID() }, ses: {}, queue: [], inbox: [], round: at } }); save(`threads/${me}.json`, items); return t;
}
const proj = (name: string, dir: string, boss: string, desc: string, more: Partial<Project> = {}): Project => { const p = path.join(work, dir), display = path.join("/tmp/shoal-demo", dir); fs.mkdirSync(path.join(p, "docs"), { recursive: true }); fs.mkdirSync(path.join(display, "docs"), { recursive: true }); fs.writeFileSync(path.join(p, "README.md"), `# ${name}\n`); fs.writeFileSync(path.join(display, "README.md"), `# ${name}\n`); return { id: id("p"), name, path: display, desc, boss, at: NOW - 20 * D, memo: [], keep: true, spend: {}, ...more }; };
const projects: Project[] = [];
// 演示用「正在跑」覆盖层：磁盘上存成 done 防止后台启动时标成应用退出，经代理转发给界面时还原为 work。
const liveOverlay = new Map<string, Set<string>>();
const beating: { sid: string; job: Job; until: number }[] = [];
/** 编一段动静：一阵忙一阵停，每件的节奏不一样，长的活停得也长。 */
function lively(ms: number, seed: number): Trail | undefined {
  const all = ms / 1000, big = Math.max(1, all / 110); let t: Trail | undefined;
  for (let i = 0, s = 0; s < all; i++) {
    for (const end = s + (3 + ((seed * 7 + i * 13) % 17)) * big; s < Math.min(end, all); s += 1) t = trace(t, s * 1000);
    s += ((seed * 5 + i * 11) % 12) * big;
  }
  return trace(t, ms - 1);
}
if (!empty && !fresh) {
  const a = proj("天气小站", "weather", "claude", "给自己看的天气网页，首页要一眼看懂", { pinned: true }), b = proj("GEO 内容", "geo", "codex", "每周三篇，写给搜索引擎和 AI 看的文章"), c = proj("读书笔记", "notes", "gemini", ""), d = proj("旧官网", "old-site", "claude", "已经下线", { quiet: true });
  for (let i = 0; i < 20; i++) { a.spend[day(i)] = Math.round(90000 + Math.abs(Math.sin(i * 1.7)) * 420000); if (i % 2) b.spend[day(i)] = Math.round(40000 + Math.abs(Math.cos(i)) * 160000); }
  projects.push(a, b, c, d);
  // 后台默认的分工表（这个演示账号池里能排上的那几家），只改 build 类的首选给「首页布局重排」用
  const defaultLanes: Lane[] = [
    { id: "small", name: "简单改动", hint: "调整文案、批量重命名", how: "auto", team: [{ who: "opencode" }], spare: [{ who: "claude", model: "claude-haiku-5-5" }, { who: "codex" }, { who: "gemini" }] },
    { id: "build", name: "实现功能", hint: "编写代码、补充测试", how: "auto", team: [{ who: "codex" }, { who: "claude", model: "claude-sonnet-5-5" }], spare: [{ who: "gemini" }, { who: "opencode" }, { who: "kimi" }] },
    { id: "search", name: "调研搜索", hint: "阅读代码、检索资料", how: "auto", team: [{ who: "gemini" }], spare: [{ who: "claude", model: "claude-sonnet-5-5" }, { who: "kimi" }, { who: "codex" }] },
    { id: "review", name: "审查找茬", hint: "审查方案与代码问题", how: "all", team: [{ who: "grok" }, { who: "codex" }], spare: [{ who: "gemini" }, { who: "claude", model: "claude-opus-5-5" }] },
    { id: "art", name: "画面美术", hint: "界面、动效、图像生成", how: "auto", team: [{ who: "gemini" }], spare: [{ who: "claude", model: "claude-opus-5-5" }, { who: "codex" }] },
    { id: "hard", name: "难题架构", hint: "复杂或不确定性高的任务", how: "auto", team: [{ who: "claude", model: "claude-opus-5-5" }], spare: [{ who: "codex" }, { who: "gemini" }] },
  ];
  const ownLanes: Lane[] = defaultLanes.map((l) => l.id === "build" ? { ...l, team: [{ who: "claude", model: "claude-sonnet-5-5", effort: "high" }] } : l);
  const base = talk(a, { title: "首页布局重排", at: 3 * D, mins: 42, ask: "首页太挤了，重新排一下，先看重点", say: "重排好了：当天的温度放最大，其余收成一行。\n\n- 手机上单列\n- 深色模式也看过", lanes: ownLanes, jobs: [{ who: "codex", title: "重写首页网格", a: 0.1, b: 0.5, effort: "high" }, { who: "gemini", title: "找三个做得好的天气首页", a: 0.1, b: 0.32, effort: "low" }, { who: "claude", title: "补深色模式", a: 0.55, b: 0.8, model: "claude-sonnet-5-5" }, { who: "grok", title: "挑毛病", a: 0.6, b: 0.86, pair: "x1" }, { who: "gemini", title: "挑毛病", a: 0.6, b: 0.78, pair: "x1", ses: 2, effort: "high" }], marks: [{ at: 0.4, kind: "ask", who: "codex", text: "npm install clsx", reply: "允许一次" }], more: [{ at: 120, text: "字再大一点", reply: "标题从 32 调到 40，其余不变。" }] });
  // U5 演示对话 1：完整覆盖 older、做完的步骤（含长思考引文与一步失败）、中间已中断、compact、派活一组（含 ext 与三种状态）。
  {
    const tid = id("t"), at = NOW - 18 * MIN, r2 = NOW - 6 * MIN;
    const sCodex: Ses = { id: id("s"), who: "codex", n: 1, model: "gpt-6.3-astra", effort: "high", used: 42000, cap: 400000, at: r2 + 133000, ext: true };
    const sGemini: Ses = { id: id("s"), who: "gemini", n: 1, model: "gemini-4-neon", effort: "medium", used: 28000, cap: 1000000, at: NOW, ext: true };
    const sGrok: Ses = { id: id("s"), who: "grok", n: 1, model: "grok-4.7", effort: "medium", used: 19000, cap: 256000, at: NOW - 3 * MIN };
    const jCodex: Job = { id: id("j"), ses: sCodex.id, who: "codex", lane: "build", title: "重写七天预报组件与单元测试", state: "done", task: "重写 src/home/WeekCard.tsx，支持七天横向网格与窄屏两行排布，并补齐单元测试。", result: "WeekCard 已改为横向七格并补齐窄屏两行布局，6 项测试全部通过。", steps: 8, files: ["src/home/WeekCard.tsx", "src/home/week.css"], from: r2 + 20000, to: r2 + 153000, tokens: tok(54), ext: "cli" };
    const jGemini: Job = { id: id("j"), ses: sGemini.id, who: "gemini", lane: "search", title: "核对多天预报接口字段与限流", state: "done", task: "核对 open-meteo 七天预报字段、降水量单位与免费额度限流，整理成接口说明。", steps: 5, files: [], from: NOW - 83000, to: NOW, tokens: tok(31), ext: "agent" };
    const jGrok: Job = { id: id("j"), ses: sGrok.id, who: "grok", lane: "review", title: "审查窄屏排布与断网兜底", state: "done", task: "检查 WeekCard 在 375px 窄屏与离线缓存回退下的边界问题，只看不改。", steps: 4, files: [], from: r2 + 24000, to: r2 + 118000, cut: "quota", tokens: tok(18) };
    const longThought = [
      "先梳理首页现有结构：目前主卡片只展示当天温度和体感，七天数据还没接进来。",
      "旧接口在高峰期偶发超时，需要同时确认备选数据源的字段和限流。",
      "窄屏下横向七列会挤成一团，应该在 640px 以下折成两行排布。",
      "样式层保持克制，不加阴影和多余边框，靠字号层级和细线区分主次。",
      "先读 WeekCard 和 forecast 接口，确认状态管理和缓存落点。",
      "单测要覆盖空数据和超时回退，防止首页在弱网下白屏。",
      "改完后先跑一遍类型检查与单元测试，有失败当场定位修掉。",
      "主框架定稳后，把组件细化、接口核对和窄屏审查三件事并行派出去。",
    ].join("\n");
    const doneSteps: Step[] = [
      { id: id("st"), at: at + 2000, verb: "think", what: "梳理七天预报重构方案", ok: true, out: longThought },
      { id: id("st"), at: at + 5000, verb: "read", what: "src/home/WeekCard.tsx", ok: true },
      { id: id("st"), at: at + 7000, verb: "read", what: "src/api/forecast.ts", ok: true },
      { id: id("st"), at: at + 9000, verb: "read", what: "src/home/week.css", ok: true },
      { id: id("st"), at: at + 11000, verb: "search", what: "forecast", ok: true },
      { id: id("st"), at: at + 15000, verb: "edit", what: "src/home/WeekCard.tsx", ok: true },
      { id: id("st"), at: at + 18000, verb: "edit", what: "src/home/week.css", ok: true },
      { id: id("st"), at: at + 21000, verb: "run", what: "npm run typecheck", ok: true, out: "tsc: 0 errors" },
      { id: id("st"), at: at + 24000, verb: "run", what: "npm test -- WeekCard", ok: false, out: "FAIL src/home/WeekCard.test.tsx\nExpected 7 day cells, received 5" },
      { id: id("st"), at: at + 29000, verb: "run", what: "npm test -- WeekCard", ok: true, out: "Test Files  1 passed (1)\n     Tests  6 passed (6)" },
    ];
    const items: Item[] = [
      { id: id("i"), at: at - 1000, t: "note", note: { k: "older", n: 18 } },
      { id: id("i"), at, t: "me", text: "把首页的七天预报卡片和接口一起重构一下，顺便检查断网和窄屏表现。" },
      { id: id("i"), at: at + 1500, t: "steps", list: doneSteps },
      { id: id("i"), at: at + 35000, t: "say", text: "先把首页卡片的骨架改好了，准备继续接七天接口并补测试。" },
      { id: id("i"), at: at + 42000, t: "cut", why: "you", text: "" },
      { id: id("i"), at: r2 - 60000, t: "note", note: { k: "compact", before: 168000 } },
      { id: id("i"), at: r2, t: "me", text: "接着做吧，把组件、接口调研和窄屏审查分出去并行跑。" },
      { id: id("i"), at: r2 + 8000, t: "say", text: "好，我把三件事拆开并行推进：Codex 负责组件与单测，Antigravity 核对接口字段与限流，Grok 审查窄屏排布与断网兜底。" },
      { id: id("i"), at: r2 + 12000, t: "team", jobs: [jCodex.id, jGemini.id, jGrok.id] },
    ];
    save(`threads/${sCodex.id}.json`, [
      { id: id("i"), at: jCodex.from, t: "say", text: jCodex.task, by: "claude" },
      { id: id("i"), at: jCodex.from + 3000, t: "steps", list: [
        { id: id("st"), at: jCodex.from + 4000, verb: "think", what: "确定网格断点与卡片结构", ok: true, out: "桌面端用 7 列等宽网格；640px 以下改成两行，第一行 4 天、第二行 3 天，避免横向滚动条。" },
        { id: id("st"), at: jCodex.from + 9000, verb: "read", what: "src/home/WeekCard.tsx", ok: true },
        { id: id("st"), at: jCodex.from + 15000, verb: "edit", what: "src/home/WeekCard.tsx", ok: true },
        { id: id("st"), at: jCodex.from + 22000, verb: "edit", what: "src/home/week.css", ok: true },
        { id: id("st"), at: jCodex.from + 28000, verb: "run", what: "npm test -- WeekCard", ok: true, out: "Test Files  1 passed (1)\n     Tests  6 passed (6)" },
      ] },
      { id: id("i"), at: jCodex.to!, t: "say", text: "已完成 `WeekCard` 七天横向网格重构：\n\n- 桌面端 7 列等宽，窄屏（`< 640px`）自动折成两行\n- 补齐 6 项单元测试，覆盖空数据与断网回退" },
      { id: id("i"), at: jCodex.to! + 500, t: "end", ms: 133000, jobs: 0, files: 2 },
    ]);
    save(`threads/${sGemini.id}.json`, [
      { id: id("i"), at: jGemini.from, t: "say", text: jGemini.task, by: "claude" },
      { id: id("i"), at: jGemini.from + 3000, t: "steps", list: [
        { id: id("st"), at: jGemini.from + 4000, verb: "web", what: "open-meteo.com/en/docs", ok: true },
        { id: id("st"), at: jGemini.from + 12000, verb: "read", what: "src/api/forecast.ts", ok: true },
        { id: id("st"), at: jGemini.from + 18000, verb: "think", what: "核对降水概率与时区参数" },
      ] },
    ]);
    save(`threads/${sGrok.id}.json`, [
      { id: id("i"), at: jGrok.from, t: "say", text: jGrok.task, by: "claude" },
      { id: id("i"), at: jGrok.from + 3000, t: "steps", list: [{ id: id("st"), at: jGrok.from + 5000, verb: "read", what: "src/home/week.css", ok: true }] },
      { id: id("i"), at: jGrok.to!, t: "cut", why: "quota", text: "" },
    ]);
    const tObj: Talk = {
      id: tid, project: a.id, title: "重构七天预报卡片与接口", mode: "split", boss: "claude", model: "claude-opus-5-5", effort: "high", perm: "ask",
      adopted: true, state: "done", at, touched: NOW - 15000, ses: [sCodex, sGemini, sGrok], jobs: [jCodex, jGemini, jGrok],
      marks: [{ at, kind: "say", who: "me", text: "把首页的七天预报卡片和接口一起重构一下" }, { at: at + 42000, kind: "cut", who: "claude", text: "", why: "you" }, { at: r2, kind: "say", who: "me", text: "接着做吧，把组件、接口调研和窄屏审查分出去并行跑。" }],
      rounds: [{ from: at, to: at + 42000 }, { from: r2, to: NOW - 15000 }], used: 72000, cap: 170000,
      tokens: { claude: tok(96), codex: tok(54), gemini: tok(31), grok: tok(18) },
      end: "好，我把三件事拆开并行推进。",
    };
    save(`talks/${tid}.json`, { talk: tObj, back: { boss: { who: "claude", model: tObj.model, id: randomUUID() }, ses: {}, queue: [], inbox: [], round: r2 } });
    save(`threads/${tid}.json`, items);
    liveOverlay.set(tid, new Set([jGemini.id]));
  }
  // U5 演示对话 2：正在跑、多位子 agent 同时在做（运行行展示总控图标 → 6 点虚线 → 叠放的多家图标）。
  {
    const tid = id("t"), at = NOW - 110000;
    const s1: Ses = { id: id("s"), who: "codex", n: 1, model: "gpt-6.3-astra", effort: "high", used: 22000, cap: 400000, at: NOW };
    const s2: Ses = { id: id("s"), who: "gemini", n: 1, model: "gemini-4-neon", effort: "medium", used: 18000, cap: 1000000, at: NOW };
    const j1: Job = { id: id("j"), ses: s1.id, who: "codex", lane: "build", title: "分析首屏打包体积与代码拆分", state: "done", task: "分析 dist 产物，找出首屏打包里体积最大的依赖并给出拆分建议。", steps: 4, files: [], from: NOW - 95000, to: NOW, tokens: tok(24) };
    const j2: Job = { id: id("j"), ses: s2.id, who: "gemini", lane: "search", title: "排查预报接口首屏瀑布流耗时", state: "done", task: "统计首屏请求顺序和缓存命中情况，定位最慢的两个接口。", steps: 3, files: [], from: NOW - 92000, to: NOW, tokens: tok(20) };
    // 多家、多种推理强度同时出现在池子里，覆盖滚动和折叠。
    const sessions = [s1, s2], jobs = [j1, j2];
    for (const [who, model, levels] of [["claude", "claude-sonnet-5-5", E5], ["codex", "gpt-6.1-sol", E4], ["gemini", "gemini-4-argon", E3]] as const) {
      for (const effort of levels) {
        const n = sessions.filter((s) => s.who === who).length + 1;
        const session: Ses = { ...s1, id: id("s"), who, model, effort, n };
        const title = ["检查字体加载", "检查图片缓存", "分析脚本依赖", "核对资源压缩", "检查预加载"][n - 1];
        // 错开开工、长短不一，卡片上才看得出谁先谁后、谁做得久
        const m = jobs.length, start = NOW - 95000 + (m % 5) * 4200, stop = Math.min(NOW - 4000, start + 14000 + ((m * 17) % 11) * 6100);
        const job: Job = { ...j1, id: id("j"), ses: session.id, who, title, task: title, result: "已检查", from: start, to: stop, trail: lively(stop - start, m) };
        sessions.push(session); jobs.push(job);
        save(`threads/${session.id}.json`, [{ id: id("i"), at: job.from, t: "say", text: title, by: "claude" }, { id: id("i"), at: job.to, t: "say", text: job.result }]);
      }
    }
    const items: Item[] = [
      { id: id("i"), at, t: "me", text: "首屏打开有点慢，帮我同时查一下包体积和接口耗时。" },
      { id: id("i"), at: at + 2000, t: "steps", list: [
        { id: id("st"), at: at + 3000, verb: "read", what: "package.json", ok: true },
        { id: id("st"), at: at + 6000, verb: "run", what: "npm run build", ok: true },
        { id: id("st"), at: at + 10000, verb: "think", what: "对比构建产物与请求时序", out: "主包体积偏大，同时首页挂载后串行发了三次天气接口请求。" },
      ] },
      { id: id("i"), at: at + 16000, t: "say", text: "已经拆成两路并行排查，等两边结果交回后我合在一起给你优化方案。" },
      { id: id("i"), at: at + 18000, t: "team", jobs: jobs.map((j) => j.id) },
    ];
    save(`threads/${s1.id}.json`, [{ id: id("i"), at: j1.from, t: "say", text: j1.task, by: "claude" }, { id: id("i"), at: j1.from + 2000, t: "steps", list: [{ id: id("st"), at: j1.from + 3000, verb: "read", what: "tools/build.mjs", ok: true }, { id: id("st"), at: j1.from + 7000, verb: "run", what: "ls -lh dist" }] }]);
    save(`threads/${s2.id}.json`, [{ id: id("i"), at: j2.from, t: "say", text: j2.task, by: "claude" }, { id: id("i"), at: j2.from + 2000, t: "steps", list: [{ id: id("st"), at: j2.from + 3000, verb: "read", what: "src/api/forecast.ts", ok: true }, { id: id("st"), at: j2.from + 7000, verb: "search", what: "fetch(" }] }]);
    const tObj: Talk = {
      id: tid, project: a.id, title: "排查首页首屏加载慢", mode: "split", boss: "claude", model: "claude-opus-5-5", effort: "high", perm: "ask",
      state: "done", at, touched: NOW - 5000, ses: sessions, jobs,
      marks: [{ at, kind: "say", who: "me", text: "首屏打开有点慢，帮我同时查一下包体积和接口耗时。" }],
      rounds: [{ from: NOW - 110000, to: NOW - 5000 }], used: 38000, cap: 170000,
      tokens: { claude: tok(36), codex: tok(24), gemini: tok(20) },
      end: "已经拆成两路并行排查。",
    };
    save(`talks/${tid}.json`, { talk: tObj, back: { boss: { who: "claude", model: tObj.model, id: randomUUID() }, ses: {}, queue: [], inbox: [], round: NOW - 110000 } });
    save(`threads/${tid}.json`, items);
    liveOverlay.set(tid, new Set([j1.id, j2.id]));
    // 一个一直有动静，一个中途没了声音
    j1.trail = lively(95000, 3); j2.trail = lively(38000, 5); beating.push({ sid: s1.id, job: j1, until: Infinity }, { sid: s2.id, job: j2, until: 0 });
  }
  talk(a, { title: "预报接口换一家", at: 2 * D, mins: 36, ask: "预报表总是超时，能不能换一家接口", say: "换好了：接口改成另一家，失败时退回原来的数据，缓存加上了。", jobs: [{ who: "codex", title: "查新接口的限流和字段", a: 0.05, b: 0.42, effort: "high" }, { who: "gemini", title: "对比三家天气接口", a: 0.08, b: 0.38, effort: "medium" }, { who: "claude", title: "重写预报请求和缓存", a: 0.52, b: 0.92, model: "claude-sonnet-5-5", effort: "high" }], marks: [{ at: 0.44, kind: "say", who: "me", text: "失败的时候先退回原来的数据" }] });
  talk(a, { title: "为什么不用网格自动排", at: 2.6 * D, mins: 6, from: base.id, ask: "为什么没用 grid 的 auto-fit", say: "auto-fit 在 700 到 900 之间会掉成两列半，当天那块就不居中了。" });
  talk(a, { title: "接口偶尔超时", at: 26 * H, mins: 18, ask: "有时候打开是空白，查一下", say: "", cut: "quota", jobs: [{ who: "opencode", title: "加重试和超时", a: 0.2, b: 0.98, cut: "quota", result: "" }] });
  talk(a, { title: "给图标换一套线条的", at: 7 * H, mins: 12, mode: "solo", boss: "codex", ask: "图标换成线条的", say: "换好了，一共 14 个，都是 24 的画布。" });
  talk(a, { title: "天气图标对不齐", at: 30 * H, mins: 16, boss: "codex", effort: "xhigh", ask: "晴天和多云两个图标高低不一样", say: "两个图标的基线统一了，都按 24 的画布居中。", jobs: [{ who: "claude", title: "量一遍每个图标的留白", a: 0.1, b: 0.5, model: "claude-haiku-5-5", effort: "low" }, { who: "gemini", title: "对着设计稿看一遍", a: 0.15, b: 0.7 }] });
  talk(a, { title: "试着加地图", at: 8 * D, mins: 30, gone: "archived", ask: "加个雷达图", say: "做出来了，但是太重，先没合进去。", jobs: [{ who: "gemini", title: "找轻一点的地图库", a: 0.1, b: 0.5 }] });
  talk(b, { title: "本周三篇选题", at: 5 * H, mins: 25, ask: "这周写什么", say: "三个选题都列好了，放在 docs/topics.md。", jobs: [{ who: "gemini", title: "查最近一周在搜什么", a: 0.1, b: 0.6 }, { who: "grok", title: "看社区在聊什么", a: 0.1, b: 0.5 }] });
  // --long：600 多条消息的长对话，看屏外不排版时的搜索定位、跟到末尾和更早的消息
  if (process.argv.includes("--long")) talk(a, { title: "一段很长的对话", at: 12 * D, mins: 5, ask: "从头梳理一遍天气站", say: "好，一件一件来。", more: Array.from({ length: 200 }, (_, i) => ({ at: 20, text: `第 ${i + 1} 问`, reply: `第 ${i + 1} 答。${i % 7 === 3 ? `\n\n\`\`\`ts\n${"const day = forecast[0];\n".repeat(3 + (i % 9))}\`\`\`` : ""}${"\n\n这一段说得长一些，好让每条的高度不一样。".repeat(i % 5)}` })) });
  const cwd = a.path, dir = path.join(home, ".claude/projects/weather"), sessions = path.join(home, ".codex/sessions");
  const grok = path.join(home, ".grok/sessions/weather", randomUUID());
  for (const folder of [dir, sessions, grok]) fs.mkdirSync(folder, { recursive: true });
  const jsonl = (file: string, rows: object[], at: number) => {
    fs.writeFileSync(file, (localize(rows) as object[]).map(r => JSON.stringify(r)).join("\n"));
    fs.utimesSync(file, new Date(at), new Date(at));
  };
  jsonl(path.join(dir, randomUUID() + ".jsonl"), [
    { type: "user", cwd, message: { content: "天气图标对不齐" }, timestamp: NOW - H },
    { type: "assistant", message: { content: "两个图标的基线统一了，都按 24 的画布居中。" }, timestamp: NOW - H + MIN },
    { type: "user", message: { content: "字再大一点" }, timestamp: NOW - H + 2 * MIN },
    { type: "assistant", message: { content: "标题从 32 调到 40，其余不变。" }, timestamp: NOW - H + 3 * MIN },
  ], NOW - H + 3 * MIN);
  jsonl(path.join(sessions, "rollout-demo.jsonl"), [
    { type: "session_meta", payload: { cwd, id: randomUUID() } },
    { type: "event_msg", payload: { type: "user_message", message: "预报表总是超时，能不能换一家接口" } },
    { type: "event_msg", payload: { type: "agent_message", message: "换好了：接口改成另一家，失败时退回原来的数据，缓存加上了。" } },
  ], NOW - 2 * H);
  fs.writeFileSync(path.join(grok, "summary.json"), JSON.stringify({ info: { cwd }, generated_title: "七天的卡片放在哪儿", last_active_at: NOW }));
  fs.writeFileSync(path.join(grok, "prompt_context.json"), JSON.stringify({ is_non_interactive: false }));
  a.memo.push({ id: id("m"), text: "温度一律显示整数，不带小数", at: NOW - 6 * D }, { id: id("m"), text: "接口用 open-meteo，不用密钥", at: NOW - 3 * D, from: base.id }, { id: id("m"), text: path.join(a.path, "README.md"), at: NOW - 12 * D, file: true });
}
const days: Record<string, Record<string, Tokens>> = {}; if (!empty && !fresh) for (let i = 0; i < 24; i++) { const r: Record<string, Tokens> = {}; members.forEach((m, k) => { if (m.kind !== "agent" && m.state !== "missing" && (i * 7 + k * 3) % 5) r[m.id] = tok(40 + Math.abs(Math.sin(i * 1.3 + k)) * 380); }); days[day(i)] = r; }
localize(members); localize(projects);
const localizeFiles = (dir: string) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) localizeFiles(file);
    else if (entry.name.endsWith(".json")) {
      try { fs.writeFileSync(file, JSON.stringify(localize(JSON.parse(fs.readFileSync(file, "utf8"))))); } catch { /* 演示目录里只有可读的 JSON */ }
    }
  }
};
localizeFiles(home);
save("state.json", { settings: { lang, theme: process.argv.includes("--white") ? "light" : "dark", full: 85, lean: true }, projects, trusts: projects[0] ? [{ id: "tr1", project: projects[0].id, who: "grok", at: NOW - 2 * D }] : [], days });

console.log(home);
// fresh 试跑必须与真实主目录和 cloudflared 隔离，权限与手机连接从关闭状态开始。
if (fresh) { process.env.HOME = home; process.env.PATH = "/usr/bin:/bin"; }
const key = "s".repeat(40), inner = port + 1;

// ---------- 屏幕和中转站 ----------
// 屏幕是编的。助手也换成假的，电源命令一条都不真的跑：看演示不能把这台电脑锁上、点到真鼠标。
const repo = path.resolve(import.meta.dirname, "../.."), root = path.join(home, "stage-root"), screenAt = path.join(home, "stage-screen.json");
const LOOKS: Record<string, { dark: boolean; locked: boolean }> = { on: { dark: false, locked: false }, dark: { dark: true, locked: false }, locked: { dark: false, locked: true }, asleep: { dark: true, locked: true } };
const look = (v: { dark?: boolean; locked?: boolean }) => fs.writeFileSync(screenAt, JSON.stringify({ ...seen(), ...v }));
const seen = () => { try { return JSON.parse(fs.readFileSync(screenAt, "utf8")) as { dark: boolean; locked: boolean }; } catch { return LOOKS.on!; } };
look(LOOKS[process.argv.includes("--locked") ? "locked" : process.argv.includes("--dark") ? "dark" : "on"]!);
const feed = process.argv.find(a => a.startsWith("--feed="))?.slice(7), feedAt = path.join(home, "stage-feed");
fs.rmSync(root, { recursive: true, force: true });
fs.mkdirSync(path.join(root, "native"), { recursive: true });
// 网页在 dist 里，打包时才更新。--pages 指向 pages.mjs 现编的那份
const pages = process.argv.find(a => a.startsWith("--pages="))?.slice(8);
for (const name of ["app", "phone", "shell", "package.json", "native/clip"]) fs.symlinkSync(path.join(pages && (name === "app" || name === "phone") ? pages : repo, name), path.join(root, name));
if (feed) {
  // dist 里那份采集页打包时才更新，这里要的是眼下的源码
  const at = path.join(root, "shell/capture");
  fs.unlinkSync(path.join(root, "shell")); fs.mkdirSync(at, { recursive: true });
  for (const [from, to] of [["shell", "shell"], ["shell/capture", "shell/capture"]] as const) for (const name of fs.readdirSync(path.join(repo, from))) if (!(from === "shell" ? name === "capture" : name === "dist")) fs.symlinkSync(path.join(repo, from, name), path.join(root, to, name));
  buildSync({ entryPoints: [path.join(repo, "shell/capture/capture.ts")], outfile: path.join(at, "dist/capture.js"), bundle: true, format: "iife", platform: "browser" });
}
const script = (file: string, text: string) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text, { mode: 0o700 }); };
const SCENES: Record<string, string> = { still: "still", scroll: "scroll", tick: "tick", tock: "tock", stop: "still" };
const scene = (v: string) => { fs.mkdirSync(feedAt, { recursive: true }); fs.writeFileSync(path.join(feedAt, "want"), v); };
if (feed) scene("still");
script(path.join(root, "native/power/dist/sp-power"), "#!/bin/sh\nexit 1\n");
// 上一层的 package.json 写着 module，不隔开的话假助手里的 require 用不了，一起来就退
fs.writeFileSync(path.join(root, "native/package.json"), "{}");
script(path.join(root, "native/input/dist/sp-input"), `#!${process.execPath}
const fs=require("fs"), at=${JSON.stringify(screenAt)}, out=v=>process.stdout.write(JSON.stringify(v)+"\\n"), now=()=>JSON.parse(fs.readFileSync(at,"utf8")), set=v=>fs.writeFileSync(at,JSON.stringify({...now(),...v}));
let last=""; const tell=()=>{ try { const s=JSON.stringify(now()); if(s!==last) { last=s; out({k:"mac",...JSON.parse(s)}); } } catch {} };
tell(); setInterval(tell,200);
const feed=${JSON.stringify(feed ?? "")}, wired=()=>{ try { const s=fs.fstatSync(3); return s.isSocket()||s.isFIFO(); } catch { return false; } }, eye=feed && wired() && require("child_process").spawn(feed,[${JSON.stringify(feedAt)},"3024","1964"],{stdio:["pipe","ignore","inherit",3]});
if(eye) {
  eye.on("error",()=>{}); eye.stdin.on("error",()=>{});
  for(const [name,ms] of [["tick",500],["tock",1000]]) setInterval(()=>{ try { if(fs.readFileSync(${JSON.stringify(path.join(feedAt, "want"))},"utf8")===name) eye.stdin.write('{"k":"click"}\\n'); } catch {} },ms);
}
require("readline").createInterface({input:process.stdin}).on("line",l=>{ const m=JSON.parse(l);
  if(eye && ["display","stopFrames","fit","pace","click"].includes(m.k)) eye.stdin.write(l+"\\n");
  if(m.k==="status") out({k:"status",input:true,screen:true,keys:true});
  if(m.k==="light") { set({dark:false}); out({k:"lit",ok:true}); }
  if(m.k==="lock") { set({locked:true}); out({k:"locked",ok:true}); }
  if(m.k==="unlock") { const ok=m.pass==="demo"; if(ok) set({dark:false,locked:false}); out({k:"unlocked",ok,...(ok?{}:{why:"wrong"})}); }
}).on("close",()=>{ if(eye) eye.kill(); process.exit(0); });
`);
const power = {
  run: async (bin: string, args: string[]) => {
    const all = path.basename(bin) + " " + args.join(" ");
    if (all === "pmset -g batt") return "Now drawing from 'AC Power'\n -InternalBattery-0 (id=1)\t86%; charging; 0:40 remaining present: true\n";
    if (all === "sysctl -n kern.boottime") return `{ sec = ${Math.floor((NOW - 3 * D) / 1000)}, usec = 0 }`;
    if (all === "fdesetup status") return "FileVault is On.\n";
    if (all === "sp-power state") return JSON.stringify({ ...seen(), ports: { en0: false } });
    if (all === "sp-power locked") return seen().locked ? "yes" : "no";
    if (all === "ifconfig -a") return "en0: flags=8863<UP,BROADCAST,RUNNING> mtu 1500\n\tether 02:00:00:00:00:01\n\tinet 192.0.2.8 netmask 0xffffff00 broadcast 192.0.2.255\n\tstatus: active\n";
    if (all === "pmset displaysleepnow") look({ dark: true });
    return "";
  },
  timer: () => false, hold: () => () => {}, send: async () => {},
};

/** 编一张照片：天从上往下变色，底下是海，中间一个太阳。 */
function photo(w: number, h: number) {
  const raw = Buffer.alloc((w * 3 + 1) * h), mix = (a: number[], b: number[], k: number) => a.map((v, i) => Math.round(v + (b[i]! - v) * k));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const v = y / h, sea = v > 0.62, sun = Math.hypot(x - w * 0.64, y - h * 0.5) < h * 0.09;
    const glint = sea && Math.abs(x - w * 0.64) < h * (0.05 + (v - 0.62) * 0.35) && Math.sin(y * 0.55) > 0.1;
    const c = sun || glint ? [255, 214, 150] : sea ? mix([64, 96, 128], [16, 38, 62], (v - 0.62) / 0.38) : mix([58, 84, 140], [250, 158, 112], v / 0.62);
    raw.set(c, y * (w * 3 + 1) + 1 + x * 3);
  }
  const part = (name: string, data: Buffer) => { const b = Buffer.concat([Buffer.from(name), data]), n = Buffer.alloc(4), c = Buffer.alloc(4); n.writeUInt32BE(data.length); c.writeUInt32BE(crc32(b)); return Buffer.concat([n, b, c]); };
  const head = Buffer.alloc(13); head.writeUInt32BE(w); head.writeUInt32BE(h, 4); head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), part("IHDR", head), part("IDAT", deflateSync(raw)), part("IEND", Buffer.alloc(0))]);
}
if (!empty && !fresh && !again) {
  let at = NOW;
  const mac = { id: "mac", name: demoText("书房的 Mac"), kind: "mac" as const }, iphone = { id: "stage-iphone", name: demoText("小林的 iPhone"), kind: "phone" as const }, mini = { id: "stage-mini", name: demoText("客厅的 Mac mini"), kind: "mac" as const };
  const tray = new Tray({ home, name: () => mac.name, changed: () => {}, open: async () => {}, log: () => {}, now: () => at });
  const put = async (name: string, data: Buffer | string, from: typeof mac | typeof iphone) => { const file = path.join(work, demoText(name)); fs.writeFileSync(file, data); await tray.copy(file, from); fs.rmSync(file); };
  at = NOW - 2 * D; await put("降水数据.csv", demoText("日期,毫米\n12-20,0\n12-21,4.2\n12-22,11.6\n"), mini);
  at = NOW - 5 * H; await put("七天预报改版说明.md", demoText("首页放七格，窄屏改成横着滑。\n断网时显示上一次的数据，并写明是几点的。"), mac);
  at = NOW - 40 * MIN; await tray.text(demoText("会议室 Wi-Fi 在三楼东侧，访客网络的名字是 Weather Guest。"), iphone);
  at = NOW - 6 * MIN; await put("海边傍晚.png", photo(1200, 900), iphone);
  await tray.close();
}

// ---------- 手机进来的那扇门 ----------
const door = process.argv.includes("--door") && !fresh ? "shoal.example.com" : "", baseAt = path.join(home, "stage-base"), through = new Set<Duplex>();
let shut = false;
if (door) {
  const cred = path.join(home, "stage-cred.json");
  fs.writeFileSync(cred, "{}");
  save("remote.json", { devices: [], fixed: { tunnel: randomUUID(), cred, host: door } });
  // 第 9 个参数是后台在本机听的地址
  script(path.join(home, "stage-tunnel"), `#!/bin/sh\necho "$9" > "${baseAt}"\necho "Registered tunnel connection" >&2\nexec sleep 86400\n`);
}
// 真隧道没起来之前也是连不上，手机自己会再试。它把 https 拆掉再送进来，后台看到的是固定地址的 Host 和 Origin，这里照样换上
const enter = http.createServer((q, s) => {
  if (shut || !fs.existsSync(baseAt)) return s.destroy();
  const up = http.request(new URL(q.url ?? "/", fs.readFileSync(baseAt, "utf8").trim()), { method: q.method, headers: { ...q.headers, host: door } }, r => { s.writeHead(r.statusCode ?? 502, r.headers); r.pipe(s); });
  up.on("error", () => s.destroy()); q.pipe(up);
}).on("upgrade", (q, sock: Duplex) => {
  if (shut || !fs.existsSync(baseAt)) return sock.destroy();
  const up = http.request(new URL(q.url ?? "/", fs.readFileSync(baseAt, "utf8").trim()), { headers: { ...q.headers, host: door, origin: "https://" + door } }).end();
  up.on("error", () => sock.destroy()).on("response", () => sock.destroy()).on("upgrade", (r, back, head) => {
    for (const x of [sock, back]) { through.add(x); x.on("error", () => {}).on("close", () => { through.delete(x); sock.destroy(); back.destroy(); }); }
    sock.write("HTTP/1.1 101 Switching Protocols\r\n" + r.rawHeaders.reduce((all, x, i) => all + x + (i % 2 ? "\r\n" : ": "), "") + "\r\n");
    if (head.length) sock.write(head);
    back.pipe(sock); sock.pipe(back);
  });
});
if (door) await new Promise<void>(r => enter.listen(port + 2, "127.0.0.1", r));

const real = await serve({ dir: home, port: inner, key, root, log: (s) => console.log(s), env: { HOME: home, SHARK_HOME: home, SHARK_DESKTOP_AUTO: "0" }, fake: { ...(door && { tunnel: { cloudflared: () => path.join(home, "stage-tunnel"), reach: async () => true, network: async () => undefined, addresses: () => [] } }), start, accounts, power, open: async args => { console.log("demo open " + args.length); }, command: async file => { if (file === "/usr/bin/open") console.log("demo talk.show"); return ""; } } });

// ---------- 技能的假后台 ----------
// 全在内存里维护，绝不碰用户真实主目录；规则和 hub/src/skills/skills.ts 对齐（软链接、via 继承、差异统一、挪走备份）。
const MOCK_HOME = "/Users/demo";
const MOCK_AGENTS: { who: string; dir: string; here: boolean; also?: string[] }[] = [
  { who: "claude", dir: ".claude/skills", here: true },
  { who: "codex", dir: ".codex/skills", here: true, also: [".agents/skills"] },
  { who: "gemini", dir: ".gemini/config/skills", here: true, also: [".agents/skills", ".gemini/skills"] },
  { who: "grok", dir: ".grok/skills", here: true, also: [".claude/skills", ".agents/skills"] },
  { who: "cursor", dir: ".cursor/skills", here: true, also: [".agents/skills", ".claude/skills", ".codex/skills"] },
  { who: "opencode", dir: ".config/opencode/skills", here: true, also: [".claude/skills", ".agents/skills"] },
  { who: "qwen", dir: ".qwen/skills", here: false },
  { who: "kimi", dir: ".kimi/skills", here: true, also: [".claude/skills", ".codex/skills", ".agents/skills"] },
  { who: "workbuddy", dir: ".codebuddy/skills", here: true, also: [".agents/skills", ".claude/skills"] },
  { who: "zcode", dir: ".zcode/skills", here: false, also: [".agents/skills"] },
  { who: "minimax", dir: ".agents/skills", here: true, also: [".claude/skills", ".codex/skills"] },
  { who: "agents", dir: ".agents/skills", here: true },
];

interface FakeEntry { link: boolean; mark: string; target?: string }
interface FakeSkill {
  name: string;
  desc: string;
  version?: string;
  files: number;
  size: number;
  mark: string;
  entries: Map<string, FakeEntry>;
  doc: string;
}

const agentRow = (who: string) => MOCK_AGENTS.find((a) => a.who === who);
const skillDoc = (name: string, desc: string, version?: string, extra = "") => lang === "en"
  ? `---\nname: ${name}\ndescription: "${desc}"\n${version ? `metadata:\n  version: "${version}"\n` : ""}---\n\n# ${name}\n\n${desc}\n\n## Usage conventions\n\n- Load this only when it matches the current task.\n- Reuse the project's existing variables, components and scripts.\n- Check the target viewport and test environment before handing work back.\n\n## Quick checks\n\n| Check | Expected result |\n|---|---|\n| Type and syntax | No new errors or warnings |\n| Interaction loop | The entry point completes and can recover |\n| Narrow and dark views | No horizontal clipping and readable contrast |\n\n\`\`\`bash\nnpx tsc --noEmit -p .\n\`\`\`\n${extra}`
  : `---\nname: ${name}\ndescription: "${desc}"\n${version ? `metadata:\n  version: "${version}"\n` : ""}---\n\n# ${name}\n\n${desc}\n\n## 使用约定\n\n- 只在命中当前任务范围时加载，避免提前读取无关参考文档。\n- 优先复用项目里已有的变量、组件与脚本，不另起一套平行实现。\n- 改动后在目标视口与测试环境里核对结果再交付。\n\n## 快速检查\n\n| 检查项 | 预期结果 |\n|---|---|\n| 类型与语法 | 无新增错误与告警 |\n| 交互闭环 | 入口操作可完成且状态可回退 |\n| 窄屏与暗色 | 无横向裁切，文字对比可读 |\n\n\`\`\`bash\nnpx tsc --noEmit -p .\n\`\`\`\n${extra}`;

function seedSkills(): FakeSkill[] {
  if (empty || fresh) return [];
  const specs: {
    name: string;
    version?: string;
    desc: string;
    files: number;
    size: number;
    dirs: string[];
    links?: string[];
    diff?: string[];
    extra?: string;
  }[] = [
    {
      name: "oil-ui-pro",
      version: "0.36.0",
      desc: "前端界面设计与实现：工作区骨架、视觉层级、多端适配与真实浏览器截图自查",
      files: 28,
      size: 186400,
      dirs: [".claude/skills", ".agents/skills"],
      diff: [".cursor/skills"],
      extra: "\n## 工作区核心原则\n\n1. 首屏把空间交给主数据、判断依据和下一步动作。\n2. 用留白、细线和微明度分层，不给每个区块套白卡片。\n3. 状态绝不只靠颜色传达，保留可见键盘焦点环与 `390px` 窄屏重构。\n",
    },
    {
      name: "oil-ux",
      version: "0.36.0",
      desc: "交互流程梳理与减法：理清用户目标、最少决策路径与中断恢复方案",
      files: 14,
      size: 92160,
      dirs: [".agents/skills"],
      links: [".claude/skills"],
    },
    {
      name: "oil-motion-effect",
      version: "0.36.0",
      desc: "网页与桌面界面动效设计与体检：微交互反馈、转场节奏与降动效兜底",
      files: 19,
      size: 134800,
      dirs: [".agents/skills", ".claude/skills"],
    },
    {
      name: "oil-art-landing",
      version: "0.34.5",
      desc: "品牌官网与多屏落地页视觉规划：桌面与移动锚点、构图层次与前景遮挡交付",
      files: 22,
      size: 218000,
      dirs: [".claude/skills"],
      diff: [".codex/skills"],
      links: [".cursor/skills", ".config/opencode/skills"],
    },
    { name: "cloudflare", version: "1.4.2", desc: "Cloudflare Workers、KV、D1、R2、Tunnel 与安全配置实践", files: 16, size: 74200, dirs: [".agents/skills", ".claude/skills"] },
    { name: "workers-best-practices", version: "1.2.0", desc: "审查与编写生产级 Cloudflare Workers 代码，规避流式处理与全局状态隐患", files: 9, size: 41800, dirs: [".claude/skills"], links: [".codex/skills", ".gemini/config/skills"] },
    { name: "wrangler", version: "2.1.0", desc: "Wrangler CLI 部署、本地调试与资源绑定操作参考", files: 11, size: 53400, dirs: [".agents/skills", ".claude/skills"] },
    { name: "durable-objects", version: "1.0.3", desc: "Durable Objects SQLite 存储、闹钟、WebSocket 与 Vitest 测试指南", files: 12, size: 61500, dirs: [".agents/skills"] },
    { name: "agents-sdk", version: "0.9.1", desc: "基于 Cloudflare Agents SDK 构建有状态对话、定时任务", files: 15, size: 88300, dirs: [".claude/skills", ".agents/skills"], diff: [".config/opencode/skills"] },
    { name: "web-perf", version: "1.1.0", desc: "分析 Core Web Vitals（LCP、INP、CLS）、阻塞资源与缓存命中率", files: 7, size: 32900, dirs: [".agents/skills", ".claude/skills"] },
    { name: "turnstile-spin", version: "0.8.0", desc: "端到端接入 Cloudflare Turnstile 校验组件与后端 siteverify Worker", files: 6, size: 28400, dirs: [".claude/skills"], links: [".gemini/config/skills", ".cursor/skills"] },
    { name: "sandbox-sdk", version: "0.5.2", desc: "使用 Sandbox SDK 搭建隔离代码执行与预览环境", files: 8, size: 39100, dirs: [".claude/skills"], links: [".codex/skills"] },
    { name: "cloudflare-email-service", version: "0.4.0", desc: "事务邮件发送、路由解析与 SPF/DKIM/DMARC 配置核对", files: 5, size: 21500, dirs: [".claude/skills"] },
    { name: "orca-cli", version: "1.8.0", desc: "通过 orca CLI 操作 worktree、终端会话与内嵌浏览器", files: 10, size: 49200, dirs: [".agents/skills", ".claude/skills"] },
    { name: "orca-computer-use", version: "1.8.0", desc: "在后台安全驱动本机应用窗口无障碍树、点击与截图", files: 8, size: 36700, dirs: [".claude/skills"], links: [".codex/skills", ".cursor/skills", ".gemini/config/skills"] },
    { name: "orchestration", version: "2.0.1", desc: "拆分多工作树并发任务、监督状态与汇总多个 agent 产出", files: 13, size: 67800, dirs: [".claude/skills", ".agents/skills"], diff: [".grok/skills"] },
    { name: "git-worktree-flow", version: "0.7.0", desc: "多分支 worktree 创建、同步、冲突排查与安全清理流程", files: 4, size: 14200, dirs: [".agents/skills", ".claude/skills"] },
    { name: "ts-strict-audit", version: "1.3.0", desc: "TypeScript 严格模式类型收窄、边界校验与无 any 重构清单", files: 6, size: 24900, dirs: [".agents/skills", ".claude/skills"] },
    { name: "vitest-tdd", version: "1.0.0", desc: "先写失败用例再实现，聚焦状态迁移与边界回归测试", files: 5, size: 19600, dirs: [".claude/skills"], links: [".codex/skills", ".config/opencode/skills"] },
    { name: "swift-macos-helper", version: "0.6.1", desc: "macOS 辅助功能、屏幕录制权限与 Swift CLI 构建规范", files: 7, size: 31400, dirs: [".claude/skills"], links: [".codex/skills"] },
    { name: "electron-ipc-guard", version: "0.9.0", desc: "Electron preload 桥接白名单、CSP 收敛与本地口令校验", files: 6, size: 27300, dirs: [".claude/skills"], links: [".codex/skills", ".gemini/config/skills", ".cursor/skills"] },
    { name: "i18n-dict-sync", version: "0.4.2", desc: "中英词典同步检查：占位符一致、复数格式与界面自然度把关", files: 3, size: 11800, dirs: [".agents/skills", ".claude/skills"] },
    { name: "css-token-lint", version: "0.8.3", desc: "检查硬编码色值、冗余阴影与暗黑/浅色双主题对比度", files: 5, size: 18400, dirs: [".claude/skills"], links: [".gemini/config/skills", ".cursor/skills", ".config/opencode/skills"] },
    { name: "sqlite-migration", version: "1.1.2", desc: "本地 SQLite 幂等迁移、备份回滚与大表索引核查", files: 6, size: 25600, dirs: [".codex/skills"], links: [".claude/skills"] },
    { name: "pr-review-checklist", version: "2.3.0", desc: "代码评审重点清单：安全边界、错误处理、并发竞态与可回滚性", files: 9, size: 42300, dirs: [".agents/skills", ".claude/skills"] },
    { name: "release-notes-draft", version: "0.5.0", desc: "按变更日志提炼面向用户的版本说明，避免内部术语堆砌", files: 4, size: 13900, dirs: [".claude/skills"], links: [".grok/skills", ".kimi/skills"] },
    { name: "security-path-check", version: "1.0.4", desc: "校验文件读写路径、软链接逃逸防护与目录白名单收口", files: 7, size: 33200, dirs: [".claude/skills", ".agents/skills"], diff: [".codebuddy/skills"] },
  ];

  return specs.map((sp, idx) => {
    const mainMark = `m${String(idx + 1).padStart(4, "0")}a1b2c3d4e5f6`;
    const mainDir = sp.dirs[0]!;
    const entries = new Map<string, FakeEntry>();
    for (const d of sp.dirs) entries.set(d, { link: false, mark: mainMark });
    for (const d of sp.links ?? []) entries.set(d, { link: true, mark: mainMark, target: mainDir });
    for (const d of sp.diff ?? []) entries.set(d, { link: false, mark: `d${String(idx + 1).padStart(4, "0")}ff9988776655` });
    return {
      name: sp.name,
      desc: demoText(sp.desc),
      version: sp.version,
      files: sp.files,
      size: sp.size,
      mark: mainMark,
      entries,
      doc: skillDoc(sp.name, demoText(sp.desc), sp.version, demoText(sp.extra ?? "")),
    };
  });
}

const fakeSkills = seedSkills();

function buildFakeSkill(s: FakeSkill): Skill {
  const dirs = [...s.entries.keys()];
  const reals = dirs.filter((d) => !s.entries.get(d)!.link);
  const rank = (d: string) => MOCK_AGENTS.findIndex((a) => a.dir === d);
  reals.sort((a, b) => (+(b === ".claude/skills") - +(a === ".claude/skills")) || rank(a) - rank(b));
  const homeRel = reals[0] ?? dirs[0] ?? ".agents/skills";
  const homeMark = s.entries.get(homeRel)?.mark ?? s.mark;
  const at: SkillAt[] = [];
  for (const h of MOCK_AGENTS) {
    if (!h.here) continue;
    const own = s.entries.get(h.dir);
    if (own) {
      at.push({ who: h.who, dir: `${MOCK_HOME}/${h.dir}/${s.name}`, link: own.link, same: own.mark === homeMark });
      continue;
    }
    for (const via of h.also ?? []) {
      const f = s.entries.get(via);
      if (f) {
        at.push({ who: h.who, dir: `${MOCK_HOME}/${via}/${s.name}`, link: f.link, same: f.mark === homeMark, via });
        break;
      }
    }
  }
  const marks = new Set([...s.entries.values()].map((e) => e.mark));
  return {
    name: s.name,
    desc: s.desc,
    ...(s.version ? { version: s.version } : {}),
    home: `${MOCK_HOME}/${homeRel}/${s.name}`,
    files: s.files,
    size: s.size,
    mark: homeMark,
    at,
    differ: marks.size > 1,
  };
}

const activeSkills = new Map<string,string>();
function fakeSkillBook(): SkillBook & Pick<import("../../hub/src/skills/skills").ShoalBook,"sources"|"selected"> {
  const sources = Object.fromEntries(fakeSkills.map(s=>[s.name,MOCK_AGENTS.filter(h=>h.who !== "minimax" && s.entries.has(h.dir) && !s.entries.get(h.dir)?.link).map(h=>({who:h.who,root:h.dir}))]));
  return {
    sources, selected:[...activeSkills].map(([name,who])=>({name,who,available:!!sources[name]?.some(v=>v.who===who)})),
    agents: MOCK_AGENTS.map(({ who, dir, here }) => ({ who, dir, here })),
    skills: fakeSkills.slice().sort((a, b) => (a.name < b.name ? -1 : 1)).map(buildFakeSkill),
  };
}

function fakeSkillSet(a: { name: string; who: string; on: boolean }): SkillDone {
  const s = fakeSkills.find((x) => x.name === a.name);
  if (a.who.startsWith("shoal:")) {
    if (a.on) activeSkills.set(a.name,a.who.slice(6)); else activeSkills.delete(a.name);
    return {ok:true};
  }
  const row = agentRow(a.who);
  if (!s) throw new Error(t("没有这个技能"));
  if (!row) throw new Error(t("不认识这一家"));
  const built = buildFakeSkill(s);
  const own = built.at.find((x) => x.who === a.who && !x.via);
  if (a.on) {
    if (own) return own.link ? { ok: true, note: t("已经启用了") } : { ok: false, note: t("那里已经有同名的真实文件夹，没有动") };
    if (!row.here) return { ok: false, note: t("这一家还没装，没有地方放") };
    s.entries.set(row.dir, { link: true, mark: built.mark });
    return { ok: true };
  }
  if (!own) {
    const via = built.at.find((x) => x.who === a.who && x.via);
    return { ok: false, note: via ? t("这一份是从 {dir} 读到的，不能单独关；要关就关那个文件夹里的", { dir: via.via! }) : t("这一家没有这个技能") };
  }
  if (own.link) {
    s.entries.delete(row.dir);
    return { ok: true };
  }
  const users = built.at.filter((x) => x.link && !x.via && x.who !== a.who).map((x) => x.who);
  if (own.dir === built.home && users.length) return { ok: false, note: t("这一份是主份，{who} 的链接还指着它，先关那几家", { who: users.join("、") }) };
  s.entries.delete(row.dir);
  const stamp = new Date().toISOString().replace(/[-:.TZ]/g, "");
  return { ok: true, moved: `${home}/skills-off/${a.who}/${a.name}-${stamp}` };
}

function fakeSkillSync(a: { name: string }): { list: (SkillDone & { who: string })[] } {
  const s = fakeSkills.find((x) => x.name === a.name);
  if (!s) throw new Error(t("没有这个技能"));
  const built = buildFakeSkill(s);
  const list: (SkillDone & { who: string })[] = [];
  for (const h of MOCK_AGENTS) {
    if (h.who === "agents" || !h.here) continue;
    if (built.at.some((x) => x.who === h.who)) { list.push({ who: h.who, ok: true, note: t("已经能读到") }); continue; }
    list.push({ who: h.who, ...fakeSkillSet({ name: a.name, who: h.who, on: true }) });
  }
  return { list };
}

function fakeSkillUnify(a: { name: string; from: string }): SkillDone {
  const row = agentRow(a.from);
  if (!row) throw new Error(t("不认识这一家"));
  const s = fakeSkills.find((x) => x.name === a.name);
  if (!s) throw new Error(t("没有这个技能"));
  const built = buildFakeSkill(s);
  if (!built.differ) return { ok: false, note: t("各份内容已经一致，不用统一") };
  const src = built.at.find((x) => x.who === a.from);
  if (!src) return { ok: false, note: t("{who} 里没有这个技能", { who: a.from }) };
  const srcRel = src.via ?? row.dir;
  const chosenMark = s.entries.get(srcRel)?.mark ?? s.mark;
  let moved = "";
  const stamp = new Date().toISOString().replace(/[-:.TZ]/g, "");
  for (const [dir, entry] of [...s.entries]) {
    if (dir === srcRel) continue;
    if (!entry.link && !moved) {
      const owner = MOCK_AGENTS.find((m) => m.dir === dir)?.who ?? "other";
      moved = `${home}/skills-off/${owner}/${a.name}-${stamp}`;
    }
    s.entries.set(dir, { link: true, mark: chosenMark, target: srcRel });
  }
  s.mark = chosenMark;
  return moved ? { ok: true, moved } : { ok: true };
}

function fakeSkillAdd(a: { path: string }): { name: string } {
  if (typeof a.path !== "string" || !a.path.startsWith("/")) throw new Error(t("要给绝对路径"));
  const name = path.basename(a.path.replace(/\/+$/, ""));
  if (!name || name.startsWith(".")) throw new Error(t("技能名不对"));
  if (fakeSkills.some((x) => x.name === name && x.entries.has(".agents/skills"))) throw new Error(t("公共文件夹里已经有同名的技能"));
  const markVal = `add${Date.now().toString(16)}`;
  const existing = fakeSkills.find((x) => x.name === name);
  if (existing) {
    existing.entries.set(".agents/skills", { link: false, mark: existing.mark });
    return { name };
  }
  const desc = "从本地文件夹导入的演示技能";
  fakeSkills.push({
    name,
    desc,
    version: "0.1.0",
    files: 4,
    size: 12400,
    mark: markVal,
    entries: new Map([[".agents/skills", { link: false, mark: markVal }]]),
    doc: skillDoc(name, desc, "0.1.0"),
  });
  return { name };
}

// ---------- 同步的假后台 ----------
// 后台还没接同步（syncs、sync.run、settings.sync），这里在它前面挡一层：这几样由演示自己答，别的原样转给真后台。
const syncs: Sync[] = [{ who: "claude", state: "ok", at: NOW - 3 * MIN, made: 2, got: 1 }, { who: "codex", state: "ok", at: NOW - 4 * MIN, grew: 2 }];
const modes: Record<string, "auto" | "manual"> = { gemini: "manual" };
const sockets = new Set<WebSocket>();
const tell = (p: object) => { const s = JSON.stringify(p); for (const c of sockets) if (c.readyState === c.OPEN) c.send(s); };
const mark = (who: string, v: Sync) => { const i = syncs.findIndex((x) => x.who === who); if (i < 0) syncs.push(v); else syncs[i] = v; tell({ t: "set", syncs: [...syncs] }); };
const withSync = (settings: object) => ({ ...settings, sync: { ...modes } });
const json = (s: http.ServerResponse, v: unknown, code = 200) => s.writeHead(code, { "content-type": "application/json; charset=utf-8" }).end(JSON.stringify(v));
const front = http.createServer((q, s) => {
  const l: Buffer[] = []; q.on("data", (c: Buffer) => l.push(c)).on("end", () => {
    const raw = Buffer.concat(l), name = q.url ?? "";
    if (name.startsWith("/stage/screen")) {
      const to = new URL(name, "http://x").searchParams.get("to") ?? "";
      if (!Object.hasOwn(LOOKS, to)) return json(s, { error: "on, dark, locked, asleep" }, 400);
      look(LOOKS[to]!);
      return json(s, LOOKS[to]);
    }
    if (feed && name.startsWith("/stage/scene")) {
      const to = new URL(name, "http://x").searchParams.get("to") ?? "";
      if (!Object.hasOwn(SCENES, to)) return json(s, { error: Object.keys(SCENES).join(", ") }, 400);
      scene(SCENES[to]!);
      return json(s, { to });
    }
    if (door && name.startsWith("/stage/door")) {
      const to = new URL(name, "http://x").searchParams.get("to");
      shut = to === "off";
      if (to !== "on") for (const x of through) x.destroy();
      return json(s, { shut });
    }
    if (q.method === "POST" && name.startsWith("/api/skills.")) {
      try {
        const a = JSON.parse(raw.toString("utf8") || "{}") as Record<string, unknown>;
        if (name === "/api/skills.list") return json(s, fakeSkillBook());
        if (name === "/api/skills.set") return json(s, fakeSkillSet(a as { name: string; who: string; on: boolean }));
        if (name === "/api/skills.sync") return json(s, fakeSkillSync(a as { name: string }));
        if (name === "/api/skills.unify") return json(s, fakeSkillUnify(a as { name: string; from: string }));
        if (name === "/api/skills.read") {
          const hit = fakeSkills.find((x) => x.name === a.name);
          if (!hit) return json(s, { error: t("没有这个技能") }, 400);
          return json(s, { text: hit.doc });
        }
        if (name === "/api/skills.add") return json(s, fakeSkillAdd(a as { path: string }));
      } catch (e) {
        return json(s, { error: (e as Error).message }, 400);
      }
    }
    if (q.method === "POST" && name === "/api/member.check" && (JSON.parse(raw.toString("utf8") || "{}") as { soft?: boolean }).soft) return json(s, {});
    if (q.method === "POST" && name === "/api/sync.run") {
      const who = String((JSON.parse(raw.toString("utf8") || "{}") as { who?: string }).who ?? ""), list = who ? [who] : members.filter((m) => m.kind === "sub" && m.cli?.has && modes[m.id] !== "manual").map((m) => m.id);
      for (const w of list) { mark(w, { who: w, state: "run", at: Date.now() }); setTimeout(() => mark(w, w === "kimi" ? { who: w, state: "fail", at: Date.now(), note: demoText("这一家的命令行没有回应") } : { who: w, state: "ok", at: Date.now(), ...(w === "claude" ? { got: 1 } : {}) }), 1500); }
      return json(s, {});
    }
    if (q.method === "POST" && name === "/api/settings.set") {
      const a = JSON.parse(raw.toString("utf8") || "{}") as { sync?: Record<string, "auto" | "manual"> } & Record<string, unknown>;
      // 其余的设置照旧交给真后台；它推回设置时，上面那层会把 sync 补进去
      if (a.sync) { Object.assign(modes, a.sync); const { sync: _, ...rest } = a; return pass(q, s, Buffer.from(JSON.stringify(rest))); }
    }
    pass(q, s, raw);
  });
});
const pass = (q: http.IncomingMessage, s: http.ServerResponse, raw: Buffer) => {
  const up = http.request({ host: "127.0.0.1", port: inner, path: q.url, method: q.method, headers: { ...q.headers, "content-length": raw.length } }, (r) => { s.writeHead(r.statusCode ?? 502, r.headers); r.pipe(s); });
  up.on("error", () => s.writeHead(502).end()); up.end(raw);
};
const wss = new WebSocketServer({ noServer: true, handleProtocols: () => "shark" });
front.on("upgrade", (q, sock, head) => wss.handleUpgrade(q, sock, head, (ws) => {
  const up = new WebSocket(`ws://127.0.0.1:${inner}${q.url}`, String(q.headers["sec-websocket-protocol"] ?? "").split(",").map((x) => x.trim()), { headers: { host: q.headers.host ?? "", ...(q.headers.origin ? { origin: q.headers.origin } : {}) } }), wait: string[] = [];
  sockets.add(ws); ws.on("close", () => { sockets.delete(ws); up.close(); }).on("error", () => ws.terminate());
  ws.on("message", (d) => { if (up.readyState === up.OPEN) up.send(String(d)); else wait.push(String(d)); });
  up.on("open", () => { for (const m of wait) up.send(m); });
  // 引擎回调只在结束时给出全文，演示网关补发进行中的思考片段，并还原演示用「正在跑」的对话状态。
  const applyLive = (k: Talk): Talk => {
    const liveJobs = liveOverlay.get(k.id);
    if (!liveJobs) return k;
    return {
      ...k,
      state: "work",
      rounds: k.rounds.map((r, i) => (i === k.rounds.length - 1 ? { from: r.from } : r)),
      jobs: k.jobs.map((j) => (liveJobs.has(j.id) ? { ...j, state: "work" as const, to: undefined, trail: beating.find((b) => b.job.id === j.id)?.job.trail ?? j.trail } : j)),
    };
  };
  // 在跑的那几件隔一两秒做一步，航迹和信号才看得出是活的
  const BEATS: [Verb, string][] = [["read", "src/main.ts"], ["run", "npm run build -- --analyze"], ["search", "import(\"./chart\")"], ["read", "src/ui/chart.ts"], ["edit", "vite.config.ts"], ["run", "ls -lh dist/assets"], ["read", "dist/stats.json"]];
  let turn = 0;
  const pulse = setInterval(() => {
    const now = Date.now(), at = BEATS[turn++ % BEATS.length]!;
    for (const b of beating) if (now - NOW < b.until && ws.readyState === ws.OPEN) {
      const item = `beat-${turn}`, step: Step = { id: item, at: now, verb: at[0], what: at[1] };
      b.job.trail = trace(b.job.trail, now - b.job.from);
      ws.send(JSON.stringify({ t: "item", thread: b.sid, item: { id: item, at: now, t: "steps", list: [step] } }));
      setTimeout(() => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify({ t: "step", thread: b.sid, id: item, step: { ...step, ok: true } })); }, 700);
    }
  }, 1900);
  ws.on("close", () => clearInterval(pulse));
  const thinking = new Set<string>();
  up.on("message", (d) => {
    const p = JSON.parse(String(d)) as { t: string; item?: Item; step?: Step; thread?: string; id?: string; talk?: Talk; state?: { settings: object; syncs?: Sync[]; talks?: Talk[] }; settings?: object };
    if (p.t === "hello" && p.state) {
      p.state.syncs = [...syncs];
      p.state.settings = withSync(p.state.settings);
      if (p.state.talks) p.state.talks = p.state.talks.map(applyLive);
    } else if (p.t === "set" && p.settings) p.settings = withSync(p.settings);
    else if (p.t === "talk" && p.talk) p.talk = applyLive(p.talk);
    if (fresh) {
      const state = p.state as (typeof p.state & { remote?: { tunnel?: boolean } }) | undefined;
      if (state?.remote) state.remote.tunnel = false;
      const remote = p as typeof p & { remote?: { tunnel?: boolean } };
      if (remote.remote) remote.remote.tunnel = false;
    }
    ws.send(JSON.stringify(p));
    const group = p.item?.t === "steps" ? p.item : undefined, step = p.step ?? group?.list.at(-1);
    if (step?.verb !== "think") return;
    if (step.ok !== undefined) { thinking.delete(step.id); return; }
    thinking.add(step.id);
    thoughts().forEach((_, i, lines) => setTimeout(() => {
      if (ws.readyState === ws.OPEN && thinking.has(step.id)) ws.send(JSON.stringify({ t: "step", thread: p.thread, id: group?.id ?? p.id, step: { ...step, out: lines.slice(0, i + 1).join("\n") } }));
    }, 300 + i * 750));
  }).on("close", () => ws.close()).on("error", () => ws.terminate());
}));
await new Promise<void>((r) => front.listen(port, "127.0.0.1", r));
const h = { port, close: async () => { for (const c of [...sockets]) c.terminate(); for (const x of through) x.destroy(); enter.closeAllConnections(); enter.close(); front.closeAllConnections(); await new Promise((r) => front.close(r)); await real.close(); } };
console.log(`http://127.0.0.1:${h.port}/?demo#key=${key}\n${home}`);
// 数据是编的，停下来就不留
const quit = () => void h.close().then(() => { if (!keep) for (const d of [home, work]) fs.rmSync(d, { recursive: true, force: true }); process.exit(0); });
process.on("SIGINT", quit).on("SIGTERM", quit);
