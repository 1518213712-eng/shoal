// 屏里那台 Mac 的后台。状态只有这一份：Mac 的界面收它的推送，手机经真的 DeskSession 收同一份，所以两边对得上。
// 状态一律换新的、不改旧的：每一刻都能留个底，夜里来回拖就是在底片之间跳，再把差的那点推出去。
import type { AppState, Ask, Calls, Item, Push, Settings, Talk, ThreadPage } from "../../../product/contract";
import { atId } from "../../../product/positions";
import { back, clock } from "./globals";
import { disk } from "./stub";
import { Tray } from "./tray";
import { setLang } from "../../../product/i18n";

export type Beat = [number, Push];
export interface Tape {
  lang: "zh" | "en"; base: AppState; threads: Record<string, Item[]>; pre: Beat[]; asked: number; once: Beat[]; always: Beat[]; no: Beat[];
  night: { members: AppState["members"]; projects: AppState["projects"]; talks: Talk[]; threads: Record<string, Item[]>; log: Beat[]; move: Beat[] };
  skills: Record<string, unknown>; docs: Record<string, unknown>; files: Record<string, string>;
}
export interface Book { app: AppState; threads: Readonly<Record<string, Item[]>> }

const DAY = 86400000;
/** 录像里的时刻记成「离开场多少毫秒」，放的时候换成剧情里的钟点。@+ 是从点下去那一刻算。 */
export function revive<T>(v: unknown, zero: number, tap = 0): T {
  const walk = (x: unknown): unknown => {
    if (typeof x === "string") return x[0] === "@" && /^@[+-]?\d+$/.test(x) ? (x[1] === "+" ? tap : zero) + Number(x.slice(1)) : x;
    if (Array.isArray(x)) return x.map(walk);
    if (x && typeof x === "object") return Object.fromEntries(Object.entries(x).map(([k, y]) => [k.startsWith("@d") ? stamp(zero + Number(k.slice(2)) * DAY) : k, walk(y)]));
    return x;
  };
  return walk(v) as T;
}
const stamp = (at: number) => { const d = new Date(at); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

const swap = <T extends { id: string }>(l: T[], v: T) => l.some(x => x.id === v.id) ? l.map(x => x.id === v.id ? v : x) : [v, ...l];
/** 一条推送落到状态上，和 app/src/live.ts 的 take 一样，只是不改旧的。 */
export function reduce(b: Book, p: Push): Book {
  const app = (v: Partial<AppState>): Book => ({ ...b, app: { ...b.app, ...v } });
  const thread = (id: string, f: (l: Item[]) => Item[]): Book => ({ ...b, threads: { ...b.threads, [id]: f(b.threads[id] ?? []) } });
  switch (p.t) {
    case "set": { const { t: _, ...v } = p; return app(v as Partial<AppState>); }
    case "project": return app({ projects: swap(b.app.projects, p.project) });
    case "project-gone": return app({ projects: b.app.projects.filter(x => x.id !== p.id), talks: b.app.talks.filter(x => x.project !== p.id) });
    case "talk": return app({ talks: swap(b.app.talks, p.talk) });
    case "talk-gone": return app({ talks: b.app.talks.filter(x => x.id !== p.id) });
    case "item": return thread(p.thread, l => l.some(x => x.id === p.item.id) ? l.map(x => x.id === p.item.id ? p.item : x) : [...l, p.item]);
    case "item-gone": return thread(p.thread, l => l.filter(x => x.id !== p.id));
    case "add": return thread(p.thread, l => l.map(x => x.id === p.id && x.t === "say" ? { ...x, text: x.text.slice(0, p.from) + p.text } : x));
    case "step": return thread(p.thread, l => l.map(x => x.id === p.id && x.t === "steps" ? { ...x, list: x.list.some(s => s.id === p.step.id) ? x.list.map(s => s.id === p.step.id ? p.step : s) : [...x.list, p.step] } : x));
    default: return b;
  }
}

type Reply = { [K in keyof Calls]?: (a: Calls[K][0]) => Calls[K][1] | Promise<Calls[K][1]> };
const deny = () => { throw new Error(world.lang === "en" ? "Not available in this demo. It works in the app." : "官网里的演示做不到这一步，下载后可以用"); };

const realNow = () => performance.now();
export const world = {
  book: { app: {} as AppState, threads: {} } as Book,
  tape: undefined as unknown as Tape,
  spoken: "zh" as "zh" | "en",
  get lang() { return this.spoken; },
  /** 后台那份换算出来的状态（「修改 …」「读取 …」）也用这个开关，一起拨。 */
  set lang(v) { this.spoken = v; setLang(v); },
  sinks: new Set<(text: string) => void>(),
  ears: new Set<(p: Push) => void>(),
  /** 来访者自己说过话的那几段：换场时收掉。 */
  own: new Set<string>(),
  /** 点了批准卡：由剧情接着演。返回真就是剧情接手了。 */
  onAnswer: (_: Calls["answer"][0], _ask: Ask): boolean => false,
  onSend: undefined as undefined | ((a: Calls["talk.send"][0]) => string | undefined),
  onSettings: (_: Partial<Settings>) => {},
  onMove: (_talk: string, _job: string): boolean => false,
  onStop: undefined as undefined | ((talk: string) => void),

  hello(sink: (text: string) => void) {
    this.sinks.add(sink); back.timeout(() => { if (this.sinks.has(sink)) sink(JSON.stringify({ t: "hello", state: this.book.app })); }, 0);
    return () => { this.sinks.delete(sink); };
  },
  push(p: Push) {
    this.book = reduce(this.book, p);
    if (p.t === "set" && p.settings) this.lang = p.settings.lang;
    const text = JSON.stringify(p); if (this.slow || this.mail.length) this.mail.push(text); else for (const f of this.sinks) f(text); for (const f of [...this.ears]) f(p);
  },
  /** 换场一次要推十几条，一帧送不完就先记着，后面几帧接着送。顺序不变。 */
  slow: false, mail: [] as string[],
  /** 送一点，最多花 ms 毫秒；都送完了返回真。 */
  post(ms: number) { const end = realNow() + ms; while (this.mail.length && realNow() < end) { const text = this.mail.shift()!; for (const f of this.sinks) f(text); } return !this.mail.length; },
  /** 跳到另一刻：只推不一样的。两边都是换新不改旧，没变的那些还是同一个对象，比一下就知道。 */
  morph(to: Book) {
    const was = this.book, set: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(to.app)) if (k !== "projects" && k !== "talks" && k !== "asks" && v !== (was.app as unknown as Record<string, unknown>)[k]) set[k] = v;
    if (Object.keys(set).length) this.push({ t: "set", ...set } as Push);
    if (to.app.asks !== was.app.asks && !to.app.asks.length && was.app.asks.length) this.push({ t: "set", asks: [] } as Push);
    for (const p of to.app.projects) if (was.app.projects.find(x => x.id === p.id) !== p) this.push({ t: "project", project: p });
    const keep = new Set(to.app.talks.map(k => k.id));
    for (const k of was.app.talks) if (!keep.has(k.id)) this.push({ t: "talk-gone", id: k.id });
    for (const k of [...to.app.talks].reverse()) if (was.app.talks.find(x => x.id === k.id) !== k) this.push({ t: "talk", talk: k });
    for (const id of new Set([...Object.keys(to.threads), ...Object.keys(was.threads)])) {
      const a = was.threads[id] ?? [], b = to.threads[id] ?? []; if (a === b) continue;
      const ids = new Set(b.map(x => x.id));
      if (a.length > 4 && !a.some(x => ids.has(x.id))) { this.book = { ...this.book, threads: { ...this.book.threads, [id]: b } }; this.push({ t: "thread-reset", thread: id }); continue; }
      for (const x of a) if (!ids.has(x.id)) this.push({ t: "item-gone", thread: id, id: x.id } as Push);
      for (const x of b) if (atId(a, x.id) !== x) this.push({ t: "item", thread: id, item: x });
    }
    if (to.app.asks.length && to.app.asks !== this.book.app.asks) this.push({ t: "set", asks: to.app.asks } as Push);
    // 推完以后内容一样了，换成目标那一份，下次比较才认得出是同一个对象
    this.book = to;
  },
  settings(v: Partial<Settings>) { this.push({ t: "set", settings: { ...this.book.app.settings, ...v } } as Push); },
  talk(id: string) { return this.book.app.talks.find(k => k.id === id); },
  patch(id: string, v: Partial<Talk>) { const k = this.talk(id); if (k) this.push({ t: "talk", talk: { ...k, ...v } }); },

  // ---------- 来访者自己说的话 ----------
  say(id: string, asked: string) {
    const en = this.lang === "en", k = this.talk(id); if (!k) return;
    const from = clock.date(), key = `v${from}${Math.floor(clock.now)}`, short = asked.length > 24 ? asked.slice(0, 24) + "…" : asked;
    const text = en ? `This is the demo on the website, so no real AI is connected and nothing was changed.\n\nIn the app, “${short}” goes to your own Claude, which plans the work, hands it out by your lanes and checks what comes back.` : `这里是官网上的演示，没有接上真的 AI，所以什么都没有改。\n\n装好群游以后，「${short}」会交给你自己的 Claude：它先想怎么分，按你的分工表派出去，交回来再核对。`;
    this.patch(id, { state: "work", pause: undefined, quotaWait: undefined, touched: from, rounds: [...k.rounds, { from }] });
    let n = 0; const step = Math.ceil(text.length / 26), item = (live: boolean): Item => ({ id: key, at: from + 700, t: "say", text: text.slice(0, n), ...(live ? { live: true } : {}) }) as Item;
    const type = () => {
      const now = this.talk(id); if (!now || now.state === "done" || now.rounds.at(-1)?.from !== from) return;
      n = Math.min(text.length, n + step); this.push({ t: "item", thread: id, item: item(n < text.length) });
      if (n < text.length) return void back.timeout(type, 60);
      const to = clock.date(); this.push({ t: "item", thread: id, item: { id: key + "e", at: to, t: "end", ms: to - from, jobs: 0, files: 0 } as Item });
      this.patch(id, { state: "done", touched: to, seen: to, end: text.slice(0, 120), rounds: now.rounds.map((r, i) => i === now.rounds.length - 1 ? { ...r, to } : r) });
      this.flush(id);
    };
    back.timeout(type, 900);
  },
  send(a: Calls["talk.send"][0]): Calls["talk.send"][1] {
    const from = clock.date(), old = a.to === "same" && a.talk ? this.talk(a.talk) : undefined, id = old?.id ?? `v${from}-${Math.floor(clock.now)}`, me = { id: `m${from}-${Math.floor(clock.now)}`, at: from, t: "me", text: a.text, ...(a.files?.length ? { files: a.files } : {}) } as Item;
    if (!old) { this.own.add(id); this.push({ t: "talk", talk: { id, project: a.project, title: a.text.slice(0, 24) || "…", mode: a.mode, boss: a.boss, model: a.model, effort: a.effort, perm: a.perm, state: "work", at: from, touched: from, seen: from, ses: [], jobs: [], marks: [], rounds: [], used: 5200, cap: 170000, tokens: {} } as Talk }); }
    // 正在做的那段先排着，等它这一轮说完再答
    if (old && old.state !== "done") { this.push({ t: "item", thread: id, item: { ...me, wait: true } as Item }); return { talk: id } as Calls["talk.send"][1]; }
    this.push({ t: "item", thread: id, item: me }); this.say(id, a.text);
    return { talk: id } as Calls["talk.send"][1];
  },
  /** 这一轮说完了，排着的那几句接着答。 */
  flush(id: string) {
    const waiting = (this.book.threads[id] ?? []).filter(i => i.t === "me" && i.wait);
    for (const i of waiting) if (i.t === "me") this.push({ t: "item", thread: id, item: { ...i, wait: undefined, at: clock.date() } as Item });
    const last = waiting.at(-1); if (last?.t === "me") this.say(id, last.text);
  },

  async call(name: string, arg: unknown): Promise<unknown> {
    const f = (replies as Record<string, ((a: unknown) => unknown) | undefined>)[name];
    return f ? await f(arg) : deny();
  },
};

// 演示记录都在内存里，分页边界仍要和 Store.tail、Store.view 一致。
const encoder = new TextEncoder();
const size = (s: string) => encoder.encode(s).length;
function weight(it: Item) {
  if (it.t === "me" || it.t === "say") return 80 + size(it.text);
  if (it.t === "steps") return it.list.reduce((n, s) => n + 100 + size(s.what) + size(s.out ?? ""), 60);
  return 200;
}
export function threadPage(book: Book, { id, before, limit }: Calls["thread"][0]): ThreadPage {
  const all = book.threads[id] ?? [], end = before === undefined ? all.length : all.findIndex(x => x.id === before);
  if (end < 0) return { items: [], lost: true };
  const count = Math.min(1000, Math.max(1, Math.floor(limit ?? 120) || 120)), bytes = count > 120 ? 1_000_000 : 300_000;
  let start = end;
  for (let n = 0; start && end - start < count && n < bytes;) n += weight(all[--start]!);
  const page: ThreadPage = { items: all.slice(start, end) };
  if (start) {
    page.more = true;
    const earlier = all.slice(0, start), from = book.app.talks.find(k => k.id === id)?.rounds.at(-1)?.from;
    if (from !== undefined) page.steps = { from, n: earlier.reduce((n, i) => n + (i.t === "steps" && i.at >= from ? i.list.length : 0), 0) };
    const wait = before === undefined ? earlier.filter(i => i.t === "me" && i.wait) : [];
    if (wait.length) page.wait = wait;
  }
  return page;
}

function checkMember(id: string, soft = false) {
  const get = () => world.book.app.members.find(m => m.id === id);
  const set = (member: AppState["members"][number]) => world.push({ t: "set", members: world.book.app.members.map(m => m.id === id ? member : m) });
  const m = get();
  if (!m || soft && (m.refreshing || clock.date() - (m.quota?.at ?? 0) < 60_000)) return;
  if (m.refreshing) { set({ ...m, queued: true }); return; }
  set({ ...m, refreshing: true });
  const finish = () => {
    const current = get();
    if (!current?.refreshing) return;
    const { refreshing, queued, refreshError, quota, ...rest } = current;
    set({ ...rest, ...(quota && { quota: { ...quota, at: clock.date() } }), ...(queued && { refreshing: true }) });
    if (queued) back.timeout(finish, 600);
  };
  back.timeout(finish, 600);
}

const stop = (id: string, job?: string) => {
  const k = world.talk(id), at = clock.date(); if (!k) return;
  world.onStop?.(id);
  world.patch(id, { ...(job ? {} : { state: "done" as const, pause: undefined, quotaWait: undefined, touched: at, rounds: k.rounds.map((r, i) => i === k.rounds.length - 1 && !r.to ? { ...r, to: at } : r) }), jobs: k.jobs.map(j => (job ? j.id === job : j.state !== "done") ? { ...j, state: "done" as const, cut: "you" as const, to: at, hold: undefined } : j) });
  if (!job) world.push({ t: "item", thread: id, item: { id: `c${at}`, at, t: "cut", why: "you", text: "" } as Item });
  if (world.book.app.asks.some(a => a.talk === id && (!job || a.job === job))) world.push({ t: "set", asks: world.book.app.asks.filter(a => a.talk !== id || !!job && a.job !== job) } as Push);
};
const memo = (project: string, f: (l: AppState["projects"][number]["memo"]) => AppState["projects"][number]["memo"]) => { const p = world.book.app.projects.find(x => x.id === project); if (p) world.push({ t: "project", project: { ...p, memo: f(p.memo) } }); return {}; };
const remote = (v: Partial<AppState["remote"]>) => { world.push({ t: "set", remote: { ...world.book.app.remote, ...v } } as Push); return {}; };
let ids = 0;
/** 那台 Mac 的屏幕和「随时连得上」。 */
export const power = { awake: true, screen: { dark: false, locked: false } };

/** 中转站只有一份：Mac 上的那页和手机上的那页都从这里取。 */
export const tray = new Tray({ now: () => clock.date(), mac: () => "MacBook Pro", tell: e => world.push(e) });

const replies: Reply = {
  ...tray.mac,
  "thread": a => threadPage(world.book, a),
  "answer": a => { const ask = world.book.app.asks.find(x => x.id === a.id); if (ask && !world.onAnswer(a, ask)) world.push({ t: "set", asks: world.book.app.asks.filter(x => x.id !== a.id) } as Push); return {}; },
  "talk.send": a => { const id = world.onSend?.(a); return id ? { talk: id } as Calls["talk.send"][1] : world.send(a); },
  "talk.stop": a => { if (!a.waitOnly || world.talk(a.talk)?.quotaWait) stop(a.talk); return {}; },
  "job.stop": a => { stop(a.talk, a.job); return {}; },
  "talk.resume": a => { world.say(a.talk, world.talk(a.talk)?.title ?? ""); return {}; },
  "talk.move": a => { if (!world.onMove(a.talk, a.job)) deny(); return {}; },
  "talk.plan": a => { const { talk, jobs: _, ...v } = a; world.patch(talk, Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x === null ? undefined : x])) as Partial<Talk>); return {}; },
  "talk.unsay": a => { const i = (world.book.threads[a.talk] ?? []).find(x => x.id === a.item); world.push({ t: "item-gone", thread: a.talk, id: a.item } as Push); return { text: i?.t === "me" ? i.text : "", ...(i?.t === "me" && i.files && { files: i.files }) }; },
  "talk.set": a => { const { id, seen, gone, title } = a; if (gone === "deleted") { world.push({ t: "talk-gone", id }); return {}; } world.patch(id, { ...(seen ? { seen: clock.date() } : {}), ...(title ? { title, auto: undefined } : {}), ...(gone !== undefined ? { gone: gone ?? undefined } : {}) }); return {}; },
  "talk.find": a => { const q = a.q.toLowerCase(), hits = world.book.app.talks.flatMap(k => [k.id, ...k.ses.map(s => s.id)].flatMap(id => (world.book.threads[id] ?? []).flatMap(i => (i.t === "say" || i.t === "me") && i.text.toLowerCase().includes(q) ? [{ talk: k.id, ...(id === k.id ? {} : { sub: k.jobs.find(j => j.ses === id)?.id ?? id }), item: i.id, at: i.at, who: i.t === "me" ? "me" : i.by ?? k.ses.find(s => s.id === id)?.who ?? k.boss, text: i.text.slice(Math.max(0, i.text.toLowerCase().indexOf(q) - 20)).slice(0, 120) }] : []))); return { hits: hits.slice(0, 40), more: hits.length > 40, talks: world.book.app.talks.length }; },
  "talk.where": () => ({}), "talk.show": deny, "talk.adopt": deny, "outside.list": () => ({ list: [] }), "sync.run": () => ({}),
  "file.look": a => ({ list: a.paths.map(p => { const f = p.replace(/^\/Users\/demo\/Projects\/[^/]+\//, ""), s = disk.files[f]; return s === undefined ? null : { path: p, kind: "file", size: size(s) }; }) }),
  "settings.set": a => { world.settings(a); world.onSettings(a); return {}; },
  "lanes.set": a => { world.push({ t: "set", lanes: a.lanes } as Push); return {}; },
  "project.set": a => { const p = world.book.app.projects.find(x => x.id === a.id); if (p) world.push({ t: "project", project: { ...p, ...a } }); return {}; },
  "project.drop": a => { world.push({ t: "project-gone", id: a.id }); return {}; }, "project.add": deny,
  "memo.add": a => { const id = `me${++ids}`; memo(a.project, l => [{ id, text: a.text, at: clock.date() }, ...l]); return { id }; },
  "memo.set": a => memo(a.project, l => l.map(m => m.id === a.id ? { ...m, ...(a.text !== undefined ? { text: a.text } : {}), ...(a.off !== undefined ? { off: a.off } : {}) } : m)),
  "memo.drop": a => memo(a.project, l => l.filter(m => m.id !== a.id)),
  "trust.drop": a => { world.push({ t: "set", trusts: world.book.app.trusts.filter(x => x.id !== a.id) } as Push); return {}; },
  "member.check": a => {
    for (const m of world.book.app.members) if (!a.id || a.id === m.id) checkMember(m.id, a.soft);
    return {};
  }, "member.login": deny, "api.add": deny, "api.set": deny, "api.drop": deny, "tool.setup": deny, "tool.stop": a => {
    const setups = world.book.app.setups, row = setups.find(s => s.state === "run" && s.who === a.who && (!a.form || s.form === a.form));
    if (row) world.push({ t: "set", setups: setups.filter(s => s !== row) });
    return {};
  }, "tool.open": deny, "agent.add": deny, "agent.set": deny, "agent.drop": deny,
  "skills.list": () => world.tape.skills as unknown as Calls["skills.list"][1], "skills.read": a => (world.tape.docs[a.name] ?? { text: "" }) as Calls["skills.read"][1], "skills.set": deny, "skills.sync": deny, "skills.unify": deny, "skills.add": deny,
  "power.state": () => ({ laptop: true, ac: true, battery: { left: 86, charging: true }, ...power.screen, up: clock.date() - 23220000, vault: true, awake: power.awake, allowed: true, nets: [] }),
  "power.awake": a => { power.awake = a.on; return {}; }, "power.clean": () => ({}), "power.allow": () => ({ ok: true }), "remote.pair": () => ({ no: "none" }),
  "remote.start": deny, "remote.install": deny, "remote.fixed": deny, "remote.unfix": deny, "remote.cf": deny, "remote.perm": deny, "remote.decide": () => ({}),
  "remote.always": a => remote({ always: a.on }), "remote.forget": a => remote({ devices: world.book.app.remote.devices.filter(d => d.id !== a.id) }), "remote.stop": deny,
  "remote.near": a => { const r = world.book.app.remote; return remote(r.near ? { near: { ...r.near, here: a.on, open: a.on } } : {}); },
};
(replies as Record<string, unknown>)["file.preview"] = (a: { path: string }) => { const f = a.path.replace(/^\/Users\/demo\/Projects\/[^/]+\//, ""), text = disk.files[f]; return text === undefined ? { problem: "missing" } : { path: a.path, text }; };
