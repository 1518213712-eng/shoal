// 分工表导出给外部会话使用。
import { isStitch } from "../accounts/stitch";
import { installed } from "../spread/targets";
import fs from "node:fs";
import path from "node:path";
import type { Harness, Lane, Member, Slot } from "../../../product/contract";

// 2026-12-18 改名群游：新写的用新标记，旧标记（鲨鱼池）照样认得，写的时候整段换成新的
export const legacy = { prefix: "<!-- 鲨鱼池分工表：开始", end: "<!-- 鲨鱼池分工表：结束 -->" };
export const prefix = "<!-- 群游分工表：开始";
export const start = prefix + "（由群游维护：分工表一改这里跟着改；要停用，在群游的分工表页关掉「写进各家的全局规则」） -->";
export const end = "<!-- 群游分工表：结束 -->";

// ZCode 客户端自带的命令行离开客户端跑不起来（缺它的配置和数据库，2026-12-19 实测），外面的会话派不出去
const stuck = (m: Member) => m.harness === "zcode" && !!m.cli?.bundled;
const design = "Google Stitch · 只出界面设计图（截图和网页代码），不写代码：用你那边接好的 Stitch MCP 工具（create_project、generate_screen_from_text）；没接 Stitch MCP 就跳过";
const usable = (m?: Member) => !!m && ((installed(m) && !m.tool) || isStitch(m)) && m.state === "ready" && !stuck(m) && !(m.spent && m.spent > Date.now());

/**
 * 额度见底：哪个窗口剩不到 5%（和群游自己派活时的门槛一样），返回最晚恢复的时刻（不知道就是 0），没见底返回 undefined。
 * 过了恢复时间的窗口不算。只写进 dispatch.md（每次派活前重读）；各家的全局规则只在会话开头读一次，额度一变就改反而误导，不写。
 */
export function dry(m: Member | undefined, now: number): number | undefined {
  const low = (m?.wins ?? []).filter((w) => w.left < 5 && !(w.reset && w.reset <= now));
  return low.length ? Math.max(0, ...low.map((w) => w.reset ?? 0)) : undefined;
}
function clock(at: number, now: number) {
  const d = new Date(at), hm = d.toLocaleTimeString("zh-CN", { hour12: false, hour: "2-digit", minute: "2-digit" });
  return d.toDateString() === new Date(now).toDateString() ? hm : `${d.getMonth() + 1}/${d.getDate()} ${hm}`;
}
/** 几个窗口里剩得最少的那个（取整）；过了恢复时间的窗口不算，读不到额度的返回 undefined。 */
export function leftOf(m: Member | undefined, now: number): number | undefined {
  const wins = (m?.wins ?? []).filter((w) => !(w.reset && w.reset <= now));
  return wins.length ? Math.round(Math.min(...wins.map((w) => w.left))) : undefined;
}
const dryText = (at: number, now: number) => (at ? `额度用完，${clock(at, now)} 恢复` : "额度用完");

const line = (s: string) => s.replace(/[\r\n\u2028\u2029]+/g, " ").replaceAll("<!--", "＜!--");

export function rules(who: Harness, lanes: Lane[], members: Member[], doc: string) {
  doc = line(doc);
  const by = new Map(members.map(m => [m.id, m]));
  const order = lanes.map(l => {
    const names = [...l.team, ...l.spare].map(s => {
      const m = by.get(s.who);
      if (isStitch(m)) return design + (usable(m) ? "" : "（现在用不了）");
      const model = s.model ? m?.models.find(x => x.id === s.model)?.name ?? s.model : m?.models[0]?.name;
      // 模型名本身带着厂商名的（「Grok 4.7」）不再重复写一遍「Grok」
      const name = m?.name ?? s.who;
      return (model && model.toLowerCase().startsWith(name.toLowerCase()) ? model : [name, model].filter(Boolean).join(" ")) + (usable(m) ? "" : "（现在用不了）");
    });
    return line(`  - ${l.name}：${names.join(" → ") || "自己做"}`);
  });
  const when = "派不派只比总控（你）自己的额度：写任务说明加核对结果，比自己读文件、动手、跑检查省，就派，简单改动也一样；自己做更省的才自己做，比如纯问答、改哪里已经清楚的一两步。子 agent 花多少不算在内。";
  const read = `派给谁、用哪个模型，以 ${doc} 为准：每次派活前重读，不凭记忆；和别的分工表（比如百工镇的）冲突时以它为准。每类活列的是候选，按活的难度挑合适的模型，再按 ${doc} 里写的剩余额度权衡，用完的跳过。`;
  const fallback = "都用不了时，你自己接着做完，回复里说一句哪个没用上。";
  const how = who === "claude" ? `用 Agent 工具开子 Agent，或者 codex-worker、antigravity-worker 子 Agent；其余几家在项目目录里跑它们的命令行，命令见 ${doc}。` : `在项目目录里跑对方的命令行，命令见 ${doc} 的「从命令行派」。`;
  const check = "派出去写清任务和验收标准；交回的结果要核对，不过关退回。";
  // 分工表最多二十类，合并说明也要给每类留一行。
  const body = order.length > 16
    ? ["- " + when + read + fallback + "现在的候选（按用户的偏好排）：", ...order, "- 怎么派：" + how + check]
    : ["- " + when, "- " + read, "- 现在的候选（按用户的偏好排）：", ...order, "- " + fallback, "- 怎么派：" + how, "- " + check];
  return [start, "## 派活", ...body, end].join("\n");
}

const EFFORT: Record<string, string> = { low: "低", medium: "中", high: "高", xhigh: "很高", max: "最高" };

/** 外面的 Claude 会话手里有什么工具，就照什么说：Claude 用子 Agent，GPT、Antigravity 有专门的子 Agent，其余几家起它们自己的命令行。 */
function how(m: Member): string {
  switch (m.kind === "sub" ? m.harness : "") {
    case "claude": return "用 Agent 工具开子 Agent，model 选下面写的那个（fable / opus 很贵，留给难活；sonnet / haiku 便宜）";
    case "codex": return "用 codex-worker 子 Agent，提示词开头写一行 model: <下面写的模型 id>";
    case "gemini": return "用 antigravity-worker 子 Agent，提示词开头写一行 model: <下面写的模型 id>-<强度，如 medium / high>";
    default: return m.kind === "sub" ? "在项目目录下运行命令行：" + command(m) : "";
  }
}

/** 这一次写分工表时，各家程序写成什么（不在 PATH 上的写全路径）；dispatchText 开头设好。 */
let prog: (h: Harness) => string | undefined = () => undefined;

// 参数都在本机看各家 --help 核对过（2026-12-19）；要改文件的那一档写在前面，只看不改的写在后面
function command(m: Member): string {
  const p = (name: string) => prog(m.harness) ?? name;
  switch (m.harness) {
    case "claude": return 'claude -p "<任务说明>" --model <模型 id> --permission-mode acceptEdits';
    case "codex": return `${p("codex")} exec -m <模型 id> -s workspace-write "<任务说明>"；只看不改换成 -s read-only`;
    case "gemini": return `${p("agy")} -p "<任务说明>" --model <模型 id> --mode accept-edits；只看不改换成 --mode plan`;
    case "opencode": return "/Applications/OpenCode.app/Contents/Resources/opencode-cli run --standalone --auto --archived -m <模型 id> --title <标题> <任务说明>";
    case "kimi": return `${p("kimi")} -p "<任务说明>" -m <模型 id> -y（-y 是常规改动和命令自动做，危险的仍会问）`;
    case "workbuddy": return `${p("codebuddy")} -p "<任务说明>" -y --model <模型 id>；只读换成 --permission-mode plan`;
    case "minimax": return `${p("mcode")} exec "<任务说明>" --cwd <项目目录> --model <模型 id> --effort <low / medium / high> --prompt-mode coding；只看不改的活在任务说明里写明不改文件`;
    case "zcode": return (m.cli?.bundled ? "node /Applications/ZCode.app/Contents/Resources/glm/zcode.cjs" : "zcode") + " --prompt \"<任务说明>\" --cwd <项目目录> --mode plan --json --no-color；只看不改用 plan（不是沙箱）；要改文件换成 --mode yolo，这一档不会逐步问，也不是沙箱，只在隔离好的任务里用；模型用它配置里选的那个，命令行没有 --model；接着说用 --resume <sessionId>";
    // 实测（2026-12-19）：带 --permission-mode acceptEdits 反而写不成（无界面时它不能问），不带能改文件
    case "grok": return `${p("grok")} -p "<任务说明>" -m <模型 id>；只看不改的活在任务说明里写明不改文件`;
    case "qwen": return `${p("qwen")} -p "<任务说明>" -m <模型 id>`;
    default: return "";
  }
}

/** 各家命令行「接着上一段说」的参数（2026-12-19 在本机看各家 --help 核对过）。 */
const RESUME: Partial<Record<Harness, string>> = {
  claude: "claude -p --resume <会话 id>",
  codex: "codex exec resume <会话 id> \"<任务说明>\"",
  gemini: "agy --conversation <会话 id>",
  grok: "grok -r <会话 id>",
  opencode: "opencode-cli run -s <会话 id>",
  zcode: "zcode --resume <会话 id>",
  minimax: "mcode exec --session <会话 id> \"<任务说明>\"",
};
/** 接着原来那段派的规则：只写装着的、没藏起来的那几家。 */
function again(members: Member[]) {
  const on = new Set(members.filter((m) => m.kind === "sub" && installed(m)).map((m) => m.harness));
  const workers = [on.has("codex") && "codex-worker", on.has("gemini") && "antigravity-worker"].filter(Boolean).join("、");
  const line = (h: Harness) => { const r = RESUME[h]!, p = prog(h); return p ? p + r.slice(r.indexOf(" ")) : r; };
  const cli = (Object.keys(RESUME) as Harness[]).filter((h) => on.has(h)).map((h) => "`" + line(h) + "`").join("，");
  return "- 接着原来的子 agent 派，不要每次都新开：同一家、同一个模型刚交回一件活，下一件又跟它看过的文件接得上，就在那段对话里接着派，它读过的东西还在缓存里，省 token。Claude 用 SendMessage 发给原来那个子 Agent"
    + (workers ? `；${workers} 带上次交回的 session_id` : "") + (cli ? `；命令行用各家接着说的参数：${cli}` : "") + "。";
}

export function dispatchText(lanes: Lane[], members: Member[], now: number, bin: (h: Harness) => string | undefined = () => undefined): string {
  prog = bin;
  const by = new Map(members.map((m) => [m.id, m]));
  const stamp = new Date(now).toLocaleString("zh-CN", { hour12: false, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
  const slot = (s: Slot) => {
    const m = by.get(s.who), model = s.model ?? m?.models[0]?.id ?? "";
    const name = m?.name ?? s.who, effort = s.effort ? `，推理强度 ${EFFORT[s.effort] ?? s.effort}` : "";
    const d = dry(m, now), rest = leftOf(m, now);
    const mark = !usable(m) ? "（现在不能用，跳过）" : d !== undefined ? `（${dryText(d, now)}，跳过）` : rest !== undefined ? ` · 额度剩 ${rest}%` : "";
    if (isStitch(m)) return design + mark;
    return `${name}${model ? ` · ${model}` : ""}${effort}${mark}`;
  };
  const used = new Set(lanes.flatMap((l) => [...l.team, ...l.spare]).map((s) => s.who));
  const out: string[] = [
    "# 分工表", "",
    "这是用户在群游里调好的分工表：哪类活先派给谁，不行再找谁。派活时以这份规则为准。",
    `它由群游在保存分工表、成员状态变化时自动写出，不要手改。更新时间：${stamp}。`, "",
    "## 总指挥", "",
    "- 总指挥：就是当前会话的助手。只按下面列出的候选派活。候选都不可用时交回总控，等待明确选择，不自动改派到其他模型。", "",
    "## 怎么派", "",
  ];
  for (const m of members) {
    if (!used.has(m.id) || isStitch(m)) continue;
    const h = how(m);
    if (m.kind !== "sub" || !h) { out.push(`- ${m.name}（${m.id}）：只能在群游里用（按量计费的 API、自建 agent 的密钥和设置都在群游里），外面的会话派不了，轮到它就跳到下一个`); continue; }
    const d = dry(m, now);
    out.push(`- ${m.name}（${m.id}）· 订阅额度${!usable(m) ? "，现在不能用" : d !== undefined ? `，${dryText(d, now)}` : ""}：${h}`);
  }
  out.push("", "## 怎么挑", "",
    "- 每一类列的是候选，用户随时会调，以这份为准。先看活的难度：难的、改动大的、要想清楚的，给候选里最强的模型和较高的推理强度；简单、机械的（改文案、批量改名、查一处），给便宜的、快的。",
    "- 再看额度：同样合适的几个里，挑剩得多的；剩不到 20% 的留给非它不可的活；标了「跳过」的这会儿不派。",
    "- 订阅额度够用时先用订阅，按量计费的 API 要花钱，放在后面。",
    "- 备选只在候选都不合适或都用不了时用。没有可用候选就交回总控，不能自动切换到未列出的模型。",
    "- 回复里说一句派给了谁、为什么这么挑。");
  out.push("", "## 从命令行派（你不是 Claude 时用；在项目目录里运行）", "");
  // 没登录的不写：照着敲也只会报错（Kimi 就是这样，2026-12-19）
  for (const m of members) if (installed(m) && m.state === "ready" && !stuck(m)) out.push(`- ${m.name}：${command(m)}`);
  for (const l of lanes) {
    out.push("", `## ${l.name}`, "");
    if (l.hint) out.push(l.hint, "");
    out.push(l.how === "all" && l.team.length > 1 ? "这一类每次同时派给下面全部（各做一份，回来对比）：" : "候选（先后是用户的偏好，照上面「怎么挑」选一个）：");
    let n = 0;
    for (const s of l.team) out.push(`${++n}. ${slot(s)}`);
    for (const s of l.spare) out.push(`${++n}. 备选：${slot(s)}`);
    out.push(`${++n}. 兜底：交回总控处理，等待明确选择`);
  }
  const off = members.filter((m) => used.has(m.id) && m.kind === "sub" && (!usable(m) || dry(m, now) !== undefined));
  const reason = (m: Member) => usable(m) ? dryText(dry(m, now)!, now) : (stuck(m) ? "客户端自带的命令行离开客户端跑不起来，外面派不出去" : "") || m.why || (m.state === "missing" ? "没装命令行" : m.state === "login" ? "没登录" : "额度用完或暂时用不了");
  if (off.length) out.push("", "## 现在不能用", "", ...off.map((m) => `- ${m.name}（${m.id}）：${reason(m)}`), "", "标着几点恢复的，过了那个时间就当能用。");
  out.push("", "## 通用规则", "",
    "- 派不派只比总控自己的额度：派出去花的是写任务说明加核对结果，自己做花的是读文件、动手、跑检查。派出去更省就派，简单改动也一样；子 agent 花多少不算在内，总控的额度更要紧。",
    "- 派出去的活要写清任务说明和验收标准；交回的结果要核对，不过关就退回。",
    "- 自己做更省的才自己做：纯问答（不用读这份表），或者改哪里已经清楚、一两步就完。要先翻文件才知道改哪里的，多半派出去更省：只说目标，不用自己先把文件和行号找好。",
    "- 挑中的那个额度用完、报错、没接通，就换下一个合适的；都不行由当前助手接着做完，回复里说一句哪个渠道没用上。",
    again(members),
    "- 这几种情况新开一段，带上要用到的结论：上一段已经用了 10 万 token 以上；隔了 10 分钟以上（缓存凉了）又用了 4 万以上；那段还在干别的活；新活跟它做过的没关系。", "");
  return out.join("\n");
}

/** 原子写入；内容没变就不动文件（免得白白改修改时间）。写不了不影响用。 */
export function writeDispatch(dir: string, text: string): boolean {
  const file = path.join(dir, "dispatch.md");
  // 更新时间那一行每次都不一样，比的时候去掉它
  const body = (s: string) => s.replace(/更新时间：[^。\n]*。/, "");
  try {
    if (fs.existsSync(file) && body(fs.readFileSync(file, "utf8")) === body(text)) return false;
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, text, { mode: 0o600 });
    fs.renameSync(tmp, file);
    return true;
  } catch { return false; }
}
