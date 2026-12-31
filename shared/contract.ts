// 前后端共用的约定，唯一事实源。时间一律是毫秒时间戳，token 一律是个数（不是千）。
//
// 层级：项目 → 总控 → 主对话（和接出来的追问）→ 子 agent 的对话 → 一件件活。
// 「线」（thread）是一串能看的内容：主对话一条，每个子 agent 对话一条。线的 id 就是 Talk.id 或 Ses.id。
import type { FileInfo } from "./files";
import type { RemoteState } from "./remote";
import type { Water } from "./waters";

export type Lang = "zh" | "en";
/** 动手前问不问：每次都问 / 改文件不问 / 只出方案 / 都不问。 */
export type Mode = "ask" | "edits" | "plan" | "bypass";
export const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
export type Effort = (typeof EFFORTS)[number];
/** 哪家的命令行。 */
/** Cursor 不单列：2026-11-30 起官方把它并进了 Grok Build（桌面应用就是原来的 Cursor，命令行统一成 grok），所以算在 grok 这一家里。 */
export type Harness = "claude" | "codex" | "gemini" | "grok" | "opencode" | "kimi" | "qwen" | "minimax" | "workbuddy" | "zcode";
/** 能当总控的四家。 */
export const LEADS: readonly Harness[] = ["claude", "codex", "gemini", "grok"];

// ---------- 成员：订阅、API、自建 agent ----------

export interface Model { id: string; name: string; efforts?: Effort[]; /** 上下文窗口。 */ ctx?: number }
/** 订阅的一个额度窗口。left 是剩余百分比。 */
export interface Win { name: "2h" | "5h" | "day" | "week" | "month"; left: number; reset?: number; /** 估出来的，不是官方给的数。 */ guess?: boolean }
export type MemberState = "ready" | /** 装了没登录 */ "login" | /** 没装 */ "missing" | "checking" | /** 用不了，原因在 why */ "off";
/** 一家工具在本机的一种形态（命令行，或者桌面应用）：装了没、哪一版。版本读不到就不带。 */
/**
 * bundled：这份命令行是那一家桌面应用自带的（Claude 桌面端、ChatGPT、OpenCode 里的那份），跟着桌面应用更新，不单独更新。
 * latest：什么时候确认过装着的这一版就是最新的（点过「检查更新」，官方脚本装回来还是这一版，或者刚更新完）。一天之内界面写「已是最新」，不再给更新按钮。
 */
export interface Tool { has: boolean; version?: string; bundled?: boolean; latest?: number }
export interface Member {
  id: string;
  kind: "sub" | "api" | "agent";
  /** 用哪家的图标、颜色和鲨鱼：AIS 里的 id。 */
  base: string;
  name: string;
  /** 订阅叫什么；API 是从哪家走。 */
  plan?: string;
  /** 干活时用哪家的命令行。 */
  harness: Harness;
  models: Model[];
  state: MemberState;
  why?: string;
  wins?: Win[];
  money?: { left?: number; unit: string; at?: number; note?: string };
  /**
   * 额度（wins、money）是从哪条路读来的、什么时候读的。没有这一项就是还没读过。
   * cli：那一家自己的命令行给的；api：拿用户填的密钥问官方接口；web：这一家两样都不给，要在应用里打开它的官网登录一次，之后由应用读页面自己的接口（见 shared/web.ts）。
   * cli 也包括「用那一家命令行存在本机的登录去问它的官方接口」（Kimi、MiniMax、WorkBuddy：命令行自己不给查，用户 2026-12-18 明说可以这么读）。
   * need：走 web 的这一家还没登录官网（或登录过期了），所以现在没有数。page：官网上看额度的页面，读不出数的几家只能打开它。
   * none：问过了，没有数可给——自己填地址的 API 是接口不给余额（界面写「不提供余额」）；订阅是登录着但账号没有这一家的编程套餐（Kimi 的官方接口这时回空，界面写「未开通套餐」）。
   */
  quota?: { via?: "cli" | "api" | "web"; at?: number; need?: boolean; page?: string; none?: boolean };
  /** 选「动手前问我」时，它其实不会来问的那些。 */
  note?: string;
  /** 撞到额度了，到这个时间之前不派给它。 */
  spent?: number;
  /** 订阅那一家的命令行和桌面应用，各看各的：群游干活靠的是命令行，桌面应用只是让用户在那边也看得到。那一家没有这种形态就不带这一项。 */
  cli?: Tool; app?: Tool;
  /** API：放进哪家命令行里跑（harness）之外，还能换成哪几家；按推荐的先后。 */
  harnesses?: Harness[];
  /** 不是模型，是给 agent 用的工具（比如 Google Stitch 出图）：不放进命令行，不能当总控、不能接活、不进分工表。 */
  tool?: boolean;
  /** 自建 agent：在某个成员上加一份固定说明。call：总控能不能派活给它。 */
  agent?: { of: string; model: string; effort: Effort; job: string; call: boolean };
}
/** 能接 API 的厂商。custom 要自己填地址。 */
/** harnesses：这家的 API 能放进哪几家命令行里跑，按推荐的先后（Anthropic 的接口只能进 Claude、OpenCode）。API 自己干不了活，得有一家命令行替它读写文件、跑命令。 */
/** tool：这家给的不是模型而是工具（Stitch），不用选命令行。 */
export interface Vendor { id: string; name: string; base: string; keyUrl?: string; custom?: boolean; harnesses: Harness[]; tool?: boolean }
/**
 * 替用户装、更新、登录某一家的命令行或桌面应用。只有用户点了才做；装什么、从哪下、怎么登录全写死在后台的清单里，请求里只说「哪一家、哪种形态、哪一步」。
 * 命令行跑官方安装脚本和官方登录命令；桌面应用只从官方地址下，核对苹果签名和公证后放进「应用程序」，已经有的不覆盖。登录由官方工具自己弹浏览器，群游不填账号、不碰凭据、不替用户同意条款。
 */
export interface Setup {
  who: string; form: "cli" | "app"; step: "install" | "update" | "login";
  state: "run" | "ok" | "fail";
  /** 进行到哪一步，或者为什么没成：一句给人看的话。 */
  note?: string;
  /** 官方登录命令给出的登录页和设备码，原样转给用户。 */
  url?: string; code?: string;
  at: number;
}

// ---------- 分工表 ----------

/** effort：派给它的活用几档推理强度。不写就由总控每次按难度定。 */
export interface Slot { who: string; model?: string; effort?: Effort }
export interface Lane {
  id: string; name: string; hint: string;
  /** 一起接这类活的，最多三个。auto：总控挑一个；all：每次都派给全部。 */
  team: Slot[]; how: "auto" | "all";
  /** team 里有人用不了，按顺序从这里补。 */
  spare: Slot[];
}
export const MOST = 3;
/** 一段对话自己的分工可以多排几个：只影响这一段，分工表那张图的格子不受牵连。 */
export const TALK_MOST = 6;

// ---------- 项目和对话 ----------

export type State = "wait" | "work" | "done";
/** 对话为什么断在这里。 */
/** plan：账号登录着，但它的套餐现在不含这一项（到期了、降级了）。重新登录没用，要去那家续费或升级。 */
export type Why = "you" | "lead" | "quota" | "net" | "quit" | "login" | "error" | "plan";

/** 共同记忆里的一条：一句话，或者一个文件（text 是路径）。 */
export interface Memo { id: string; text: string; at: number; from?: string; file?: boolean; off?: boolean }
export interface Project {
  id: string; name: string; path: string; desc?: string;
  /** 总控是谁。换了只管新开的对话。 */
  boss: string;
  /** quiet：归档了（原来叫「收起」，2026-12-18 用户改叫归档）。只是在群游里收起来，不动文件夹，也不动各家的记录；归档的项目不参与同步，同步也不会把它再带回来。 */
  at: number; pinned?: boolean; quiet?: boolean;
  memo: Memo[];
  /** 对话说完，总控自己往共同记忆里记一条。 */
  keep: boolean;
  /** 最近 30 天每天用的 token，键是 2026-12-18 这样的日期。 */
  spend: Record<string, number>;
  /** 文件夹不在原来的地方了（挪走、改名、盘没插）。这时发不了话，要用 project.set 的 path 重新指一下。 */
  lost?: boolean;
  /** 不是用户自己加的：同步对话时发现这个文件夹里在别处开过对话，自动建的。 */
  found?: boolean;
}

/** 四种 token 分开记：缓存读只算一成钱，混在一起看不出省没省。 */
export interface Tokens { in: number; read: number; write: number; out: number }
export const total = (t: Tokens) => t.in + t.read + t.write + t.out;

/** 一个子 agent 的对话。同一个 agent 先续用原来的，装满了才开下一个。 */
export interface Ses {
  id: string; who: string; n: number; model: string; effort: Effort;
  /** 上下文用掉多少；cap 是到多少就换新的。 */
  used: number; cap: number; full?: boolean; at: number;
  /** 在项目外的哪个文件夹里干活；没填就是项目文件夹。 */
  dir?: string;
  /** 不是群游开的：从别处（Claude 桌面端、终端）的对话记录里读到的派活。只能看，不能接着派、停、重试。 */
  ext?: boolean;
}
/** 派出去的一件活。 */
export interface Job {
  id: string; ses: string; who: string; lane: string;
  /** 派到项目外的哪个文件夹；没填就是项目文件夹。 */
  dir?: string;
  title: string; state: State;
  /** 总控写给它的话。 */
  task: string;
  skills?: string[];
  /** 交回来的结论，最多 400 字；全文在它那条线的最后一句。 */
  result?: string;
  steps: number; files: string[];
  /** 同一件事派给了几个人时，一样的 pair。 */
  pair?: string;
  from: number; to?: number;
  /** 没做完就断了。 */
  cut?: Why;
  /** 做到一半额度用完，停在这儿等恢复。until：预计什么时候恢复，说不准就没有。 */
  hold?: { until?: number };
  tokens: Tokens;
  /**
   * 别处派的（从对话记录里读到的，2026-12-18 用户要在对话里看到派活的痕迹）：
   * agent 是总控用子 Agent 派的（Claude 的 Agent 工具，codex-worker、antigravity-worker……），cli 是在终端里跑别家命令行派的。只能看。
   */
  ext?: "agent" | "cli" | "mcp";
}
/** 从什么时候起，这一位用这个模型、这档强度当这段对话的总控。 */
export interface Lead { at: number; who: string; model: string; effort: Effort }
/** 人介入的时刻，画时间轴用。文字最多 80 字。 */
/** job：是哪件活停下来问的；总控自己问的没有这一项。 */
export interface Mark { at: number; kind: "say" | "ask" | "cut"; who: string; text: string; reply?: string; why?: Why; job?: string }

export interface Talk {
  id: string; project: string; title: string;
  /** split：boss 是总控，按分工表派活；solo：boss 自己做，不派。 */
  mode: "split" | "solo"; boss: string;
  model: string; effort: Effort; perm: Mode;
  /** 总控先后用过的模型和推理强度。总控是谁，一段对话定了就不换（boss）；能换的只有它的模型和强度。第一条是开头的。老记录没有这一项，就是一直没换过。 */
  leads?: Lead[];
  /** 这段对话自己的分工：发第一句时照当时的分工表记下，之后只认这一份，再改分工表也不跟着变。没有就是旧对话，还没再发过话，先照分工表来。 */
  lanes?: Lane[];
  /** 上面那份是照分工表记下的，人没在这段对话里调过（恢复默认也算）。人一调就去掉。各端的「已调整」看它，不能只跟现在的分工表比：分工表一改，没调过的对话也会不一样。老记录有 lanes 又没有这一项，就是调过的。 */
  stock?: true;
  /** 总控那一家自己的会话号。订阅的对话落在那一家自己的目录里，终端里接着说、在桌面应用里打开，认的都是它。走 API 的对话在隔离的目录里，别处看不到，没有这一项。 */
  native?: string;
  /** 是从别处开的对话接过来的（见 Outside）。 */
  adopted?: boolean;
  /** 这会儿正在别处（终端或桌面应用）回复。这时在这里发话，两边同时往一段里写，记录会岔开，所以先不让发。 */
  away?: boolean;
  /** 从哪段主对话接出来的追问。现在不再新建追问，这一项只有早先的记录里有，照旧认。 */
  from?: { id: string; at: number };
  gone?: "archived" | "deleted";
  state: State; at: number; touched: number;
  ses: Ses[]; jobs: Job[]; marks: Mark[];
  /** 每一回合从什么时候到什么时候：从你开口，到全部做完或者断掉。没有 to 就是还在做。 */
  rounds: { from: number; to?: number }[];
  /** 总控自己的上下文。 */
  used: number; cap: number;
  /** 每个成员在这段对话里用了多少。 */
  tokens: Record<string, Tokens>;
  /** 最后一句结论，搜索和总览里用。 */
  end?: string;
  /** 你上次看这段对话是什么时候。做完的时间比它晚，就是有新结果还没看（见下面的 unread）。 */
  seen?: number;
  /** 标题是自动起的。你改过名就没有这一项，总控也不再替你起。 */
  auto?: boolean;
}
/** 做完了、你还没看过。正在做的、等你点头的不算，它们各有各的记号。 */
export const unread = (k: Talk): boolean => k.state === "done" && !k.gone && k.seen !== undefined && (k.rounds.at(-1)?.to ?? 0) > k.seen;

// ---------- 一条线上的内容 ----------

export type Verb = "read" | "edit" | "run" | "search" | "web" | "think" | "tool";
export interface Step { id: string; at: number; verb: Verb; what: string; /** 没填是还在做。 */ ok?: boolean; out?: string }
export type Note =
  /** 上下文装满，带着结论换了一段新的。2026-12-18 起主对话不再这样做（各家自己会压缩），只剩旧记录里有。 */
  | { k: "renew"; used: number }
  /** 那一家自己把上下文压缩了（Claude 的自动压缩、Codex 的 compact……）；before 是压缩前用了多少 token。 */
  | { k: "compact"; before?: number }
  /** 从别处读进来的对话太长，最早的 n 条没读进来。 */
  | { k: "older"; n: number }
  /** 原来那位用不了，换人接着做。 */
  | { k: "swap"; from: string; to: string; why: Why }
  /** 应用中途退出过，这里是自动接上的地方。 */
  | { k: "back" }
  /** 开头带上了什么。 */
  | { k: "bring"; notes: number; files: number; talk?: string }
  /** 从这一轮起总控换了模型或推理强度（from 和 to 是同一位；早先允许中途换人时留下的记录里两个不一样）。 */
  | { k: "lead"; from: string; to: string; model: string; effort: Effort };
export type Item = { id: string; at: number } & (
  | { t: "me"; text: string; files?: string[];
      /** 排着队还没送过去：送过去之前能撤回、能改。 */ wait?: boolean;
      /** 排着的时候：能插进正在做的这一轮（它下一步动手时送过去）；不带是等这一轮说完才发。 */ soon?: boolean;
      /** 是在它做着的时候插进去的。 */ mid?: boolean }
  /** by：是谁说的（子 agent 的线里，总控写的任务 by 是总控）。 */
  | { t: "say"; text: string; by?: string; live?: boolean }
  | { t: "steps"; list: Step[] }
  | { t: "team"; jobs: string[] }
  | { t: "picked"; who: string; ask: string; text: string }
  | { t: "end"; ms: number; jobs: number; files: number }
  | { t: "cut"; why: Why; text: string; /** 已经从这里接着做了。 */ done?: boolean }
  | { t: "memo"; text: string; kept: string }
  | { t: "note"; note: Note }
);
export type ItemOf<T extends Item["t"]> = Extract<Item, { t: T }>;

// ---------- 要人拿主意的 ----------

export interface Ask {
  id: string; project: string; talk: string; job?: string;
  /** 谁在问；by：是谁派给它的。 */
  who: string; by?: string; at: number;
  kind: "run" | "edit" | "tool" | "choice";
  /** 命令、文件、工具名，或者问题。 */
  title: string;
  /** 全部内容：改动前后、完整命令、会改变效果的参数。 */
  detail?: string; extra?: string;
  /** 它给的理由。 */
  why?: string;
  options?: { title: string; why?: string; best?: boolean }[];
  multi?: boolean;
  /**
   * 选「不再问」会记到哪个项目：活实际在哪个项目的文件夹里干就是哪个，由后台算好，各端照着显示。
   * 没有就是记不了，各端都不给「这段对话里都允许」和「本项目始终允许」。
   */
  area?: { id: string; name: string; path: string };
  /** 原文太长、这里只放得下前面一段时，没放进来的字数。各端要写明，不给「不再问」；手机上不能允许，回电脑看。 */
  cut?: number;
  /**
   * 已经收下这个「不再问」，正在存。存的这一会儿别的答复一概退回，各端写「正在处理」、不给按钮。
   * 存好了撤卡；没存上就去掉这一项，卡还在，由人重新选。
   */
  saving?: "talk" | "always";
}
/** talk：只在这一段主对话里（连同它派出去、在同一个项目里干的活），这位动手不再问；always：这个项目里，这位动手不再问。 */
export interface Reply { id: string; do: "yes" | "talk" | "always" | "no" | "choose"; text?: string; picks?: string[] }

// ---------- 整个应用 ----------

export interface Settings {
  lang: Lang; theme: "dark" | "light";
  /**
   * 用哪套字体，没写当 serif。serif：界面用内置的无衬线、对话正文用内置的衬线（Claude 那种搭配）；sans：全部用内置的无衬线；system：系统自带的（苹方）。
   * 内置字体在 app/fonts/，都是可以随应用分发的开源或免费商用字体。
   */
  font?: "serif" | "sans" | "system";
  /** 水色，见 waters.ts。没写当 tide（跟着时间走）。 */
  water?: Water;
  /**
   * 把分工表写进各家的全局规则（Claude 的 ~/.claude/CLAUDE.md、Codex 的 ~/.codex/AGENTS.md……）：用户在终端、桌面应用里派活时也按群游的分工表来（2026-12-18 用户要的）。
   * 只写一小段带标记的话，分工表一改就跟着改；关掉就把那一段删掉，文件别的内容一个字不动。没写当关着。
   */
  spread?: boolean;
  /** 用户从设置里移出去的订阅（成员 id）：不列、不检查、不能派活，比如没有会员的那一家。放回来就从这里去掉。 */
  hidden?: string[];
  /**
   * 原来是「上下文用到百分之几就带着结论换新的」。2026-12-18 用户定：主对话不再自己换新，交给各家自己的自动压缩（Claude、Codex 都会），设置页也不再有这一项。
   * 只剩派出去的活还用它判断「这段子会话快满了，新活换一段」，后台用固定值，这个字段只为读旧数据留着。
   */
  full: number;
  /** 只带干活要用的工具，不带各家自己的插件和技能。 */
  lean: boolean;
  /**
   * 各家怎么同步，键是订阅的 id（claude、codex……）。没写的当 auto。
   * auto：自己对齐——在终端、桌面应用里新开的或接着说的对话自己出现在群游里，群游里说完的也交给那一家的桌面应用；
   * manual：点了那一家的「同步」才对齐一次。
   */
  sync?: Record<string, "auto" | "manual">;
  /** 早先的总开关（只管 Claude 桌面端）。现在看 sync；老设置里写着 false 的，读进来时当成 claude 设了 manual。 */
  handoff?: boolean;
}
/** 某一家最近一次同步。got：新接进来几段；grew：已有的对话里补上别处新说的话的有几段。 */
/** made：这一轮自动建了几个项目（发现别处有对话的文件夹还不是项目）。 */
export interface Sync { who: string; state: "run" | "ok" | "fail"; at: number; got?: number; grew?: number; made?: number; note?: string;
  /** 只有 Claude：说完一轮能不能自动刷新它的桌面端（要群游有辅助功能权限）。还没看过就不带。 */ reload?: boolean }
/**
 * 在别处开的对话：同一个项目文件夹里，用户在终端或那一家的桌面应用里自己开的，还没接进群游。
 * 列得出的各家见 shared/reach.ts；对各家的记录只读。
 */
export interface Outside {
  who: string; id: string; title: string; at: number;
  /** 这会儿正在那边回复。这时接过来，两边同时往一段里写，记录会岔开，所以先不让接。 */
  busy?: boolean;
}
/** talk：只管这一段主对话，删掉那段对话时一起收回；没有就管整个项目。 */
export interface Trust { id: string; project: string; who: string; at: number; talk?: string }
/** cloudflared 下载状态。没有下载任务时不带，取消时为 null。 */
export interface RemoteInstall { state: "downloading" | "verifying" | "ready" | "error"; text?: string; progress?: number }
export interface AppState {
  settings: Settings; members: Member[]; vendors: Vendor[]; lanes: Lane[];
  projects: Project[]; talks: Talk[]; asks: Ask[]; trusts: Trust[];
  /** 最近 30 天每天每个成员用掉的 token。 */
  days: Record<string, Record<string, Tokens>>;
  remote: RemoteState;
  remoteInstall?: RemoteInstall | null;
  /** 正在做和刚做完的安装、更新、登录；每家每种形态只留最近一条。 */
  setups: Setup[];
  /** 百工镇里接好的、可以搬过来的 API。只有名字。 */
  town: { id: string; name: string }[];
  /** Mac 实用工作台里接好的、可以搬过来的 API（同一个作者的另一个应用，密钥在它的钥匙串条目里）。只有名字。没装工作台就是空的。 */
  bench: { id: string; name: string }[];
  /** 各家最近一次同步，每家只留一条。 */
  syncs: Sync[];
  /** 分工表写进各家全局规则的情况（spread 开着才有）：哪一家、哪个文件、写上没有，没写上的原因。 */
  spread?: { who: string; file: string; ok: boolean; why?: string }[];
}
export type Push =
  | { t: "hello"; state: AppState }
  | ({ t: "set" } & Partial<Omit<AppState, "projects" | "talks">>)
  | { t: "project"; project: Project } | { t: "project-gone"; id: string }
  | { t: "talk"; talk: Talk } | { t: "talk-gone"; id: string }
  /** 加一条，或者把同 id 的整条换掉；at 变了的（排队的话送过去了）挪到最后。 */
  | { t: "item"; thread: string; item: Item }
  | { t: "item-gone"; thread: string; id: string }
  /** 往一句话后面接字。from 是接在第几个字后面：和刚取回来的全文对得上，不会重也不会漏。 */
  | { t: "add"; thread: string; id: string; from: number; text: string }
  | { t: "step"; thread: string; id: string; step: Step }
  /** 后来才知道没成的事（比如登录没登上）。 */
  | { t: "oops"; text: string };

/** 技能 = 含 SKILL.md 的文件夹。who 是各家命令行的 id，公共文件夹 ~/.agents/skills 记作 "agents"。 */
export interface SkillAt {
  who: string;
  dir: string;
  link: boolean;
  /** 内容和主份一致。 */
  same: boolean;
  /** 自己的文件夹里没有，是靠这个文件夹（相对主目录）读到的。 */
  via?: string;
}
export interface Skill {
  /** 文件夹名：同名合成一条，也是后面各个接口认的名字。 */
  name: string;
  /** SKILL.md 开头写的 name，和文件夹名不同时才有。 */
  title?: string;
  desc: string;
  version?: string;
  /** 主份的真实路径。 */
  home: string;
  files: number;
  size: number;
  /** 内容指纹。 */
  mark: string;
  at: SkillAt[];
  /** 各份内容不一致。 */
  differ: boolean;
}
export interface SkillBook {
  /** here：那一家的上级文件夹在不在。 */
  agents: { who: string; dir: string; here: boolean }[];
  skills: Skill[];
}
/** ok 为假时 note 是给人看的原因，不抛错。moved：整份挪走后放在哪，可以自己拿回来。 */
export interface SkillDone { ok: boolean; note?: string; moved?: string }

/** 界面 → 后台：POST /api/<名字>，参数和回话都在这里。失败时回 {error}，是一句给人看的话。 */
export interface Calls {
  "project.add": [{ path: string; name?: string; boss: string; desc?: string; memo?: string[] }, { id: string }];
  /** path：文件夹挪了地方，重新指过去。 */
  "project.set": [{ id: string } & Partial<Pick<Project, "name" | "desc" | "boss" | "pinned" | "quiet" | "keep" | "path">>, object];
  "project.drop": [{ id: string }, object];
  "memo.add": [{ project: string; text: string; file?: boolean }, { id: string }];
  "memo.set": [{ project: string; id: string; text?: string; off?: boolean }, object];
  "memo.drop": [{ project: string; id: string }, object];
  /** to：same 是接着 talk 说，new 是另开一段。原来还有「追问」（带着结论从 talk 接出一段），用户两次没看懂这个概念，拿掉了：接着说就是接着说，上下文满了后台自己带着结论换新的。 */
  /** lanes：这段对话自己的分工；null 是放回分工表；不带就是不动。 */
  "talk.send": [{ project: string; to: "same" | "new"; talk?: string; mode: "split" | "solo"; boss: string; model: string; effort: Effort; perm: Mode; text: string; files?: string[]; lanes?: Lane[] | null }, { talk: string }];
  /** 不说话，只改这段对话接下来怎么分工（和总控用的模型、强度）。马上记下：正在做的那一回合里，后面再派的活就按新的来。总控是谁不能改：要换就新开一段。 */
  "talk.plan": [{ talk: string; model?: string; effort?: Effort; lanes?: Lane[] | null }, object];
  /** 还在排队的那句不发了，原话还回来。 */
  "talk.unsay": [{ talk: string; item: string }, { text: string }];
  /** 这个项目的文件夹里，在别处开的、还没接进来的对话。打开项目总览时问一次，不常驻推送。 */
  "outside.list": [{ project: string }, { list: Outside[] }];
  /** 接进来：在群游里成为一段主对话，把那边说过的话读进来；以后在这里接着说，用的还是那边同一段。那边正在回复的不接。 */
  "talk.adopt": [{ project: string; who: string; id: string }, { talk: string }];
  /**
   * 这段对话在别处怎么接着做。terminal：在终端里接着说的整条命令（进到项目文件夹再接上那一段）；app：能在哪个桌面应用里打开（没有就是那一家没有这个办法，或者没装）。
   * 没有 native 的对话（走 API 的、还没说过话的）两样都没有。
   */
  "talk.where": [{ talk: string }, { terminal?: string; app?: string }];
  /** 在那一家的桌面应用里打开这段对话。 */
  "talk.show": [{ talk: string }, object];
  /**
   * 把这一家在终端、桌面应用和群游里的对话对齐一遍；不写 who 就是所有设成自动的。马上回话，进展从 syncs 推过来。
   * 对齐做三件事：别处新开的对话接进来；接进来的、群游里开的对话，在别处接着说了的，把新说的话补上；群游里说完的交给那一家的桌面应用（做得到的那几家）。
   */
  "sync.run": [{ who?: string }, object];
  "talk.stop": [{ talk: string }, object];
  "talk.resume": [{ talk: string }, object];
  /** 不等额度恢复了，按分工表改派给下一位。 */
  "talk.move": [{ talk: string; job: string }, object];
  /** 只停这一件活，别的照做。 */
  "job.stop": [{ talk: string; job: string }, object];
  /** seen：你正看着这段对话。 */
  "talk.set": [{ id: string; title?: string; gone?: "archived" | "deleted" | null; seen?: true }, object];
  "thread": [{ id: string }, { items: Item[] }];
  /** 对话里提到的文件在不在、多大；相对路径按项目文件夹算。顺序和问的一样，没有的是 null。 */
  "file.look": [{ project: string; paths: string[] }, { list: (FileInfo | null)[] }];
  "answer": [Reply, object];
  "trust.drop": [{ id: string }, object];
  "lanes.set": [{ lanes: Lane[] }, object];
  "settings.set": [Partial<Settings>, object];
  /** 重新问一遍各家。soft：只是想要新一点的额度（界面开着时每分钟问一次、窗口回到前面时问一次）——离上次不到 45 秒就不问；不带 soft 是用户点了「重新检查」，马上全问。 */
  "member.check": [{ soft?: boolean }, object];
  "member.login": [{ id: string }, object];
  "api.add": [{ vendor: string; key: string; name?: string; url?: string; model?: string; harness?: Harness }, { id: string }];
  "api.drop": [{ id: string }, object];
  /**
   * 改一条 API：harness 是换一家命令行来跑（只能换成它能进的、本机装了的）；
   * mgmt 是 xAI 的管理密钥（Management key，和普通 API 密钥不是一把），只用来读余额，null 是删掉。和普通密钥一样只存在本机、不进任何返回值。
   */
  "api.set": [{ id: string; harness?: Harness; mgmt?: string | null }, object];
  /** 装、更新、登录某一家（见 Setup）。马上回话，进展从 setups 推过来。 */
  "tool.setup": [{ who: string; form: "cli" | "app"; step: "install" | "update" | "login" }, object];
  /** 停掉正在做的那一件（比如登录页开着不想登了）。 */
  "tool.stop": [{ who: string }, object];
  /** 打开这一家的桌面应用。 */
  "tool.open": [{ who: string }, object];
  "api.town": [{ ids: string[] }, object];
  /** 把工作台里的这几条搬过来。密钥由系统的钥匙串交出来——系统会弹窗问用户让不让读，一条问一次；用户不让的那条就跳过。added：搬过来几条；skipped：没搬的那几条的名字。 */
  "api.bench": [{ ids: string[] }, { added: number; skipped: string[] }];
  "agent.add": [{ name: string; of: string; model: string; effort: Effort; job: string }, { id: string }];
  "agent.set": [{ id: string; call?: boolean; name?: string; job?: string; model?: string; effort?: Effort }, object];
  "agent.drop": [{ id: string }, object];
  /** address：有好几个局域网地址时用哪一个；不是本机现有的地址就当没给。 */
  "remote.start": [{ via: "tunnel" | "lan" | "fixed"; address?: string }, object];
  "remote.install": [object, object];
  "remote.install.cancel": [object, object];
  /** keep：允许，并且记住这台手机（只有固定地址能记）。 */
  "remote.decide": [{ ok: boolean; keep?: boolean }, object];
  /** 建固定地址。马上回话，进度看 remote.fixed.state。 */
  "remote.fixed": [{ host: string }, object];
  "remote.unfix": [object, object];
  /** 让 cloudflared 打开浏览器登录 Cloudflare。登录好了 remote.login 变成 true。 */
  "remote.cf": [object, object];
  "remote.always": [{ on: boolean }, object];
  "remote.forget": [{ id: string }, object];
  "remote.stop": [object, object];
  "remote.perm": [{ what: "screen" | "input" }, object];
  "skills.list": [object, SkillBook];
  /** on 为真：在那一家的文件夹里建软链接指向主份。为假：软链接只删链接，真实副本整个挪到数据目录的 skills-off（不删）。 */
  "skills.set": [{ name: string; who: string; on: boolean }, SkillDone];
  /** 给所有装了、还读不到这个技能的家各启用一次。 */
  "skills.sync": [{ name: string }, { list: (SkillDone & { who: string })[] }];
  /** 各份不一致时以 from 那家的为准，其他真实副本挪走换成软链接。 */
  "skills.unify": [{ name: string; from: string }, SkillDone];
  "skills.read": [{ name: string }, { text: string }];
  /** 把一个含 SKILL.md 的文件夹复制进公共文件夹。 */
  "skills.add": [{ path: string }, { name: string }];
}
export type Call = keyof Calls;
export const KEY_HEADER = "x-shark-key";
