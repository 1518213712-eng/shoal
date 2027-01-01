import { webVersion } from "./version";
import { remote, ui } from "./gen";
import type { DeskTalk } from "../../product/desk";
import type { LocalInput } from "./pointer";
import type { PhoneStep } from "../../shared/remote";
import type { MobileReview, Quality } from "../../product/phone";
import { isWater } from "../../shared/waters";
import type { ClientSnapshot } from "./client";
import type { Lang } from "./text";
import type { RemoteClient } from "./client";
import { simulator } from "./simulator";
import { caseAsks } from "./cases";
const translate = (lang:Lang) => (key:keyof typeof ui) => lang==="en" ? ui[key] : key;
export interface ClientLike {
  call:RemoteClient["call"];
  push?:RemoteClient["push"];
  locale?:Lang;
  start(): void;
  snapshot(): ClientSnapshot;
  releaseKeys?: () => void;
  sendInput(e: LocalInput): void;
  selectDisplay(displayId: string): void;
  prefer: Quality;
  setQuality(quality: Quality): void;
  fit(w: number, h: number): void;
  /** 实际收到的画面多大。只有演示自己报，真连着的看视频和图。 */
  size?(): [number, number];
  answerAsk:RemoteClient["answerAsk"];
  answerState:RemoteClient["answerState"];
  watchTalk(talkId: string | null): void;
  reconnectNow(): void;
  restart(): void;
  pair(): void;
  disconnect(): void;
}
export function isDemoMode(): boolean {
  try {
    return !window.shoalFar && new URLSearchParams(location.search).has("demo");
  }
  catch {
    return false;
  }
}
const demoQuestion = (multi: boolean, lang: Lang): MobileReview => {
  const t=translate(lang);
  return {
  id: "demo-ask-3", talk: "refactor", who: "Claude", project: t("天气应用"), question: true, desktopOnly: true, ...(multi ? { multi: true } : {}),
  title: multi ? t("七天预报先上哪几样？") : t("七天的卡片放在哪儿？"),
  options: multi
    ? [{ title: t("最高最低温") }, { title: t("下雨概率"), why: t("接口里已经有了") }, { title: t("风力") }]
    : [{ title: t("首页最上面"), why: t("一打开就看到，当天的往下挪"), best: true }, { title: t("当天天气下面"), why: t("不动现在的布局") }, { title: t("单独一页"), why: t("首页放一个入口") }],
  };
};
export function drawDemoDesktop(surface: HTMLElement) {
  const c = document.createElement("canvas");
  c.dataset.wall = "true";
  c.width = 1280;
  c.height = 800;
  c.setAttribute("aria-hidden", "true");
  const g = c.getContext("2d");
  if (!g)
    return;
  const sea = g.createLinearGradient(0, 0, 960, 800);
  sea.addColorStop(0, "#202b37");
  sea.addColorStop(.46, "#0b252a");
  sea.addColorStop(1, "#061319");
  g.fillStyle = sea;
  g.fillRect(0, 0, 1280, 800);
  for (let i = 0; i < 158; i++) {
    const a = i / 157;
    const tone = g.createLinearGradient(0, 0, 1280, 0);
    tone.addColorStop(0, "#b1f4f666");
    tone.addColorStop(.5, "#538a9636");
    tone.addColorStop(.77, "#cfedcdba");
    tone.addColorStop(1, "#5dc2c5a4");
    g.strokeStyle = tone;
    g.lineWidth = 1.45;
    g.beginPath();
    g.moveTo(-16, 320 + 235 * a);
    g.bezierCurveTo(390, 270 + 790 * a, 590 + 210 * a, 850 - 760 * a, 885, 360 - 170 * Math.sin(a * Math.PI));
    g.bezierCurveTo(1010, 440 - 460 * a, 1180, 502 - 215 * a, 1310, 445 - 390 * a);
    g.stroke();
  }
  g.beginPath();
  g.arc(960, 160, 48, 0, Math.PI * 2);
  g.fillStyle = "#efbc8c";
  g.fill();
  g.fillStyle = "#ecf7f4";
  g.font = "500 70px system-ui";
  g.fillText("Shoal", 72, 134);
  g.font = "26px ui-monospace, monospace";
  g.fillStyle = "#a1c8c9";
  g.fillText("MacBook Pro", 76, 184);
  surface.append(c);
}
export type Story = Omit<DeskTalk, "jobs"> & {
  message: string;
  reply: string;
  steps: PhoneStep[];
  files: string[];
  jobs: (DeskTalk["jobs"][number] & {
    model: string;
    result: string;
    step: string;
  })[];
};
export function weather(lang: Lang): Story[] {
  const t=translate(lang);
  const project = t("天气小站"), start=Date.now()-58000;
  const jobs:Story["jobs"] = [
    ["Codex","openai","GPT-6.3 Astra",t("写七天天气卡片"),t("修改 src/WeekCard.tsx")],
    ["Antigravity","antigravity","Gemini 4 Neon",t("查接口一次最多给几天"),t("能拿到七天的逐日预报。")],
    ["Claude","claude","Haiku 5.5",t("把「明日」改成「明天」"),t("已换成「明天」。")],
    ["Grok","xai","Grok 4.7",t("挑一挑七天卡片的设计"),t("正在输出")],
    ["Codex","openai","GPT-6.3 Astra",t("检查预报数据"),t("检查温度单位")],
  ].map(([name,face,model,title,now],i)=>{
    const done=i===1||i===2;
    return {id:"j"+i,who:face,face,name,title,model,now,state:done?"done":"work",effort:"high",from:start+17000+3000*i,
      to:done?start+31000:undefined,trail:{every:2,n:"999904999999650009999999597999999999999",k:1,at:58},result:now,step:"src/WeekCard.tsx"};
  });
  const minute = 60000, hour = 60 * minute;
  /** 名字、先后、做到哪都照桌面 ?demo 那一份（tools/try/stage.ts），两端摆在一起才对得上。 */
  const make = (id: string, title: string, state: Story["state"], ago: number, message: string, reply: string, boss: "Claude" | "Codex" = "Claude"): Story => {
    const face = boss === "Claude" ? "claude" : "openai";
    return {
      id, title, project, state, message, reply, boss, who: face, face,
      model: boss === "Claude" ? "Opus 5.5" : "GPT-6.3 Astra", effort: "high", perm: "ask", since: Date.now() - ago,
      files: [], jobs: [], steps: [],
    };
  };
  const task = (id: string, name: string, title: string, state: "work" | "done", from: number, to?: number): Story["jobs"][number] => {
    const { face, model } = jobs.find(j => j.name === name)!;
    return { id, who: face, face, name, title, model, state, effort: "high", from: Date.now() - from, to: to && Date.now() - to, result: title, step: "src/api/forecast.ts" };
  };
  const prompt=t("把首页改成能看七天的天气卡片");
  const week=make("week",prompt,"work",58000,prompt,t("分好了，几件同时做，交回来我再看。"));
  Object.assign(week,{since:start,used:45000,cap:200000});
  week.jobs = jobs;
  week.files = ["src/home/WeekCard.tsx", "src/home/week.css"];
  week.steps = [...week.files, "src/api/weather.ts", "src/home/index.tsx", "npm test WeekCard", "npm run check"].map((what, i) => ({ what, verb: i < 4 ? "read" : "run", ok: true }));
  const load = make("load", t("排查首页首屏加载慢"), "work", 110000, t("首屏打开有点慢，帮我同时查一下包体积和接口耗时。"), t("已经拆成两路并行排查，等两边结果交回后我合在一起给你优化方案。"));
  load.jobs = [task("l1", "Codex", t("分析首屏打包体积与代码拆分"), "work", 95000), task("l2", "Antigravity", t("排查预报接口首屏瀑布流耗时"), "work", 92000)];
  const refactor = make("refactor", t("重构七天预报卡片与接口"), "work", 18 * minute, t("把首页的七天预报卡片和接口一起重构一下，顺便检查断网和窄屏表现。"), t("好，我把三件事拆开并行推进。"));
  refactor.jobs = [task("r1", "Codex", t("重写七天预报组件与单元测试"), "done", 340000, 207000), task("r2", "Antigravity", t("核对多天预报接口字段与限流"), "work", 83000), task("r3", "Grok", t("审查窄屏排布与断网兜底"), "done", 336000, 242000)];
  const topics = make("topics", t("本周三篇选题"), "done", 5 * hour, t("这周写什么"), t("三个选题都列好了，放在 docs/topics.md。"));
  topics.project = t("GEO 内容");
  const story = (s: Story, files: string[]) => Object.assign(s, { files });
  return [week, load, refactor, topics,
    make("icons", t("给图标换一套线条的"), "done", 7 * hour, t("图标换成线条的"), t("换好了，一共 14 个，都是 24 的画布。"), "Codex"),
    make("cut", t("接口偶尔超时"), "cut", 26 * hour, t("有时候打开是空白，查一下。"), ""),
    make("align", t("天气图标对不齐"), "done", 30 * hour, t("晴天和多云两个图标高低不一样"), t("两个图标的基线统一了，都按 24 的画布居中。"), "Codex"),
    story(make("switch", t("预报接口换一家"), "done", 48 * hour, t("预报表总是超时，能不能换一家接口"), remote[lang].reply), ["src/api/forecast.ts"]),
    make("grid", t("为什么不用网格自动排"), "done", 62 * hour, t("为什么没用 grid 的 auto-fit"), t("auto-fit 在 700 到 900 之间会掉成两列半，当天那块就不居中了。")),
    make("layout", t("首页布局重排"), "done", 72 * hour, t("首页太挤了，重新排一下，先看重点"), t("重排好了：当天的温度放最大，其余收成一行。")),
    make("empty", t("新对话"), "done", 0, "", ""),
  ];
}
export const changes = [
  ["import { forecast } from '../api/weather'", "", "export function WeekCard({ city }) {", "-  const days = forecast(city).slice(0, 5)", "+  const days = forecast(city, { timezone: 'auto' }).slice(0, 7)", "   return <Week days={days} />", "}"],
  [".week {", "   display: grid;", "-  grid-template-columns: repeat(5, 1fr);", "+  grid-template-columns: repeat(7, 1fr);", "}", "+@media (max-width: 420px) {", "+  .week { grid-template-columns: repeat(4, 1fr); }", "+}"],
];
export class DemoClient implements ClientLike {
  push?:RemoteClient["push"];
  call=simulator(p=>{
    if(p.t==="mac")this.update({screen:{dark:p.dark,locked:!!p.locked,lost:p.picture==="lost"}});
    this.push?.(p);
  }, () => this.snap.screen!);
  private snap: ClientSnapshot;
  private query = new URLSearchParams(location.search);
  private version = 0;
  private decisions = new Set<string>();
  pending = false;
  answered?: boolean;
  constructor(private emit: (s: ClientSnapshot) => void) {
    const q = this.query, state = q.get("state") ?? (q.size === 1 && !q.get("demo") ? "flow" : null), water = q.get("water");
    this.snap = {
      // ?state=pair-off 这类：配对页的几种说法。?mac=dark,locked,lost：电脑屏幕的样子。?slow：断着还没接上
      phase: (state === "flow" ? "connecting" : state?.startsWith("pair") ? "pair" : state || "live") as ClientSnapshot["phase"],
      pair: state === "pair" ? { code: "122315" } : { why: ({ "pair-off": "off", "pair-busy": "busy", "pair-net": "net" } as const)[state ?? ""] },
      forgotten: q.has("forgotten"), held: q.has("slow"), slow: q.has("slow"), stale: q.get("slow") === "stale",
      screen: ((m: string) => ({ dark: m.includes("dark"), locked: m.includes("locked"), lost: m.includes("lost") }))(q.get("mac") ?? ""),
      press: q.has("old") ? undefined : true,
      can: q.has("old") ? ["desk", "files", "point", "power", "notify"] : ["desk", "files", "point", "power", "unlock", "tray", "notify", "crisp"], home:true, usingDevice: !state || state === "flow", mac: "MacBook Pro", macVersion: q.has("old") ? undefined : webVersion, lang: q.get("lang") === "en" ? "en" : "zh",
      water: isWater(water) ? water : "reef", displays: [{ id: "1", name: "MacBook Pro", w: 1440, h: 900 }, { id: "2", name: "Studio Display", w: 2560, h: 1440 }],
      display: "1", screenW: 1440, screenH: 900, link: q.has("relay") ? "relay" : "direct", ...(q.has("relay") && { route: { link: "relay" as const, why: "lost" as const } }), rttMs: 14, quality: "auto",
      perms: { screen: !q.has("noScreen"), input: !q.has("noInput") }, asks: [], talks: [], detail: null,
    };
    if (q.get("screens") === "3")
      this.snap.displays.push({ id: "3", name: "Sidecar", w: 1366, h: 1024 });
    this.pending = !!q.get("demo") || ["1", "long", "desktop"].includes(q.get("asks") ?? "");
    this.translate(this.snap.lang!);
  }
  translate(lang: Lang) {
    const t=translate(lang), q = this.query, kind = q.get("demo"), mode = q.get("asks");
    const list = weather(lang).filter(t => t.message).map(x => ({ ...x, state: x.state === "hold" ? "cut" as const : x.state }));
    const asks: MobileReview[] = [];
    if (this.pending && mode !== "0" && this.answered === undefined) {
      const ask: MobileReview = { id: "demo-ask-1", talk: "week", area:t("天气小站"), who: "Codex", face: "openai", by: { name: "Claude", face: "claude" }, task: list[0].jobs[0].title, project: list[0].project, title: t("请求运行此命令"), why: t("计算星期几要用，项目里还没有日期库"), detail: "npm install date-fns --save" };
      if (mode === "long")
        ask.detail = "npm run preview -- --out dist/preview && " + Array.from({ length: 10 }, (_, i) => "npm test -- --city=" + i + " --offline --timezone=auto").join(" && ");
      if (mode === "desktop")
        ask.desktopOnly = true;
      if (kind === "choice" || kind === "multi")
        asks.push(demoQuestion(kind === "multi",lang));
      else
        asks.push(ask);
      if (q.get("many"))
        asks.push(demoQuestion(false,lang), { ...demoQuestion(true,lang), id: "demo-ask-4" });
    }
    if (q.get("case")) asks.splice(0, asks.length, ...(q.get("case") === "real" && mode !== "0" ? caseAsks(lang) : []));
    this.snap = { ...this.snap, lang, asks: asks.filter(a => !this.decisions.has(a.id)), talks: q.get("talks") === "0" ? [] : list };
  }
  private update(patch: Partial<ClientSnapshot>) { this.emit(this.snap = { ...this.snap, ...patch }); }
  start() {
    this.snap = { ...this.snap, quality: this.prefer };
    this.emit(this.snap);
    if (this.query.has("slow")) {
      // 先连上再断：要看的就是断着的时候，原来那一页还在
      const phase = this.snap.phase;
      this.update({ phase: "live", slow: false, stale: false });
      window.setTimeout(() => this.update({ phase, slow: true, stale: this.query.get("slow") === "stale", link: null, rttMs: null }), 700);
      return;
    }
    if (this.query.get("state") !== "connecting" && this.snap.phase === "connecting") {
      const version = ++this.version;
      window.setTimeout(() => version === this.version && this.update({ phase: "wait" }), 1300);
      window.setTimeout(() => version === this.version && this.restart(), 2750);
    }
  }
  snapshot() { return this.snap; }
  sendInput(_e: LocalInput) { }
  selectDisplay(id: string) {
    const d = this.snap.displays.find(x => x.id === id);
    if (d) {
      const wall = document.querySelector<HTMLCanvasElement>("canvas[data-wall]"), g = wall?.getContext("2d");
      if (g) {
        g.fillStyle = "#172a33";
        g.fillRect(48, 145, 340, 55);
        g.fillStyle = "#cfefec";
        g.fillText(d.name, 76, 184);
      }
      this.update({ display: id, screenW: d.w, screenH: d.h });
    }
  }
  prefer: Quality = "auto";
  private px = 0;
  setQuality(quality: Quality) { this.prefer = quality; this.update({ quality }); }
  fit(w: number, h: number) { this.px = Math.max(w, h); }
  size(): [number, number] {
    const { screenW: w, screenH: h, quality } = this.snap, long = Math.max(w, h);
    // 和真的一样：清晰是视网膜屏的全部像素，流畅是小图，自动跟着屏幕要，不超过原图
    const scale = Math.min(2, (quality === "sharp" ? 2 * long : quality === "smooth" ? 1280 : this.px || long) / long);
    return [Math.round(w * scale), Math.round(h * scale)];
  }
  private dropped = new Map<string,{ok:boolean;until:number}>();
  answerState(id:string){ return this.dropped.get(id); }
  answerAsk(id: string, ok: boolean) {
    if(this.query.has("dropAnswer")){
      this.dropped.set(id,{ok,until:Date.now()+3000});
      return true;
    }
    this.decisions.add(id);
    const asks = this.snap.asks.filter(a => a.id !== id);
    if (!asks.length)
      this.answered = ok;
    this.update({ asks });
    return true;
  }
  watchTalk(id: string | null) {
    const talk = this.snap.talks.find(t => t.id === id);
    this.update({ detail: talk ? { ...talk, steps: weather(this.snap.lang!).find(t => t.id === id)?.steps ?? [], all: talk.jobs } : null });
  }
  reconnectNow() { this.restart(); }
  pair() { this.update({ phase: "pair", pair: { code: String(100000 + Math.floor(Math.random() * 900000)) }, held: false }); }
  restart() { this.version++; this.update({ phase: "live", slow: false, stale: false }); }
  disconnect() { this.version++; this.update({ phase: "disconnected", held: false }); }
}
