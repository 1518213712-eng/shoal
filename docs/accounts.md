# 账号和接入：分工说明

谁能来干活（订阅、API、自建 agent）、登录了没有、还剩多少额度、起它的命令行要带什么。基础类型在 `shared/contract.ts`，桌面端可选字段在 `product/contract.ts`。

## 文件和接口

`hub/src/accounts/accounts.ts` 导出：

```ts
export interface Launch {
  harness: Harness;
  bin: string;
  /** 起进程用的环境。已经去掉宿主会话变量、SHARK_* 和（API 的情况下）用户自己的登录。 */
  env: NodeJS.ProcessEnv;
  /** Claude、Codex 追加的参数（API 换接口用）。 */
  args?: string[];
  /** ACP 那几家：启动参数、怎么换到「每次都问」、怎么换模型（见 hub/src/engine/acp.ts 的 AcpFlavor）。 */
  flavor?: AcpFlavor;
  /** 传给它的模型 id；不填就是写在环境里了。 */
  model?: string;
  /** 中转里厂商最近报的错，写成人话。 */
  lastError?(): string | undefined;
  close(): void;
}
export class Accounts {
  constructor(o: { dir: string; env?: NodeJS.ProcessEnv; log: (s: string) => void; changed: () => void; now?: () => number });
  members(): Member[];            // 同步，给缓存的；自建 agent 也在里面
  vendors(): Vendor[];
  town(): { id: string; name: string }[];
  /** 自动只查到期成员。手动检查可指定一家，正在查时合并到下一轮。 */
  check(force?: boolean, id?: string): Promise<void>;
  fresh(ids: string[], force?: boolean): Promise<void>;
  /** 用官方命令登录，浏览器由它自己弹。登录完自动 check。 */
  login(id: string): Promise<void>;
  addApi(a: Calls["api.add"][0]): Promise<{ id: string }>;   // 先用免费的列模型接口验一下密钥，不对就报错，不存
  setApi(a: Calls["api.set"][0]): void | Promise<void>;
  dropApi(id: string): void;
  setups(): Setup[];
  setup(a: Calls["tool.setup"][0]): Promise<void>;
  stopTool(who: string): void;
  open(who: string): Promise<void>;
  importTown(ids: string[]): void;
  addAgent / setAgent / dropAgent;   // 参数照 Calls 里的
  /** 这位干一次活要怎么起。API 的会开一条本机中转；用完一定要 close。 */
  launch(member: string, model?: string): Promise<Launch>;
  /** 撞到额度了：到 until（没给就 30 分钟）之前算用不了。 */
  spent(member: string, until?: number): void;
  /** 还剩多少（0–100）；不知道或者没有上限是 null。 */
  left(member: string): number | null;
  stop(): void;
}
```

`AcpFlavor` 已定义在 `hub/src/engine/acp.ts`，由账号接入和 ACP 执行器共同使用。找命令行、准备环境的 `bins.ts` 位于 `hub/src/accounts/bins.ts`，导出 `childEnv`、`findBin(harness, env)`；所有 `TOWN_*` 环境变量改成 `SHARK_*`（测试里用 `SHARK_CLAUDE_BIN` 这类指到假命令）。类型检查应保持通过。

## 成员

- 订阅的 id 固定：`claude codex gemini grok opencode kimi qwen minimax workbuddy zcode`，`base` 与 id 相同（只有 `gemini` 这一家例外：它是 Google 的 Antigravity，对外叫 Antigravity、`base` 是 `antigravity`，用户 2026-12-18 纠正的；「Gemini」只是 API 厂商的名字），`harness` 与 id 相同（gemini 用 `agy`，workbuddy 用 `codebuddy`，minimax 用 `mcode`）。没装的也列出来，`state: "missing"`。
- API 的 id 是 `api-<8 位随机>`，`base` 按厂商（或接口地址的域名）对到：`claude codex gemini grok opencode kimi qwen minimax workbuddy zhipu doubao deepseek openrouter`，认不出用 `openrouter`。`harness` 默认：按协议从左到右选第一个已安装的命令行。Anthropic 可选 claude、opencode，OpenAI 可选 opencode、codex、qwen、claude，Gemini 预设末尾另加 gemini。自定义地址在填写前显示全集，提交后按实际协议校验。添加和切换都要检查本机安装情况，选定后写入 channels.json。卸载后不会悄悄切换，成员和启动错误会列出可选项。
- 自建 agent 的 id 是 `ag-<8 位随机>`，`base` 跟着它用的那个成员，`launch` 时按 `agent.of` 起。
- 模型：能从官方拿到就用官方的（`codex app-server` 的 `model/list`，`agy models`，`grok models`，`opencode models`，ACP `session/new` 回的列表），名字给人看的（「GPT-6.3 Astra」「Opus 5.5」），`efforts` 有就填。agy 把推理强度写在模型 id 后缀里（`gemini-4-neon-high`），合并成一个模型加 `efforts`，`launch` 时再拼回去——拼的函数导出来：`modelArg(member, model, effort)`。Claude 没有列模型的命令，写死：`claude-fable-5-2`、`claude-opus-5-5`、`claude-sonnet-5-5`、`claude-haiku-5-5`，efforts 五档（haiku 不填）。

## 额度：只问官方的，都不花 token

- Claude：`claude -p "/usage" --output-format json --no-session-persistence`（加 `--strict-mcp-config --setting-sources project`，在空的临时目录里跑，环境里 `LANG=en_US.UTF-8`）。`result` 里有这样的行，按行解析；时区在括号里：
  `Current session: 2% used · resets Dec 18 at 7am (Asia/Singapore)` → 5h
  `Current week (all models): 74% used · resets Dec 18 at 6am (Asia/Singapore)` → week
  `Current week (Fable): 100% used · …` → 单独某个模型的周额度：不进 wins，但要记下来，让 `left("claude")` 不受影响，`modelLeft(member, model)` 能查到。
- Codex：`app-server` 的 `account/rateLimits/read`：`rateLimits.primary/secondary` 的 `usedPercent`、`windowDurationMins`（300 → 5h，10080 → week）、`resetsAt`（秒）、`planType`。
- Gemini：`agy usage`，每行制表符分开：`Gemini Models<TAB>Five Hour Limit Remaining<TAB>54%<TAB>2026-12-17T19:04:59Z`。
- OpenCode：`opencode api GET /api/experimental/usage/limits`。
- Grok：统一版命令行（2.x，和原 Cursor 的命令行合并之后）直接用 `grok usage --json`，回 `{"status":"ok","plan":…,"period":"weekly","usedPercent":36,"resetsAt":…,"partialFailure":null}`（2026-12-18 本机实测，Free 档也给百分比）。老版本（1.x）这条命令用不了，退回下面这条：经它自己命令行的协议问（`grok --no-auto-update agent --no-leader stdio`，`initialize` → `authenticate {methodId:"cached_token"}` → `_x.ai/billing`；2.x 里这个方法没有了）。回话里的 `config.creditUsagePercent` 是这一期用掉的百分比，`currentPeriod` 是周期和几时重置，`subscription_tier` 是套餐。免费档不给百分比（2026-12-18 本机实测），这时不出窗口，不当成 0 或 100。`grok usage` 这条命令在用 xAI 账号登录时用不了（它自己的文档写的），所以不用它。
- Kimi、MiniMax、WorkBuddy：命令行不给查套餐额度（2026-12-18 逐家试过：协议里公布的 `/usage`、`/status`、`/cost` 只有这一段对话的用量，没有套餐余量）。用户同一天明说可以**用它们命令行存在本机的登录令牌直接问官方接口**（`accounts/tokens.ts`）：登录文件只读，令牌只放进发往那一家写死域名的请求头，不进日志、返回值、报错；任何一步不成都当没读到，落回「登录官网读额度」。三家都在真机上读通了：
  - Kimi：`~/.kimi-code/credentials/kimi-code.json` 的 `access_token` → `GET https://api.kimi.com/coding/v1/usages`。令牌 15 分钟过期，它的命令行用的时候自己刷新，所以这一步排在探测（会起它的命令行）之后。账号的套餐不含 Kimi Code 时回 `{}`（200，既没有 `usage` 也没有 `limits`）：那就没有窗口，成员上标 `quota.none`，界面写「未开通套餐」（用户 2026-12-18 以为是没读到——他的登录是好的，是账号没有这个套餐）。
  - MiniMax：`~/.minimax/auth/prod/cn/mcode-public/auth.json` 的 `records[*].accessToken` → `GET https://api.minimaxi.com/v1/api/openplatform/coding_plan/remains`（`en` 目录对应 `api.minimax.io`）。回话里 `current_interval_remaining_percent`、`current_weekly_remaining_percent` 是剩余百分比，`end_time`、`weekly_end_time` 是重置时刻；`remains_time` 是「还剩多少毫秒」不是时刻。
  - WorkBuddy：`~/Library/Application Support/CodeBuddyExtension/Data/Public/auth/Tencent-Cloud.coding-copilot.info` 的 `auth.accessToken` 和 `account.uid` → `POST https://www.codebuddy.cn/billing/meter/get-user-resource-summary`（各包本期积分的剩余和总量、套餐名）和 `…/get-user-resource`（`CycleEndTime`，北京时间，当重置时间）。
- 千问：没找到接口，它的登录在本机也过期了，仍然走「登录官网读额度」。
- API：DeepSeek、OpenRouter、硅基流动、Moonshot 有官方余额接口。智谱用密钥问得到余额（`bigmodel.cn/api/biz/account/query-customer-account-report`，官方没写进文档，开源工具在用）和 Coding Plan 额度（`/api/monitor/usage/quota/limit`）。Kimi、MiniMax 的编程套餐密钥问得到套餐窗口。Anthropic、OpenAI、Gemini 的普通密钥查不到余额（官方只给管理员密钥查花费），走「登录官网读额度」。xAI、百炼、豆包、MiniMax 按量的余额，官方只给管理密钥或 AK/SK 的接口，也走「登录官网读额度」（读页面上的余额字样），同时带 `quota.page` 让界面给「在官网查看」。
- 自己填地址的 API：试读余额，按顺序试 one-api / new-api 通用的 `/dashboard/billing/subscription` + `/dashboard/billing/usage`，再试 DeepSeek、OpenRouter、硅基流动、Moonshot 那四种写法，都只发给渠道自己的地址；记住哪一条通，下次只问那一条。都不通就标 `quota.none`，界面写「不提供余额」，之后半小时才再试一轮。
- 每个成员带 `quota`（`shared/contract.ts`）：数是从哪条路来的（`cli`、`api`、`web`）、什么时候读的、是不是还差一步登录官网（`need`）、读不了数时官网的余额页（`page`）。
### 检查、缓存和重试

- 桌面端发 `member.check { id? }` 立即收到应答。省略 id 查全部，指定自建成员时查它用的账号。后台按成员独立排队，同一家正在查时再点，合并成后续一轮。界面从成员推送取 `refreshing`、`queued`、`refreshError { at, why }`，读数时间仍是 `quota.at`。一次失败不改旧读数时间。
- 启动、手动检查和每小时查一次模型、登录、版本。窗口在前台不再每分钟发请求，回到窗口和打开设置时发 `soft`。后台有连接每分钟、无连接每五分钟检查谁到期。空闲成员每 15 分钟只查额度。完工走 `fresh`，同一账号 20 秒去重。等待恢复到点的 `fresh(ids, true)` 绕过去重和退避，失败会通知等待方，不能把缓存或估值当成恢复依据。
- 同一后台最多同时启动 3 条探测命令，版本检测也占位置。拿到位置再计时，状态和额度每条 60 秒，版本每条 30 秒。排队时取消立即退队。停止或超时经 `killTree` 清理本次子进程树。正常等管道关闭后交还位置，命令退出后仍有后台进程占着管道时最多再等 2 秒，取消后最多等 5 秒。
- 自动扫描、完工去重、完整检查及接口和官网退避都按间隔判断。时钟回拨到上次检查之前，下次唤醒就可以再查。时钟跳过周期也只补查一轮。手动和到点核验按本轮是否写入了新读数判断恢复。
- 超时、启动失败、网络异常或返回值无法识别，保留已知状态，按 1、2、4、8、16、30 分钟退避，之后最多每 30 分钟一次。连续 3 次无法确认可用性才标 off，给瞬时高负载留两次重试机会。单独余额接口或网页失败不暂停派活。明确未登录才标 login，明确拒绝 API 密钥会标 off。手动检查清除对应的临时登录过期标记，确认可用后也清除。手动或到点重查得到新的实测窗口且通用和专属窗口都至少剩 5% 才提前清除耗尽标记。
- `cli-quota.json` 按固定订阅 id 保存实际读到的窗口名、剩余百分比、恢复时间、来源和读取时间。Claude 的模型专属窗口只认固定系列名。读写双向白名单，临时文件 0600 后原子替换。没有账号、套餐名、令牌、原文、金额或可用状态。重启直接显示并重新检查，过恢复时间的窗口按 100% 标 `guess`，不回写估值。
- 进程数按空闲且正常响应、无手动刷新和完工重查计算。以 Antigravity 为例，旧版按 68 秒的中位间隔折算每小时约 106 次（models 和 usage 各一次），新版模拟一小时实测 6 次（4 次 usage、1 次 models、1 次版本）。若十家都装好，按 Claude 每轮 3 条、Codex 1 条、Antigravity、Grok 2.x、OpenCode 各 2 条、四家 ACP 各 1 条、ZCode 读取本地配置，原来约 741 次/小时。新版首小时完整检查 14 条加 10 条版本，再加三轮各 5 条额度，共 39 次。Claude 握手命中缓存后少一次。若 Kimi 的短期令牌每 15 分钟到期且没有干活时的自动续期，每小时另外最多补三次命令行握手。只计厂商命令行，不计系统辅助工具和官网窗口，实际取决于安装和登录情况。

## API 接入和中转

- 管理密钥、API 密钥或接口地址变更并保存后，立即清除这个渠道的读数、读取时间、失败次数、退避和余额接口探测记录。在途请求用渠道对象区分版本，旧对象的回话不写回。缓存和日志不存密钥或其哈希。同一版本遇到暂时性失败才保留旧读数。ZCode 借用智谱渠道的额度随该渠道一起失效，不写入订阅缓存。
- 密钥存 `<dir>/channels.json`，0600，原子写入。密钥不进日志、不进任何返回值、不进报错（报错里出现就抹掉）。
- 中转见 `hub/src/accounts/relay.ts`：命令行只拿到一次性口令；只发给这条渠道自己的地址；不跟随重定向；活完作废；请求数上限 300。配置目录用 `<dir>/harness/<哪家>/`。
- 接口地址同时接受 HTTP 和 HTTPS。保存时会去掉末尾斜杠，根地址统一补成 `/v1`，已有版本路径保持不变。地址不能带用户名密码、查询串或锚点，也不能指向云元数据这类地址；本机（localhost）和局域网里的中转可以填。
- 加 API 只发只读的模型目录请求，自动按模型名和本机已安装命令行选择 Anthropic 或 OpenAI 协议。Claude 系模型优先 Anthropic，GPT 系模型优先 OpenAI，同时出现两类时选一个已安装且兼容的命令行。模型列表直接填入渠道，列表为空才要求用户手填模型名。
- 自定义渠道的余额只在 `GET /usage` 返回明确的 `remaining`、`balance`、`available_balance` 或 `limit` 与 `used` 时显示，其他响应留空。接口返回网页、401、断网和空模型列表都给出修改地址或密钥的提示，不把响应正文写进日志。
- `importTown`：用户点了才读 `~/.baigongzhen/channels.json`，把选中的几条（含密钥）写进自己的文件。`town()` 只缓存 id 和名字 30 秒，文件不存在就是空数组。点导入时重新读取。

## 安装和登录

- 每个订阅分别报告 cli 和 app 的 has、version。命令行用 findBin，桌面应用只看系统和个人的应用程序目录，测试主目录只看自己的目录。版本从空目录运行 --version（刷新时 30 秒）或用 plutil 读应用包。额度单查复用版本，每小时、重新检查和安装更新后重读。
- tool.setup 只接受清单中的成员、形态和步骤。服务器立即返回，队列串行执行，每家每种形态只展示当前或最近一条，完成后保留十分钟。tool.stop 按成员停止，结束后重新检查。登录网址和设备码仅在进行中发送。
- 命令行安装和更新运行 setup/catalog.ts 中固定的官方脚本，十五分钟超时。更新时对比版本。正在用的那份命令行如果是桌面应用自带的（路径在某个 `.app/Contents/` 或 Claude 桌面端的 `claude-code` 目录里，`Tool.bundled`），不跑更新脚本，界面写「随桌面应用更新」——原来会另装一份到 `~/.local/bin`。更新跑完后记下「这一版确认过是最新」（`Tool.latest`，一天内有效），界面写「已是最新」、不再给按钮；没查过时按钮叫「检查更新」。OpenCode 随应用安装，更新由桌面应用负责。Grok 桌面端和 Intel 版 Codex 没有查证过的直链：点「安装」直接打开那一家的官方下载页（`catalog` 里的 `page`，没有就用 `subscriptions.ts` 的 `subs`），装完点「重新检查」。安装包要先同意许可、挂不上的也走这条。
- Cursor 不单列（2026-12-18 定）：官方 2026-11-30 公告「Cursor is now Grok Build」——桌面应用就是原来的 Cursor（新版包名 Grok Build.app，旧版仍叫 Cursor.app，下载页 cursor.com/download），命令行统一成 `grok`（旧的 `agent` / `cursor-agent` 还能装，官方给的路是 `cursor-agent update --channel grok` 升过去）。所以算在 Grok 这一家：命令行认 `grok`，桌面应用两个包名都认。前一天加过的 Cursor 单独一行已经拿掉。本机另有一个「Grok Bot.app」，那是另一个产品（云端的主动助手），不是 Grok Build 的桌面端，不认。
- 桌面安装逐跳检查 HTTPS 主机，识别 zip 或 dmg，检查包名、签名、已知团队编号和苹果公证。只写新目录，系统目录不能写就用个人目录。遇到许可交给用户手动处理。tool.open 和桌面登录只打开已安装的应用。
- 命令行登录和 member.login 共用 accounts/run.ts。先检查登录状态，已登录时跳过，WorkBuddy 状态不明时也不重新登录。只转发官方命令输出里的白名单网址和设备码，不记录原文。

## API 余额读法总表（2026-12-18）

个人的额度、余额一律在本机读。

| 厂商 | 凭据 | 怎么读 |
|---|---|---|
| DeepSeek | 普通密钥 | `GET /user/balance`，`balance_infos` 里先认 CNY 的 `total_balance`（同一账号常有一条 USD 是 0） |
| Moonshot / Kimi 开放平台 | 普通密钥 | `GET /v1/users/me/balance`，`data.available_balance`（人民币） |
| MiniMax 套餐 | `sk-cp-` 开头的套餐密钥 | `GET /v1/token_plan/remains`，读不到再试 `/v1/api/openplatform/coding_plan/remains`；只看 `model_name` 为 `general` 的那条。普通按量密钥这里回 401/403/404，余额只能读网页 |
| OpenCode Go | Go 的密钥 | `GET https://opencode.ai/inference/go/v1/usage`，`usage.rolling/weekly/monthly` |
| 智谱 | 普通密钥 | 见上文（余额接口官方没写进文档，开源工具在用） |
| xAI | **管理密钥**（不是普通 API 密钥） | `GET https://management-api.x.ai/auth/management-keys/validation` 拿团队 id，再 `GET …/v1/billing/teams/<id>/prepaid/balance`，余额 = −`total.val`/100 美元。**还没做**：要让用户另填一把管理密钥；现在走网页读数 |
| Anthropic | 控制台网页登录 | `platform.claude.com` 登录后 `/api/organizations` → 有 `api` 能力的组织 → `/api/organizations/<uuid>/prepaid/credits`，`amount` 是美分 |
| OpenAI | 控制台网页登录 | 2026-11-23 账单页改版后旧接口失效，读 `settings/organization/billing/credit-grants` 页面上的「API credit balance US$…」 |
| Gemini | 谷歌账号网页登录 | 读 `aistudio.google.com/billing` 页面文字 |
| Stitch | 谷歌账号网页登录 | 读 `stitch.google.com/settings`，从指定跨域 iframe（`app-companion-430619.appspot.com`）读取每日已用及上限，换算剩余百分比。 |
| 阿里百炼、火山豆包 | 网页登录 | 没有公开接口，读页面上的余额字样（没在真站点验证过） |

## 把订阅移出去

用户没有会员的那一家（比如千问）可以从设置里移出去：`Settings.hidden` 里记成员 id。移出的不列、不检查（不起它的命令行）、不参与同步、不能派活；设置页最下面有「已移出」一行可以放回。

## 从 Mac 实用工作台导入 API（`accounts.bench()`、`importBench()`，调用 `api.bench`）

工作台是同一位作者的另一个应用，用户 2026-12-18 明说可以从它那里把已有的密钥搬过来（「直接从本机钥匙串拿」）。

- 清单（不含密钥）在它的偏好设置里：`defaults export com.calvin.macworkbench -` 的 `apiPool.v1`（一段 JSON），取 `personal` 数组里每条的 `id`、`name`、`brand`、`baseURL`、`wire`。`brand` 是 `opencode` 的不列（那是订阅）。没装工作台时清单是空的，界面上那一行不出现。
- 密钥怎么过来（用户点了「导入」才取）：
  - **优先读收件文件** `<数据目录>/import/bench-keys.json`：工作台的钥匙串条目只认工作台自己的签名，别的程序用 `security` 去读，每条都要用户输一遍钥匙串密码，所以改成由工作台自己读出来写到这里（目录 0700、文件 0600；用户也可以自己运行 `/Applications/Mac实用工作台.app/Contents/MacOS/MacWorkbench --share-api-to-sharkpool` 重新交一次）。格式 `{"version":1,"exportedAt":ISO 时间,"items":[{id,name,brand,baseURL,wire,key}]}`。只认属于当前用户、别人读不了的普通文件；交过来超过一天没取的直接删。导入成功的那条从文件里去掉，取空就删文件；当时没验过的留着下次再试。
  - 收件文件里没有的那几条才退回钥匙串：服务名 `com.calvin.macworkbench.apipool`，账户名是那一条的 `id`，`security find-generic-password -s … -a … -w`，系统自己弹窗；用户不让的跳过。
  - 两条路都一样：密钥不进日志、返回值、报错。
- 搬过来以后和手填的一样：先用免费的列模型接口验一下，再存进 `channels.json`。

## Stitch：不用命令行的工具型 API

Google Stitch 是出图 / 出界面设计的工具，接口是一个 MCP 服务（`https://stitch.googleapis.com/mcp`，请求头 `X-Goog-Api-Key`），不是聊天模型，所以不放进命令行（`Vendor.tool`、`Member.tool`）：不能当总控、不能接活、不进分工表。验密钥用 MCP 的 `initialize`（不花钱）。额度没有接口，给 `quota.page`。**agent 调用它的通道还没接**：要给各家命令行接一个带一次性口令的本机中转（密钥不交给命令行），是下一步。

## 登录官网读额度（`shared/web.ts`，外壳 `shell/src/web.ts`，后台 `Accounts.web`）

用户 2026-12-18 要的：每一家都要读得到额度，官方不给接口的「打开页面抓取」。

- 外壳替每个站点开一个单独的窗口、单独一份登录状态（只存在本机，和主窗口、和别的站点都不相通）。用户自己登录；群游不填账号、不看密码。
- 登录后外壳读页面自己的接口（在页面里同源请求，或者截取页面自己发的那一条请求的响应），只把数字（窗口百分比、金额、套餐名）经进程间消息交给后台。页面返回的别的内容不留、不进日志。
- 后台校验后存 `<dir>/web-quota.json`，并到对应成员上；24 小时没更新算过期。需要官网时跟随成员查额度，同一站点合并，最多两个站点同时静默读。官网失败后按 15、30、60 分钟退避，手动和到点检查不受限制。外壳不再用 5 分钟限流拦手动请求。登录过期了成员上标 `need`，界面给「登录官网读取」。静默读取失败保留未过期的读数，并给出检查网络、打开官网等提示。
- 后台给每次静默读取分配独立请求编号，外壳原样带回。等待 90 秒后后台直接结束该次请求并交还名额，记录超时原因。迟到回话既不能更新数值，也不能结束下一次读取。
- 外壳为各站点分别维护退出代号（见 `product/web.ts`）。退出时先取消该站点的静默读取，再清理登录状态。清理完成后后台撤销排队和正在等回复的请求，删除内存与磁盘中的官网读数，保留退出代号。旧代号的回话即使时间更晚也丢弃。
- Google AI Studio 和 Stitch 由 WebKit 读取。只在指定页面和框内匹配余额或每日积分。等待输出管道关闭后才结算，避免丢最后一行。智谱先截取页面的 quota/limit 响应，没截到时在 bigmodel.cn 同源补问。未拿到读数的原因可能是网页没加载完、要求重新登录、没有对应的字段或接口格式改变，仅凭旧日志的 fail 不能区分。
- 站点：`anthropic`、`openai`、`google`、`xai`、`aliyun`（百炼）、`volc`（豆包）、`minimaxpay`（MiniMax 按量）对应那一家 API 的余额；`kimi`、`minimax`、`workbuddy`、`qwen` 对应订阅的套餐额度（前三家先用命令行的登录令牌直接问，问不到才用这条路）。`anthropic`、`openai`、`google` 的读法是用户的工作台里实际在用的；`kimi`、`minimax`、`workbuddy`、`qwen` 照开源项目 CodexBar 的文档写；`xai`、`aliyun`、`volc`、`minimaxpay` 没有公开资料，认的是页面上的余额字样（标签后面紧跟带币种的金额才认，宁可读不出也不读错）。**真站点上的登录只有用户能做**，哪几家在真站点上验证过，以最后一次汇报为准。

## 测试

- vitest，放在源码旁边。全部用假命令、假厂商（本机 http 服务），`SHARK_HOME`、`HOME` 指到临时目录。不许真登录、真安装、真花钱，不许碰真实的 `~/.sharkpool`、`~/.baigongzhen`。
- 至少测：各家额度的解析（用上面的样例）、agy 模型合并和拼回、密钥不出现在任何返回值和日志里、加 API 时密钥不对不存、中转（Anthropic 和 OpenAI 两种协议、口令作废后 403、不跟随重定向、请求上限）、importTown、spent 到点恢复、一家卡住不耽误别家。
- 写一个只读的真机脚本 `hub/src/accounts/try.ts`：`tsx hub/src/accounts/try.ts`，用真实环境跑一遍 `check(true)`（数据目录用临时的），打印每个成员的状态、模型、额度。跑一遍把输出贴进汇报（不含账号邮箱）。
