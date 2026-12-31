// 各家命令行统一成一种用法：startRun(opts) 说一句话，等它做完。一次一个进程，会话由各家自己存着，下次带着 id 接上。
import type { Ask, Effort, Mode, Tokens, Verb, Why } from "../../../product/contract";
import type { Launch } from "../accounts/accounts";

export interface AskReq {
  kind: Ask["kind"]; title: string; detail?: string; extra?: string; why?: string;
  /** 改的文件全在项目里，而且改成什么都看得到：「改文件不问」这一档可以直接放行。 */
  plain?: boolean;
  /** 未裁剪的目标。空串表示给了无法验证的路径。 */
  targets?: string[];
  rawBytes?: number;
  cut?: number;
  /** 只有明确的单文件读取才带原始路径，不能从显示文字推断。 */
  readFile?: string;
  /** Claude 要开一个工作流。它的子 agent 跟着这一轮的权限走，所以「只出方案」时也可以问。 */
  flow?: boolean;
  /** 它自己的提问工具问上来的（Grok、Codex）。 */
  questions?: { question: string; multi?: boolean; options: { title: string; why?: string }[] }[];
}
export interface AskAns { ok: boolean; /** 不允许时顺带说的话，或者提问的回答。 */ say?: string; answers?: Record<string, string> }

export interface RunEvents {
  activity?(): void;
  retry?(attempt: number, max: number, delay: number): void;
  session(id: string): void;
  notice?(text: string): void;
  text(delta: string): void;
  think(delta: string): void;
  /** 一段话说完了，后面的另起一段。 */
  pause(): void;
  /** 一个工具调用拆成多条文件记录时，callId 指向同一次调用。 */
  step(id: string, verb: Verb, what: string, file?: string, callId?: string): void;
  /** 要跑很久的那一步换了进度，还没做完。 */
  progress?(id: string, what: string): void;
  stepEnd(id: string, ok: boolean, out: string): void;
  /** 这一轮到现在一共用了多少（累计）。 */
  tokens(t: Tokens): void;
  /** 上下文现在有多长。 */
  compact?(before?: number): void;
  context(used: number, limit?: number): void;
  /** 运行中补的那句，它读到了。 */
  heard(id?: string): void;
  /** 内部提醒的回执。写入管道不代表引擎已接收。 */
  reminded?(ok: boolean): void;
  /** 本轮开头的整批输入已由引擎确认。 */
  accepted?(): void;
  ask(q: AskReq): Promise<AskAns>;
  /** 它用了我们给的工具，返回给它看的字。 */
  call(tool: string, args: Record<string, unknown>): Promise<string>;
}
export interface Tool { name: string; description: string; inputSchema: Record<string, unknown> }
export interface RunOpts {
  /** 旧版本的发送前核验开关，保留以兼容历史调用。 */
  strictMcp?: boolean;
  /** 订阅账号让各家命令行读用户自己的 MCP 配置，API 账号隔离。 */
  userMcp?: boolean;
  /** 有服务但无说明时，启动时禁用这些服务。 */
  computerUse?: { servers: string[]; instructions?: string };
  skillRoots?: string[];
  projectFiles?: Map<string, string>;
  launch: Launch; name: string; cwd: string; prompt: string;
  /** 接着哪段说；不给就新开。 */
  session?: string;
  /** 角色说明。每次都要一字不差地带上：变一个字，前面攒的缓存就全作废。 */
  system: string;
  effort?: Effort; fast?: boolean; /** 只有 Claude 订阅认这一项；不给就是不归我们管。 */ ultracode?: boolean; mode: Mode;
  /** 按各家支持的开关精简插件、技能和 MCP。 */
  lean: boolean;
  tools: Tool[];
  on: RunEvents;
}
export interface RunEnd { silent?: boolean; /** 这台电脑的进程名额用完了，和对话、账号都没关系。 */ crowded?: true; ok: boolean; detail?: string; signal?: NodeJS.Signals; /** 发送前的配置校验未通过，不自动换会话。 */ rejected?: boolean; stopped?: boolean; why?: Why; error?: string }
/** 仅在引擎内占回显的位置，不能确认任何用户输入。 */
export const INTERNAL = "shoal-internal";
export interface Run {
  done: Promise<RunEnd>;
  /** 往正在跑的这一轮里补一句。返回 false 就是这家（或者这会儿）插不进去。 */
  say(text: string, id?: string): boolean;
  stop(): void;
}
/** 工具怎么接进去：一个小 MCP 进程把调用转给后台（bridge.ts）。 */
export interface Plug { server: string; command: string; args: string[]; env: Record<string, string>; close(): void }

export const none = (): Tokens => ({ in: 0, read: 0, write: 0, out: 0 });
export const plus = (a: Tokens, b: Tokens): Tokens => ({ in: a.in + b.in, read: a.read + b.read, write: a.write + b.write, out: a.out + b.out });
/** 有的家「输入」里已经算上了缓存的那部分，有的没有：总数对得上哪种就按哪种。 */
export function split(input = 0, output = 0, read = 0, write = 0, sum?: number): Tokens {
  const inside = sum !== undefined ? Math.abs(sum - (input + output)) <= Math.abs(sum - (input + output + read + write)) : read <= input;
  return { in: Math.max(0, inside ? input - read - write : input), read, write, out: output };
}
