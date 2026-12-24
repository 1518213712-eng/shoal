// 真实数据会长成的样子：?demo&case=real 看各种旁注和五种状态，case=project | member | login 看发不了话的三种。
// 平时的演示照桌面那一份摆，不混进来。
import type { Desk, DeskItem, DeskJob, DeskTalk } from "../../product/desk";
import type { MobileReview } from "../../product/phone";
import { remote, ui } from "./gen";
import type { Lang } from "./text";

const HOUR = 3600000;
/** 电脑上找得到的文件；看得了的给文字，看不了的给电脑会说的那句。 */
export const onMac: Record<string, "text" | "gone" | "binary"> = { "docs/topics.md": "text", "src/home/WeekCard.tsx": "text", "dist/weather.zip": "binary", "notes/old.md": "gone" };

export function cases(kind: string, lang: Lang, desk: Desk, threads: Map<string, DeskItem[]>) {
  const t = (key: keyof typeof ui) => lang === "en" ? ui[key] : key, now = Date.now(), at = now - HOUR - 184000;
  if (kind === "project") desk.projects = [];
  if (kind === "member" || kind === "login")
    desk.members = desk.members.map((m, i) => ({ ...m, ready: false, wins: undefined, state: kind === "login" && i === 0 ? "login" : "missing" }));
  if (!kind) return;
  if (kind !== "real") { desk.talks = []; threads.clear(); return; }

  const base = desk.talks[0]!, until = now + 36 * HOUR;
  const job = (n: number, name: string, title: keyof typeof ui, more: Partial<DeskJob>): DeskJob => {
    const m = desk.members.find(m => m.name === name)!;
    return { id: "k" + n, thread: "t" + n, who: m.id, face: m.face, name, title: t(title), model: m.models[0]!.id, effort: "xhigh", state: "work", from: at + n * 60000, ...more };
  };
  const over = at + 20 * 60000;
  const jobs = [
    job(0, "Codex", "写七天天气卡片", { now: t("修改 src/WeekCard.tsx") }),
    job(1, "Antigravity", "查接口一次最多给几天", { state: "done", to: over, now: t("能拿到七天的逐日预报。") }),
    job(2, "Codex", "检查预报数据", { state: "ask", now: t("请求运行此命令") }),
    job(3, "Claude", "重写七天预报组件与单元测试", { hold: { until }, now: "hold" }),
    job(4, "Grok", "审查窄屏排布与断网兜底", { state: "cut", why: "quota", to: over }),
    job(5, "OpenCode", "核对多天预报接口字段与限流", { state: "cut", why: "you", to: over }),
    job(6, "Codex", "分析首屏打包体积与代码拆分", { state: "cut", why: "error", to: over }),
    job(7, "Codex", "挑一挑七天卡片的设计", { pair: "p", state: "done", to: over }),
    job(8, "MiniMax", "挑一挑七天卡片的设计", { pair: "p", state: "done", to: over + 60000 }),
  ];
  const count = { back: 3, work: 1, ask: 1, held: 1, lost: 3 };
  // 名字是真有人这么起的：接一家中转的 API，把用途全写进名字里
  desk.members.push({ id: "api", name: "Research-API-" + "International".repeat(5), face: "api", ready: true, lead: true, models: [{ id: "m-v3", name: "Atlas Three", efforts: ["low", "high", "future" as never] }], wins: [{ name: "5h", left: 92 }, { name: "future" as never, left: 0 }] });
  desk.members[3] = { ...desk.members[3]!, wins: [{ name: "5h", left: 92 }, { name: "week", left: 0 }, { name: "month", left: 45 }] };
  desk.projects = desk.projects.map((p, i) => ({ ...p, at: now - (i === 2 ? 1 : i + 2) * HOUR }));
  let n = 0;
  const item = (x: object): DeskItem => ({ id: "r" + n++, at: at + n * 1000, ...x }) as DeskItem;
  const note = (note: object) => item({ t: "note", note });
  const talk = (id: string, title: string, more: Partial<DeskTalk>, items: DeskItem[]): DeskTalk => {
    threads.set(id, items);
    return { ...base, id, title, jobs: [], more: undefined, count: undefined, from: undefined, now: undefined, unread: undefined, ...more } as DeskTalk;
  };
  const real = [
    item({ t: "me", text: t("把首页改成能看七天的天气卡片"), files: ["photo.png"] }),
    note({ k: "older", n: 37 }), note({ k: "bring", notes: 2, files: 3, talk: t("为什么不用网格自动排") }), note({ k: "compact", before: 90000 }), note({ k: "renew", used: 1 }), note({ k: "back" }),
    note({ k: "swap", from: "xai", to: "claude", why: "quota" }), note({ k: "lead", from: "claude", to: "claude", model: "Opus 5.5", effort: "xhigh" }),
    item({ t: "future", text: "?" }), note({ k: "future" }),
    item({ t: "picked", who: "openai", ask: t("七天的卡片放在哪儿？"), text: t("首页最上面") }),
    item({ t: "memo", kept: "1", on: true, text: t("能拿到七天的逐日预报。") }), item({ t: "memo", kept: "2", text: t("已换成「明天」。") }),
    item({ t: "steps", list: [
      { id: "a", at, verb: "read", what: "src/home/WeekCard.tsx", ok: true }, { id: "b", at, verb: "edit", what: "src/home/WeekCard.tsx", ok: true },
      { id: "c", at, verb: "run", what: "npm test WeekCard", ok: false, out: "\u001b[31mERROR\u001b[0m\nExpected 7, received 5" }, { id: "d", at, verb: "future", what: "?" }] }),
    item({ t: "cut", why: "you", text: "", done: true }),
    item({ t: "say", text: t("三个选题都列好了，放在 docs/topics.md。") + "\n\n- `src/home/WeekCard.tsx`\n- `docs/topics.md`\n- `dist/weather.zip`\n- `notes/missing.md`\n\nexample.com" }),
    item({ t: "end", ms: 3784000, jobs: 9, files: 2 }),
    item({ t: "team", jobs: [...jobs.map(j => j.id), "k0"] }),
    item({ t: "say", text: t("分好了，几件同时做，交回来我再看。"), live: true }),
  ];
  jobs.forEach((j, i) => threads.set(j.thread!, [
    ...(i ? [] : Array.from({ length: 90 }, (_, k) => item({ t: "say", text: "Entry " + k }))),
    item({ t: "say", by: "claude", text: t("首页太挤了，重新排一下，先看重点") }),
    item({ t: "steps", list: [{ id: "s" + i, at, verb: "run", what: "npm run check", ok: i < 4, out: i < 4 ? "ok" : "\u001b[31mERROR\u001b[0m" }] }),
    item({ t: "say", text: remote[lang].reply, ...(i ? {} : { live: true }) }),
  ]));
  desk.talks = [
    talk("real", base.title, { state: "ask", from: at, since: now - 20000, jobs: jobs.slice(0, 4), more: 5, count, now: t("请求运行此命令") }, real),
    talk("paused", t("接口偶尔超时"), { state: "cut", why: "net", since: at, now: t("网络中断") }, [item({ t: "me", text: t("有时候打开是空白，查一下。") }), item({ t: "cut", why: "net", text: "ECONNRESET" })]),
    talk("held", t("排查首页首屏加载慢"), { state: "hold", from: at, since: at, wait: { until } }, [item({ t: "me", text: t("首屏打开有点慢，帮我同时查一下包体积和接口耗时。") }), item({ t: "cut", why: "quota", text: t("额度已用尽") })]),
    talk("long", "International".repeat(12), { state: "work", from: at, since: at, boss: desk.members.at(-1)!.name, who: "api", face: "api", model: "m-v3", effort: "future" as never }, [item({ t: "say", text: "Ready" })]),
    ...desk.talks.filter(x => x.state === "done"),
  ];
  return jobs;
}

/** 同一家同时接着两件，两张卡各写各的。 */
export function caseAsks(lang: Lang): MobileReview[] {
  const t = (key: keyof typeof ui) => lang === "en" ? ui[key] : key, by = { name: "Claude", face: "claude" };
  const ask = (id: string, more: Partial<MobileReview>): MobileReview => ({ id, talk: "real", who: "Codex", face: "openai", by, project: t("天气小站"), title: t("请求运行此命令"), detail: "npm test", ...more });
  return [ask("c1", { task: t("写七天天气卡片"), detail: "npm install date-fns --save" }), ask("c2", { task: t("检查预报数据") }), ask("c3", {})];
}
