// 重录官网里那段戏：node site/tools/record.mjs
// 跑的是真后台（hub/src/server.ts），账号和引擎是假的，全在临时目录里，不花额度、不碰登录。
// 三个选项各跑一遍，夜里等恢复、改派各一遍，中英两种，一共十个后台并着跑，半分钟左右。
// 时刻都存成「离开场多少毫秒」（写成 "@123"），编号按出现的先后重排，所以两种语言、三个选项之间对得上。
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";

const self = fileURLToPath(import.meta.url), root = path.resolve(path.dirname(self), "../.."), at = (...p) => path.join(root, ...p);
const MIN = 60000, H = 60 * MIN, D = 24 * H, HOME = "/Users/demo";
/** 按下发送在开场后第几毫秒，和 site/src/live/index.ts 里 story 的节拍一致。 */
const SENT = 3200;
const wait = ms => new Promise(r => setTimeout(r, ms));

// ---------- 剧本 ----------
const script = L => ({
  prompt: L("把首页改成能看七天的天气卡片", "Turn the home page into a seven-day weather card"),
  plan: L("首页现在只有今天的天气。分三件同时做：\n\n1. **Codex** 写七天的卡片\n2. **Antigravity** 查接口一次能给几天\n3. **Claude** 把文案里的「明日」改成「明天」", "The home page only shows today. Three jobs, all at once:\n\n1. **Codex** builds the seven-day card\n2. **Antigravity** checks how many days the API returns\n3. **Claude** changes the wording from “Next day” to “Tomorrow”"),
  sent: L("三件都派出去了，交回来我再核对。", "All three are out. I'll check them when they come back."),
  jobs: [
    { lane: "build", title: L("写七天天气卡片", "Build the seven-day weather card"), task: L("在 src/home/WeekCard.tsx 新建组件，横向七格，每格日期、图标、最高最低温。\n样式写进 src/home/week.css，窄屏排成两行。\n做完跑 npm test -- WeekCard。", "Create src/home/WeekCard.tsx with seven columns: date, icon, high and low.\nPut the styles in src/home/week.css and wrap to two rows on narrow screens.\nRun npm test -- WeekCard when done."), writes: ["src/home"] },
    { lane: "search", title: L("查接口一次最多给几天", "Check how many days the API returns"), task: L("查 open-meteo 的 forecast 接口一次最多给几天、要不要密钥，给出处。", "Find how many days the open-meteo forecast API returns at once and whether it needs a key. Cite the source."), writes: [] },
    { lane: "small", title: L("把「明日」改成「明天」", "Change “Next day” to “Tomorrow”"), task: L("界面文字里的「明日」都改成「明天」，改完跑一遍文案测试。", "Change every “Next day” label to “Tomorrow”, then run the text tests."), writes: ["src/text"] },
  ],
  ask: { kind: "run", title: "npm install date-fns", detail: "npm install date-fns --save", why: L("算星期几要用，项目里还没有日期库", "Needed to work out weekdays; the project has no date library yet") },
  codexYes: L("七天的卡片写好了：横向七格，窄屏两行，星期几用 date-fns 算。\n\nWeekCard 的 6 个测试都过。", "The seven-day card is ready: seven columns, two rows on narrow screens, weekdays from date-fns.\n\nAll 6 WeekCard tests pass."),
  codexNo1: L("好，不装。星期几改用浏览器自带的 Intl 来算。", "OK, I won't install it. I'll use the browser's built-in Intl for weekdays."),
  codexNo: L("七天的卡片写好了：横向七格，窄屏两行。没有装 date-fns，星期几用自带的 Intl 算。\n\nWeekCard 的 6 个测试都过。", "The seven-day card is ready: seven columns, two rows on narrow screens. date-fns was not installed; weekdays come from the built-in Intl.\n\nAll 6 WeekCard tests pass."),
  gemini: L("一次最多 16 天，不用密钥。`forecast_days` 填 7 就行，出处是 open-meteo.com/en/docs。", "Up to 16 days, no key needed. Set `forecast_days` to 7. Source: open-meteo.com/en/docs."),
  haiku: L("3 处「明日」都改成了「明天」，文案测试过了。", "All 3 “Next day” labels now read “Tomorrow”. Text tests pass."),
  endYes: L("三件都交回来了，我核对过：\n\n- **卡片**：首页能看七天，窄屏排成两行\n- **接口**：一次最多 16 天，不用密钥\n- **文案**：3 处「明日」改成了「明天」\n\n测试 9 个都过。", "All three are back and checked:\n\n- **Card**: the home page shows seven days, two rows on narrow screens\n- **API**: up to 16 days at once, no key\n- **Wording**: 3 “Next day” labels now read “Tomorrow”\n\nAll 9 tests pass."),
  endNo: L("三件都交回来了，我核对过：\n\n- **卡片**：首页能看七天。你没让装 date-fns，星期几改用自带的 Intl 算，结果一样\n- **接口**：一次最多 16 天，不用密钥\n- **文案**：3 处「明日」改成了「明天」\n\n测试 9 个都过，`package.json` 没有动。", "All three are back and checked:\n\n- **Card**: the home page shows seven days. You said no to date-fns, so weekdays come from the built-in Intl, with the same result\n- **API**: up to 16 days at once, no key\n- **Wording**: 3 “Next day” labels now read “Tomorrow”\n\nAll 9 tests pass, and `package.json` is untouched."),
  night: {
    prompt: L("把去年每天的天气补进来，图表换成看一整年的", "Fill in last year's daily weather and make the chart show the whole year"),
    plan: L("要补 365 天的数据，再换图表。Antigravity 先核对历史接口，Codex 接着补数据、改图表。", "This needs 365 days of data, then a new chart. Antigravity checks the history API while Codex fills in the data and rebuilds the chart."),
    sent: L("两件都派出去了。", "Both jobs are out."),
    jobs: [
      { lane: "build", title: L("补去年的逐日天气，换成全年图表", "Fill in last year's days and draw the year"), task: L("按月补 2025 年每天的最高最低温，存进 data/2025。\n图表换成一整年，改 src/chart/Year.tsx。\n每补完一个月跑一遍 npm test -- history。", "Fill in the daily highs and lows for 2025 month by month under data/2025.\nMake src/chart/Year.tsx show the whole year.\nRun npm test -- history after each month."), writes: ["data", "src/chart"] },
      { lane: "search", title: L("核对历史接口的字段", "Check the history API fields"), task: L("核对 open-meteo 历史接口的字段名和时区，给出处。只看不改。", "Check field names and time zones in the open-meteo history API. Cite the source. Read only."), writes: [] },
    ],
    gemini: L("字段名和预报接口一样，时区要自己带上 `timezone=auto`。", "Field names match the forecast API. Pass `timezone=auto` yourself."),
    codex: L("365 天都补齐了，图表能看一整年。历史数据的 12 个测试都过。", "All 365 days are filled in and the chart shows the whole year. All 12 history tests pass."),
    end: L("都做完了，我核对过：\n\n- **数据**：2025 年 365 天都补齐了，没有缺的\n- **图表**：首页能看一整年，悬停显示当天的最高最低温\n\nCodex 的额度中间用完过一次，恢复后接着做的。测试 12 个都过。", "Everything is done and checked:\n\n- **Data**: all 365 days of 2025 are in, with no gaps\n- **Chart**: the home page shows the whole year; hover for a day's high and low\n\nCodex ran out of quota partway and carried on once it came back. All 12 tests pass."),
    moved: L("都做完了，我核对过：\n\n- **数据**：2025 年 365 天都补齐了，没有缺的\n- **图表**：首页能看一整年，悬停显示当天的最高最低温\n\nCodex 的额度用完了，后面七个月是 Claude 接着补的。测试 12 个都过。", "Everything is done and checked:\n\n- **Data**: all 365 days of 2025 are in, with no gaps\n- **Chart**: the home page shows the whole year; hover for a day's high and low\n\nCodex ran out of quota, so Claude filled in the last seven months. All 12 tests pass."),
  },
});
const code = {
  "src/home/WeekCard.tsx": `import { forecast } from "../api/forecast";\nimport { weekday } from "../time";\nimport "./week.css";\n\nexport function WeekCard({ city }: { city: string }) {\n  const days = forecast(city, { days: 7 });\n  return (\n    <ol className="week">\n      {days.map((d) => (\n        <li key={d.date}>\n          <time>{weekday(d.date)}</time>\n          <img src={d.icon} alt="" />\n          <b>{d.high}°</b>\n          <small>{d.low}°</small>\n        </li>\n      ))}\n    </ol>\n  );\n}\n`,
  "src/home/week.css": `.week {\n  display: grid;\n  grid-template-columns: repeat(7, 1fr);\n  gap: 8px;\n}\n@media (max-width: 640px) {\n  .week { grid-template-columns: repeat(4, 1fr); }\n}\n`,
  "src/home/Today.tsx": `import { forecast } from "../api/forecast";\n\nexport function Today({ city }: { city: string }) {\n  const [d] = forecast(city, { days: 1 });\n  return <strong>{d.high}°</strong>;\n}\n`,
  "src/api/forecast.ts": `export interface Day { date: string; icon: string; high: number; low: number }\n\nexport function forecast(city: string, { days }: { days: number }): Day[] {\n  return cache.read(city, days);\n}\n`,
  "src/chart/Year.tsx": `import { history } from "../api/history";\n\nexport function Year({ city }: { city: string }) {\n  const days = history(city, 2025);\n  return <svg className="year">{days.map(bar)}</svg>;\n}\n`,
};

// ---------- 一个后台，跑一条线 ----------
async function run(lang, line, out) {
  const L = (zh, en) => (lang === "en" ? en : zh), S = script(L), night = line === "night" || line === "move", N = S.night;
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "live-record-"))), work = path.join(dir, "Projects"), NOW = Date.now();
  process.env.HOME = process.env.SHARK_HOME = dir;
  const save = (f, v) => { const p = path.join(dir, f); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, typeof v === "string" ? v : JSON.stringify(v)); };
  const { serve } = await import(pathToFileURL(at("hub/src/server.ts")).href);
  const { vendors } = await import(pathToFileURL(at("hub/src/accounts/vendors.ts")).href);
  const { mark } = await import(pathToFileURL(at("product/trail.ts")).href);
  const { WebSocket } = await import("ws");

  // 账号：和 tools/try/stage.ts 里摆的是同一批，只留来访者看得到的
  const five = ["low", "medium", "high", "xhigh", "max"], four = five.slice(0, 4), three = five.slice(0, 3);
  const mod = (id, name, efforts, ctx = 200000) => ({ id, name, ctx, ...(efforts ? { efforts } : {}) });
  const sub = (id, name, plan, models, more = {}) => ({ id, kind: "sub", base: id, name, plan, harness: id, models, state: "ready", quota: { via: "cli", at: NOW - 3 * MIN }, cli: { has: true, version: "2.1.9" }, ...more });
  const members = [
    sub("claude", "Claude", "Max", [{ ...mod("claude-opus-5-6", "Opus 5.6", five), fast: "fast" }, mod("claude-sonnet-5-6", "Sonnet 5.6", five), mod("claude-haiku-5-5", "Haiku 5.5", five)], { wins: [{ name: "5h", left: 62, reset: NOW + 144 * MIN }, { name: "week", left: 41, reset: NOW + 3 * D }] }),
    sub("codex", "Codex", "ChatGPT Pro", [{ ...mod("gpt-6.3-astra", "GPT-6.3 Astra", five, 400000), fast: "fast" }, mod("gpt-6.1-sol", "GPT-6.1 Sol", four, 400000)], { wins: [{ name: "5h", left: night ? 6 : 34, reset: NOW + (night ? 30000 : 337 * MIN) }, { name: "week", left: 73, reset: NOW + 5 * D }] }),
    sub("gemini", "Antigravity", "Google AI Pro", [mod("gemini-4-neon", "Gemini 4 Neon", three, 1000000)], { base: "antigravity", wins: [{ name: "5h", left: 95, reset: NOW + 3 * H }] }),
    sub("grok", "Grok", "SuperGrok", [mod("grok-4.7", "Grok 4.7", three, 256000)], { wins: [{ name: "2h", left: 100, reset: NOW + 72 * MIN }, { name: "week", left: 58, reset: NOW + 4 * D }] }),
    sub("opencode", "OpenCode", "Go", [mod("glm-5.1", "GLM 5.1")], { wins: [{ name: "week", left: 47, reset: NOW + 38 * H }] }),
    sub("kimi", "Kimi", "Allegretto", [mod("kimi-k3", "Kimi K3")], { wins: [{ name: "week", left: 80, reset: NOW + 2 * D }] }),
  ];
  const lanes = [
    { id: "small", name: L("简单改动", "Small changes"), hint: L("调整文案、批量重命名", "Copy tweaks, bulk renames"), how: "auto", team: [{ who: "claude", model: "claude-haiku-5-5" }], spare: [{ who: "opencode" }, { who: "codex" }] },
    { id: "build", name: L("实现功能", "Build"), hint: L("编写代码、补充测试", "Write code and tests"), how: "auto", team: [{ who: "codex" }], spare: [{ who: "claude", model: "claude-sonnet-5-6" }, { who: "gemini" }] },
    { id: "search", name: L("调研搜索", "Research"), hint: L("阅读代码、检索资料", "Read code, look things up"), how: "auto", team: [{ who: "gemini" }], spare: [{ who: "claude", model: "claude-sonnet-5-6" }, { who: "kimi" }] },
    { id: "review", name: L("审查找茬", "Review"), hint: L("审查方案与代码问题", "Question plans and code"), how: "all", team: [{ who: "grok" }, { who: "codex" }], spare: [{ who: "gemini" }] },
    { id: "art", name: L("画面美术", "Visual design"), hint: L("界面、动效、图像生成", "Interface, motion, images"), how: "auto", team: [{ who: "gemini" }], spare: [{ who: "claude", model: "claude-opus-5-6" }] },
    { id: "hard", name: L("难题架构", "Hard problems"), hint: L("复杂或不确定性高的任务", "Complex or uncertain work"), how: "auto", team: [{ who: "claude", model: "claude-opus-5-6" }], spare: [{ who: "codex" }] },
  ];

  // ---------- 开场之前的几段旧对话 ----------
  let n = 0; const id = p => `${p}-${String(++n).padStart(4, "0")}`;
  const tok = k => ({ in: k * 60, read: k * 780, write: k * 120, out: k * 40 });
  const day = b => { const d = new Date(NOW - b * D); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
  const project = (name, folder, boss, desc, more = {}) => { const p = path.join(work, folder); fs.mkdirSync(p, { recursive: true }); fs.writeFileSync(path.join(p, "README.md"), `# ${name}\n\n${desc}\n`); return { id: id("p"), name, path: p, desc, boss, at: NOW - 20 * D, memo: [], keep: true, spend: {}, ...more }; };
  const first = who => members.find(m => m.id === who).models[0].id;
  const talk = (p, x) => {
    const me = id("t"), from = NOW - x.ago, end = from + x.mins * MIN, items = [], boss = x.boss ?? p.boss;
    const ses = [], jobs = (x.jobs ?? []).map(([who, title, a, b, result, model]) => {
      const s = { id: id("s"), who, n: 1, model: model ?? first(who), effort: "medium", used: 24000 + n * 700, cap: 170000, at: end }; ses.push(s);
      const f = from + a * x.mins * MIN, to = from + b * x.mins * MIN; let trail; for (let ms = 0; ms < to - f; ms += 1000) if (Math.sin(ms / 9000 + n) > -0.55) trail = mark(trail, ms);
      const j = { id: id("j"), ses: s.id, who, lane: "build", title, state: "done", task: title, result, steps: 5, files: ["src/home/WeekCard.tsx"], from: f, to, tokens: tok(40), trail };
      save(`threads/${s.id}.json`, [{ id: id("i"), at: f, t: "say", text: title, by: boss }, { id: id("i"), at: f + 2000, t: "steps", list: [["read", "src/home/Today.tsx"], ["edit", "src/home/index.tsx"], ["run", "npm test"]].map(([verb, what], i) => ({ id: `${i}`, at: f + i * 9000, verb, what, ok: true })) }, { id: id("i"), at: to, t: "say", text: result }]);
      return j;
    });
    items.push({ id: id("i"), at: from, t: "me", text: x.ask }, { id: id("i"), at: from + 3000, t: "steps", list: (x.steps ?? [["read", "README.md"], ["read", "src/home/index.tsx"]]).map(([verb, what], i) => ({ id: `${i}`, at: from + i * 4000, verb, what, ok: true })) });
    if (jobs.length) items.push({ id: id("i"), at: from + 20000, t: "say", text: x.split }, { id: id("i"), at: from + 21000, t: "team", jobs: jobs.map(j => j.id) });
    items.push({ id: id("i"), at: end - 4000, t: "say", text: x.say }, { id: id("i"), at: end, t: "end", ms: x.mins * MIN, jobs: jobs.length, files: jobs.length || 1 });
    const model = first(boss), t = { id: me, project: p.id, title: x.title, mode: "split", boss, model, effort: "high", perm: "ask", state: "done", at: from, touched: end, seen: end + 1000, ses, jobs, marks: [{ at: from, kind: "say", who: "me", text: x.ask.slice(0, 80) }], rounds: [{ from, to: end }], used: 30000 + x.mins * 1500, cap: 170000, tokens: Object.fromEntries([[boss, tok(60 + x.mins)], ...jobs.map(j => [j.who, tok(70)])]), end: x.say.slice(0, 120) };
    save(`talks/${me}.json`, { talk: t, back: { boss: { who: boss, model, id: `native-${me}` }, ses: {}, queue: [], inbox: [], round: from } });
    save(`threads/${me}.json`, items);
  };
  const a = project(L("天气小站", "Weather desk"), "weather", "claude", L("给自己看的天气网页，首页要一眼看懂", "A weather page for myself, clear at a glance"), { pinned: true, memo: [{ id: "m-1", text: L("温度一律显示整数，不带小数", "Always show temperatures as whole numbers"), at: NOW - 9 * D }, { id: "m-2", text: L("接口用 open-meteo，不用密钥", "Use open-meteo; it needs no key"), at: NOW - 6 * D }] });
  const b = project(L("读书笔记", "Reading notes"), "notes", "gemini", L("读完一本记一页", "One page per book")), c = project(L("周报", "Weekly notes"), "weekly", "codex", L("每周五写给自己看", "Written for myself every Friday"));
  for (let i = 0; i < 20; i++) { a.spend[day(i)] = Math.round(90000 + Math.abs(Math.sin(i * 1.7)) * 420000); if (i % 2) c.spend[day(i)] = Math.round(40000 + Math.abs(Math.cos(i)) * 160000); }
  for (const [f, text] of Object.entries(code)) { const p = path.join(a.path, f); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); }
  if (night) talk(a, { title: S.prompt, ago: 84 * MIN, mins: 6, ask: S.prompt, split: L("分三件同时做。", "Three jobs, all at once."), say: S.endYes, jobs: [["codex", S.jobs[0].title, .3, .9, S.codexYes], ["gemini", S.jobs[1].title, .3, .7, S.gemini], ["claude", S.jobs[2].title, .3, .6, S.haiku, "claude-haiku-5-5"]] });
  talk(a, { title: L("天气图标对不齐", "Weather icons don't line up"), ago: 5 * H, mins: 9, ask: L("晴天和多云两个图标高低不一样", "The sunny and cloudy icons sit at different heights"), say: L("两个图标的基线统一了，都按 24 的画布居中。", "Both icons now share a baseline and are centred on a 24 grid."), boss: "codex" });
  talk(a, { title: L("预报接口换一家", "Switch the forecast API"), ago: 27 * H, mins: 24, ask: L("预报表总是超时，能不能换一家接口", "The forecast table keeps timing out. Can we use another API?"), split: L("拆成两件：查新接口，改取数的代码。", "Two jobs: look into the new API and change the fetching code."), say: L("换成 open-meteo 了，断网时退回上一次的结果。\n\n- 首页打开从 3.2 秒降到 0.8 秒\n- 旧接口的代码删掉了", "Switched to open-meteo, with the last result kept when offline.\n\n- The home page opens in 0.8 s, down from 3.2 s\n- The old API code is gone"), jobs: [["gemini", L("查新接口的限流和字段", "Check the new API's limits and fields"), .1, .4, L("每天一万次，够用。字段名列在 docs/api.md。", "Ten thousand calls a day, plenty. Fields are listed in docs/api.md.")], ["codex", L("改取数的代码，补断网的情况", "Change the fetching code and handle offline"), .15, .85, L("改完了，断网时用上一次的结果。", "Done. It falls back to the last result when offline.")]] });
  talk(a, { title: L("首页布局重排", "Rework the home layout"), ago: 3 * D, mins: 42, ask: L("首页太挤了，重新排一下，先看重点", "The home page is crowded. Rearrange it so the main things come first."), split: L("拆成三件，分头做。", "Three jobs, done separately."), say: L("重排好了：当天的温度放最大，其余收成一行。\n\n- 手机上单列\n- 深色模式也看过", "Rearranged: today's temperature is the largest, the rest fits on one line.\n\n- Single column on phones\n- Dark mode checked too"), jobs: [["codex", L("重写首页的网格", "Rewrite the home grid"), .1, .7, L("网格改成两栏，手机上单列。", "Two columns now, one on phones.")], ["claude", L("收短几处文案", "Shorten some labels"), .1, .4, L("5 处改短了。", "Five labels shortened."), "claude-haiku-5-5"], ["grok", L("挑一挑窄屏的毛病", "Look for narrow-screen problems"), .72, .92, L("没有横向滚动，字号合适。", "No sideways scrolling, and the type size is fine.")]] });
  talk(a, { title: L("为什么不用网格自动排", "Why not let the grid auto-fit"), ago: 4 * D, mins: 3, ask: L("为什么没用 grid 的 auto-fit", "Why didn't you use grid auto-fit?"), say: L("auto-fit 在 700 到 900 之间会掉成两列半，当天那块就不居中了。", "Between 700 and 900 px auto-fit drops to two and a half columns, so today's block is off centre.") });
  talk(b, { title: L("把三月的笔记合成一页", "Merge the March notes"), ago: 2 * D, mins: 6, ask: L("三月的五篇合成一页，按书名排", "Merge the five March notes into one page, sorted by title"), say: L("合好了，五篇都在 2026-03.md 里，按书名排。", "Merged. All five are in 2026-03.md, sorted by title.") });
  talk(c, { title: L("这周的周报", "This week's notes"), ago: 30 * H, mins: 5, ask: L("把这周做完的事写成周报", "Write up what got done this week"), say: L("写好了，放在 week-52.md，一共四条。", "Written to week-52.md, four items in all.") });
  const days = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [day(i), { claude: Math.round(120000 + Math.abs(Math.sin(i)) * 300000), codex: Math.round(90000 + Math.abs(Math.cos(i * 1.3)) * 260000), gemini: Math.round(40000 + Math.abs(Math.sin(i * 2.1)) * 90000) }]));
  save("state.json", { settings: { lang, theme: "dark", full: 85, lean: true, water: "abyss" }, projects: [a, b, c], trusts: [], days, lanes });
  const skill = (name, desc) => { for (const base of [".claude/skills", ...(name === "weather-icons" ? [] : [".codex/skills"])]) save(`${base}/${name}/SKILL.md`, `---\nname: ${name}\ndescription: ${desc}\n---\n\n# ${name}\n\n${desc}\n`); };
  skill("weather-icons", L("画天气图标：24 的画布，线宽 1.5，圆角", "Draw weather icons on a 24 grid with 1.5 strokes and round corners"));
  skill("release-notes", L("把改动写成给用户看的版本说明", "Turn changes into release notes people can read"));
  skill("narrow-screens", L("检查窄屏排版：不横向滚动，字够大", "Check narrow layouts: no sideways scrolling, readable type"));

  // ---------- 假引擎：照剧本说话、动手 ----------
  let turns = 0, t0 = 0, answered = 0, reset = 0, resumed = 0, ok = true; const later = [];
  const clock = async (ms, from = t0) => wait(Math.max(0, from + ms - Date.now()));
  const answer = () => answered ? Promise.resolve() : new Promise(r => later.push(r));
  const start = o => {
    const turn = `r${++turns}`; let over = false, end; const done = new Promise(r => { end = e => { over = true; r(e); }; });
    const chief = o.tools.some(x => x.name === "dispatch"), back = o.prompt.includes("<results>"); let k = 0, used = 9000 + o.prompt.length;
    const step = async (verb, what, from, to, base = t0, out = "", file = verb === "edit") => { if (over) return; await clock(from, base); const s = `${turn}-${++k}`; o.on.step(s, verb, what, file ? path.join(o.cwd, what) : undefined); o.on.context((used += 900), 200000); if (typeof to === "number") await clock(to, base); else { await to; } o.on.stepEnd(s, true, out); };
    const type = async (text, from, to, base = t0) => { await clock(from, base); const size = Math.max(1, Math.ceil(text.length / Math.max(1, (to - from) / 50))); for (let i = 0; i < text.length; i += size) { o.on.text(text.slice(i, i + size)); await wait(48); } o.on.pause(); };
    const job = title => o.prompt.includes(title);
    void (async () => {
      o.on.session(o.session ?? `native-${turn}`);
      if (night) {
        if (chief && !back) { await step("read", "data/README.md", 200, 600); await step("read", "src/chart/Year.tsx", 700, 1100); await type(N.plan, 1200, 1900); await clock(2000); await o.on.call("dispatch", { jobs: N.jobs }); await type(N.sent, 2150, 2500); return end({ ok: true }); }
        if (chief) { const t = Date.now(); if (!resumed) { return end({ ok: true }); } await step("run", "npm test", 150, 900, t, L("12 个测试都过", "12 tests passed")); await step("read", "data/2025/12.json", 1000, 1300, t); await type(line === "move" ? N.moved : N.end, 1400, 2300, t); return end({ ok: true }); }
        if (job(N.jobs[1].title)) { await step("web", "open-meteo.com/en/docs/historical-weather-api", 2500, 4200); await step("read", "src/api/history.ts", 4400, 5000); await type(N.gemini, 5200, 5800); return end({ ok: true }); }
        const month = m => `data/2025/${String(m).padStart(2, "0")}.json`;
        if (!reset) {
          await step("read", "src/chart/Year.tsx", 2600, 3000);
          for (let m = 1; m <= 5; m++) await step("edit", month(m), 2100 + m * 1000, 2700 + m * 1000);
          await step("run", "npm test -- history", 7900, 8500, t0, L("5 个月都对得上", "5 months match"));
          await clock(8900); reset = Date.now() + 9000; const m = members.find(x => x.id === "codex"); m.wins = [{ name: "5h", left: 0, reset }, m.wins[1]]; m.quota = { via: "cli", at: Date.now() };
          return end({ ok: false, why: "quota" });
        }
        resumed = Date.now();
        for (let m = 6; m <= 12; m++) await step("edit", month(m), (m - 6) * 700 + 200, (m - 6) * 700 + 700, resumed);
        await step("edit", "src/chart/Year.tsx", 5200, 5800, resumed); await step("run", "npm test -- history", 6000, 6600, resumed, L("12 个测试都过", "12 tests passed"));
        await type(N.codex, 6800, 7300, resumed); return end({ ok: true });
      }
      if (chief && !back) {
        await step("read", "README.md", 180, 480); await step("read", "src/home/Today.tsx", 560, 980); await step("search", "forecast(", 1080, 1500, t0, "src/home/Today.tsx\nsrc/api/forecast.ts");
        await type(S.plan, 1800, 2800); await clock(3000); await o.on.call("dispatch", { jobs: S.jobs }); await type(S.sent, 3200, 3650); return end({ ok: true });
      }
      if (chief) { // 三件都交回来才核对，前两件回来时只是记下
        const t = Date.now(); await step("run", "npm test", 60, 380, t, L("9 个测试都过", "9 tests passed")); await type(ok ? S.endYes : S.endNo, 430, 1250, t); return end({ ok: true });
      }
      if (job(S.jobs[2].title)) { await step("search", L("明日", "Next day"), 3600, 4300, t0, "src/text/home.ts:12\nsrc/text/home.ts:31\nsrc/text/week.ts:4"); await step("edit", "src/text/home.ts", 4500, 5200); await step("run", "npm test -- text", 5500, answer().then(() => clock(1700, answered)), t0, L("3 个测试都过", "3 tests passed")); await type(S.haiku, 1900, 2700, answered); await clock(2950, answered); return end({ ok: true }); }
      if (job(S.jobs[1].title)) { await step("web", "open-meteo.com/en/docs", 3450, 4900); await step("read", "src/api/forecast.ts", 5100, 5800); await step("web", "open-meteo.com/en/docs#forecast_days", 6100, answer().then(() => clock(2500, answered)), t0); await type(S.gemini, 2800, 3700, answered); await clock(3950, answered); return end({ ok: true }); }
      await step("read", "src/home/Today.tsx", 3300, 3800); await step("edit", "src/home/WeekCard.tsx", 4000, 5000); await step("edit", "src/home/week.css", 5200, 6000); await clock(6800);
      const r = await o.on.ask(S.ask); answered = Date.now(); ok = r.ok; for (const f of later) f();
      if (ok) { await step("run", "npm install date-fns --save", 120, 1300, answered, "added 1 package"); await step("edit", "src/home/WeekCard.tsx", 1450, 2300, answered); }
      else { await type(S.codexNo1, 200, 900, answered); await step("edit", "src/time.ts", 1050, 1500, answered); await step("edit", "src/home/WeekCard.tsx", 1600, 2300, answered); }
      await step("run", "npm test -- WeekCard", 2450, 4000, answered, L("6 个测试都过", "6 tests passed")); await type(ok ? S.codexYes : S.codexNo, 4150, 5200, answered); await clock(5450, answered); end({ ok: true });
    })().catch(e => { console.error(e); process.exit(1); });
    return { done, say: () => false, stop: () => end({ ok: false, stopped: true, why: "you" }) };
  };
  const read = who => { const m = members.find(x => x.id === who); if (reset && Date.now() >= reset && m?.id === "codex") { m.wins = [{ name: "5h", left: 100, reset: reset + 5 * H }, m.wins[1]]; m.quota = { via: "cli", at: Date.now() }; delete m.spent; } };
  const accounts = () => ({
    setups: () => [], web: () => undefined, webSites: () => [], town: () => [], bench: () => [], members: () => members, vendors, check: async () => {}, fresh: async ids => ids.forEach(read), spent: (who, until) => { members.find(m => m.id === who).spent = until; },
    left: who => { read(who); const m = members.find(x => x.id === who); return m?.wins ? Math.min(...m.wins.map(w => w.left)) : null; }, launch: async who => ({ harness: members.find(m => m.id === who).harness, bin: "/usr/bin/false", env: {}, close() {} }), stop() {},
  });
  const hub = await serve({ dir, root: dir, port: 0, key: "k".repeat(40), env: { HOME: dir, SHARK_HOME: dir, SHARK_DESKTOP_AUTO: "0" }, log() {}, fake: { start, accounts, command: async () => "" } });
  await hub.carryOn?.();
  const call = async (name, arg) => { const r = await fetch(`http://127.0.0.1:${hub.port}/api/${name}`, { method: "POST", headers: { "content-type": "application/json", "x-shark-key": "k".repeat(40) }, body: JSON.stringify(arg) }), v = await r.json(); if (!r.ok) throw Error(`${name}: ${JSON.stringify(v)}`); return v; };
  const ws = new WebSocket(`ws://127.0.0.1:${hub.port}/ws`, ["shark", "key." + "k".repeat(40)]); const log = []; let state, closed = 0, ask;
  // 回放和夜间时间轴都读整段对话。合并增量时保留先前帧里的对象。
  const talks = new Map();
  ws.on("message", d => {
    let p = JSON.parse(String(d));
    if (p.t === "hello") {
      state = p.state;
      for (const talk of state.talks) talks.set(talk.id, talk);
      return;
    }
    if (p.t === "talk-part") {
      const before = talks.get(p.id);
      if (!before) throw Error("对话增量缺少起始帧");
      const talk = { ...before, ...p.set };
      for (const key of p.drop ?? []) delete talk[key];
      if (p.jobs) {
        const jobs = new Map(before.jobs.map(j => [j.id, j]));
        for (const job of p.jobs) jobs.set(job.id, job);
        talk.jobs = [...jobs.values()];
      }
      p = { t: "talk", talk };
    }
    if (p.t === "talk") talks.set(p.talk.id, p.talk);
    if (p.t === "talk-gone") talks.delete(p.id);
    log.push([Date.now(), p]);
    if (p.t === "set" && p.asks?.length && !ask) ask = p.asks[0];
    if (p.t === "talk" && p.talk.title && p.talk.state === "done" && p.talk.rounds.at(-1).to && t0 && p.talk.at >= t0 - 50) closed = Date.now();
  });
  while (!state) await wait(20);
  const threads = {}; for (const k of state.talks) for (const x of [k.id, ...k.ses.map(s => s.id)]) threads[x] = (await call("thread", { id: x })).items;
  const skills = await call("skills.list", {}), docs = {}; for (const s of skills.skills ?? []) docs[s.name] = await call("skills.read", { name: s.name }).catch(() => null);
  await wait(300); log.length = 0; t0 = Date.now();
  await call("talk.send", { project: a.id, to: "new", mode: "split", boss: "claude", model: "claude-opus-5-6", effort: "high", perm: "ask", text: night ? N.prompt : S.prompt });
  const give = Date.now() + 40000;
  while (Date.now() < give && (!closed || Date.now() - closed < 400)) { await wait(20); if (ask && line === "move" && !ask.sent && Date.now() - ask.at > 700) { ask.sent = answered = Date.now(); await call("answer", { id: ask.id, do: "choose", picks: [ask.options[1].title] }); } if (ask && !night && !answered && !ask.sent && Date.now() - ask.at > 900) { ask.sent = Date.now(); await call("answer", { id: ask.id, do: { once: "yes", always: "always", no: "no" }[line] }); } }
  if (!closed) { for (const [t, p] of log.slice(-12)) console.error(t - t0, p.t, JSON.stringify(p).slice(0, 260)); throw Error(`${lang} ${line} 没跑完`); }
  fs.writeFileSync(out, JSON.stringify({ lang, line, dir, work, NOW, t0, reset, resumed, answered, asked: ask?.at, closed, state, threads, skills, docs, log }));
  ws.close(); await hub.close(false); fs.rmSync(dir, { recursive: true, force: true }); process.exit(0);
}

// ---------- 十份原始记录收成两份录像 ----------
const stampy = /^\d{4}-\d{2}-\d{2}$/, uuid = /\b[a-z]{1,4}-[0-9a-f]{10}\b|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
function pack(lang, raw, mark) {
  const tidy = (r, prefix, when, zero) => {
    const names = new Map(), text = s => s.replace(uuid, u => names.get(u) ?? (names.set(u, `${prefix}${names.size + 1}`), names.get(u))).replaceAll(r.work, `${HOME}/Projects`).replaceAll(r.dir, HOME), dayZero = new Date(r.NOW); dayZero.setHours(12, 0, 0, 0);
    const walk = v => Array.isArray(v) ? v.map(walk) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [stampy.test(k) ? `@d${Math.round((new Date(`${k}T12:00`) - dayZero) / D)}` : text(k), walk(x)])) : typeof v === "string" ? text(v) : typeof v === "number" && Math.abs(v - r.NOW) < 60 * D ? `@${Math.round(when(v) - zero)}` : v;
    return walk;
  };
  const drop = p => p.t === "set" && !["members", "asks", "trusts", "days"].some(k => k in p) || p.t === "oops";
  /** 几条线各自跑，一毫秒不差做不到：批准之前都用「允许一次」那遍的，批准之后的时刻从点下去算。 */
  const story = line => { const r = raw[line], w = tidy(r, "x", x => x, r.t0 - SENT); return { r, log: r.log.filter(([, p]) => !drop(p)).map(([t, p]) => [t - r.t0 + SENT, lean(w(p)), t]), w }; };
  const lean = p => { if (p.t === "set") { const { setups, town, bench, lanes, vendors, spread, syncs, ...rest } = p; return rest; } return p; };
  const main = story("once"), cut = main.r.answered, pre = main.log.filter(([, , t]) => t < cut).map(([t, p]) => [t, p]);
  const after = line => { const s = story(line); return s.log.filter(([, , t]) => t >= s.r.answered).map(([t, p, abs]) => [abs - s.r.answered, shift(p, -(s.r.answered - s.r.t0 + SENT))]); };
  // 批准之后的时刻记成 "@+123"：来访者停了多久才点都接得上
  const shift = (v, by) => Array.isArray(v) ? v.map(x => shift(x, by)) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, shift(x, by)])) : typeof v === "string" && /^@-?\d+$/.test(v) && Number(v.slice(1)) + by >= 0 ? `@+${Number(v.slice(1)) + by}` : v;

  // 夜里：真后台用几十秒跑完，按关键的几下对到分钟上。改派那条从点下去算起，三十八分钟做完
  const dusk = (n, line) => {
    const codexOut = n.log.find(([, p]) => p.t === "talk" && p.talk.jobs.some(j => j.hold))[0], back2 = n.log.find(([, p]) => p.t === "talk" && p.talk.at >= n.t0 - 50 && p.talk.jobs.some(j => j.who === "gemini" && j.state === "done"))[0];
    const spots = [[n.t0, -14], [n.t0 + 2000, -12.5], [back2, 4], [codexOut, 10], ...(line === "move" ? [[n.answered, 12], [n.closed, 50]] : [[n.reset, 239], [n.resumed, 242], [n.closed, 281]])];
    const minute = x => { let i = spots.findIndex(([t]) => x < t); if (i === 0) return x - n.t0 - 14 * MIN; if (i < 0) return x - n.closed + spots.at(-1)[1] * MIN; const [a, p] = spots[i - 1], [b, q] = spots[i]; return (p + (x - a) / (b - a) * (q - p)) * MIN; };
    // 屏上写着的恢复时刻也要跟着换；额度窗口自己的恢复时间不在这几十秒里，单独对
    const clockText = new Date(n.reset).toLocaleTimeString(lang === "en" ? "en-US" : "zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false }), walk = tidy(n, "n", x => x === n.reset ? 239 * MIN : x === n.reset + 5 * H ? 539 * MIN : x > n.closed + MIN ? x - n.t0 - 14 * MIN : minute(x), 0);
    const fix = v => JSON.parse(JSON.stringify(v).replaceAll(clockText, "02:59")), acts = new Map();
    const active = (sid, a, b = a) => { const l = acts.get(sid) ?? acts.set(sid, []).get(sid); l.push([a, b]); };
    const ms = v => Number(String(v).slice(1));
    return n.log.filter(([, p]) => !drop(p)).map(([t, p]) => {
      const at = Math.round(minute(t)), q = fix(lean(walk(p)));
      if (q.t === "item" && q.item.t === "end") q.item.ms = at - starts.get(q.thread);
      if (q.t === "item" && !starts.has(q.thread)) starts.set(q.thread, at);
      if (q.t === "item" || q.t === "add") active(q.thread, at);
      if (q.t === "step") active(q.thread, ms(q.step.at), q.step.ok === undefined ? undefined : at);
      // 航迹按真后台的时间画的，换了时间就按同一套算法重画
      if (q.t === "talk") for (const j of q.talk.jobs) if (j.trail && starts.has(j.ses)) { const from = ms(j.from), secs = new Set(); for (const [a, b] of acts.get(j.ses) ?? []) for (let x = a; x <= Math.min(b ?? a, at); x += 1000) if ((x / 1000 | 0) % 97 < 61) secs.add(Math.floor((x - from) / 1000)); let trail; for (const x of [...secs].filter(x => x >= 0).sort((x, y) => x - y)) trail = mark(trail, x * 1000); if (trail) j.trail = trail; }
      return [at, q];
    });
  };
  const n = raw.night, nw = tidy(n, "n", x => x - n.t0 - 14 * MIN, 0); let starts = new Map(); const nlog = dusk(n, "night"); starts = new Map(); const moved = dusk(raw.move, "move").filter(([t]) => t >= 12 * MIN).map(([t, p]) => [t - 12 * MIN, shift(p, -12 * MIN)]);
  // 零点那一刻是夜里那场的开头：Codex 手上那一步开得太早，界面会标黄说「3 分钟没有新动静」。只把这一步的开工往后挪一分钟
  const early = nlog.findIndex(([at, p]) => at < -3 * MIN && at > -4 * MIN && p.t === "step" && p.step.verb === "edit");
  if (early >= 0) { const [at, p] = nlog[early], was = p.step.at, now = `@${+was.slice(1) + MIN}`; for (const x of nlog) if (x[1].t === "step" && x[1].step.at === was) x[1].step.at = now; nlog.splice(early, 1); const to = nlog.findIndex(([t]) => t > at + MIN); nlog.splice(to, 0, [at + MIN, p]); }
  const { settings, members, vendors, lanes, projects, talks, days, trusts, asks, ...rest } = main.w(main.r.state), ns = nw(n.state); ns.members.find(m => m.id === "codex").wins[0].reset = `@${239 * MIN}`;
  // 「连接」页会列出这台电脑在局域网里的地址，不带进网页
  rest.remote.lan = [];
  return { lang, base: { settings, members, vendors, lanes, projects, talks, days, trusts, asks, ...rest }, threads: main.w(main.r.threads), pre, asked: main.r.asked - main.r.t0 + SENT, once: after("once"), always: after("always"), no: after("no"),
    night: { members: ns.members, projects: ns.projects, talks: ns.talks, threads: nw(n.threads), log: nlog, move: moved }, skills: main.w(main.r.skills), docs: main.w(main.r.docs), files: code };
}

if (process.argv[2] === "--run") await run(process.argv[3], process.argv[4], process.argv[5]);
else {
  const { tsImport } = await import("tsx/esm/api"), { mark } = await tsImport(at("product/trail.ts"), import.meta.url);
  // --pack <目录>：不重录，拿 KEEP_RAW 留下的原始记录再收一遍
  const had = process.argv[2] === "--pack" ? process.argv[3] : "", tmp = fs.mkdtempSync(path.join(os.tmpdir(), "live-raw-")), only = had ? "" : process.argv[2], keep = process.env.KEEP_RAW;
  const one = (lang, line) => had ? JSON.parse(fs.readFileSync(path.join(had, `${lang}-${line}.json`), "utf8")) : new Promise((ok, bad) => { const f = path.join(tmp, `${lang}-${line}.json`), p = spawn("nice", ["-n", "5", process.execPath, "--import", "tsx", self, "--run", lang, line, f], { cwd: root, stdio: ["ignore", "ignore", "inherit"] }); p.on("exit", c => c || !fs.existsSync(f) ? bad(Error(`${lang} ${line} 退出 ${c}`)) : (console.log(`录完 ${lang} ${line}`), ok(JSON.parse(fs.readFileSync(f, "utf8"))))); });
  try {
    await Promise.all((only ? [only] : ["zh", "en"]).map(async lang => {
      const [once, always, no, night, move] = await Promise.all(["once", "always", "no", "night", "move"].map(line => one(lang, line)));
      const text = JSON.stringify(pack(lang, { once, always, no, night, move }, mark)), file = at("site/src/live", `${lang}.json`);
      if (/\/var\/folders|\/private\/|live-record-/.test(text) || text.includes(os.userInfo().username)) throw Error("录像里有本机路径");
      fs.writeFileSync(file, text + "\n"); console.log(`${lang}.json ${(text.length / 1024).toFixed(0)} KB，压缩后 ${(gzipSync(text).length / 1024).toFixed(0)} KB`);
    }));
  } finally { if (keep) fs.cpSync(tmp, keep, { recursive: true }); fs.rmSync(tmp, { recursive: true, force: true }); }
}
