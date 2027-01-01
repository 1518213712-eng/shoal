// 总导演：一只表、一份后台、几块屏。换场、拖时间、换语言都是「算出那一刻该是什么样，再把差的推出去」。
import type { Ask, Calls, Push } from "../../../product/contract";
import type { FarMac, FarShell } from "../../../product/far";
import type { LocalInput } from "../../../phone/src/pointer";
import { wind } from "./clock";
import { clock, back } from "./globals";
import { DeskSession, accepts, mobileReview, origin, phoneBoard } from "./hub.js";
import { disk } from "./stub";
import type { TrayFrom } from "../../../product/tray";
import type { PowerDo } from "../../../product/desk";
import { Screen } from "./stage";
import { power, reduce, revive, threadPage, tray, world, type Beat, type Book, type Tape } from "./world";
import type { Host, MacInside, PhoneInside, Port } from "./wire";
import type { Answer, Live, LiveEvent, Look, More, Scene, Spot } from "./index";

declare const SHOTS: string[];
type At = { mac?: HTMLElement; phone?: HTMLElement; other?: HTMLElement };
export interface Hand {
  /** 一步步走：往前 ms 毫秒，画一帧。逐帧导出和拍静图用。 */
  step(ms: number): void;
  /** 到剧情的哪一刻了，毫秒。 */
  now(): number;
  /** 走完一步等一下：真时间里的活都落定，两步之间新起头的动画也收住。 */
  settle(): Promise<void>;
}
const MIN = 60000, STORY = +new Date(2026, 11, 24, 21, 22), NIGHT = +new Date(2026, 11, 24, 23, 0), OUT = [0, 400, 800];
const NAMES: Record<string, string> = { gemini: "antigravity" };
const vendor = (id: string) => NAMES[id] ?? id;
const TURNS: [number, LiveEvent["at"]][] = [[10, "empty"], [25, "dimmed"], [240, "resumed"], [281, "done"], [510, "reminded"], [514, "opened"]];
/** 夜里手机翻到哪一页：0 对话，1 电脑面板（点熄屏），2 对话，3 面板（点亮），4 解锁那一格，5 对话里的结果。 */
const pageAt = (m: number) => m < 18 ? 0 : m < 36 ? 1 : m < 511 ? 2 : m < 513 ? 3 : m < 514 ? 4 : 5;
const FAR = "studio.example.com", CODE = "482915";

/** 中转站里早先放的几样，从旧到新。 */
const IPHONE: TrayFrom = { id: "iphone", name: "iPhone", kind: "web" };
const TRAY = {
  zh: [{ name: "src/api/forecast.ts", ago: 126.5 * MIN }, { text: "首页的字再大一点，周末给家里人看", ago: 47.5 * MIN, from: IPHONE }, { text: "npm run dev -- --host", ago: 12.5 * MIN }],
  en: [{ name: "src/api/forecast.ts", ago: 126.5 * MIN }, { text: "Make the home page type larger, family will see it this weekend", ago: 47.5 * MIN, from: IPHONE }, { text: "npm run dev -- --host", ago: 12.5 * MIN }],
};

/** 一种语言的全部录像，换成剧情里的钟点。 */
class Reel {
  /** 手机就连着这台电脑，「连接」页要对得上。 */
  base: Book; night0: Book; pre: Beat[]; log: Beat[]; readonly nights: Book[] = [];
  constructor(readonly tape: Tape) {
    this.base = revive<Book>({ app: tape.base, threads: tape.threads }, STORY); this.base.app.remote = { ...this.base.app.remote, stage: "live", via: "lan", perms: { screen: true, input: true }, phone: { name: "iPhone", since: STORY - 42 * MIN, link: "direct" } }; this.pre = revive(tape.pre, STORY);
    const n = tape.night, night = revive<Omit<typeof n, "log" | "move">>({ members: n.members, projects: n.projects, talks: n.talks, threads: n.threads }, NIGHT);
    this.night0 = { app: { ...this.base.app, members: night.members, projects: night.projects, talks: night.talks, asks: [] }, threads: night.threads };
    this.log = revive(n.log, NIGHT); let b = this.night0; for (const [, p] of this.log) this.nights.push(b = reduce(b, p));
  }
  after(v: Answer, tap: number) { return revive<Beat[]>(this.tape[v], STORY, tap); }
  moved(tap: number) { return revive<Beat[]>(this.tape.night.move, NIGHT, tap); }
}

export function play(at: At, first: Look, tapes: Record<"zh" | "en", () => Promise<Tape>>, base: string, tell: (e: LiveEvent) => void, more: More = {}): Live & { hand: Hand } {
  const manual = !!more.manual, WIN = more.size?.mac ?? { w: 1120, h: 720 };
  const look: Look = { ...first }, reels: Partial<Record<"zh" | "en", Reel>> = {};
  let reel: Reel, scene: Scene = "story", dead = false, on = true, ready = false, turn = 0;
  /** 这一场从什么时候开始（表上的毫秒）；放到第几条；弹卡和点下去的时刻。 */
  let began = 0, i = 0, beats: Beat[] = [], asked = -1, answered: Answer | null = null, tap = 0, after = 0, stopped = false, typed = false, minute = 0, late: { t: number; tap: number; books: Book[]; beats: Beat[] } | null = null, waits = false;
  let settings = {} as Book["app"]["settings"], dressed = new WeakMap<Book, Book>();
  let macSide: MacInside | undefined, phoneSide: PhoneInside | undefined, miniSide: MacInside | undefined, otherSide: MacInside | undefined;
  const say = (e: LiveEvent) => { if (!dead) tell(e); }, en = () => look.lang === "en", word = (z: string, e: string) => en() ? e : z;
  const later = (ms: number, f: () => void) => { const mine = turn; back.timeout(() => { if (mine === turn && !dead) f(); }, ms); };

  // ---------- 后台的样子 ----------
  const suit = () => { settings = { ...reel.base.app.settings, ...settings, lang: look.lang, theme: look.night ? "dark" : "light", water: look.water }; dressed = new WeakMap(); };
  /** 录像里的状态，换上来访者选的语言、水色，带上他自己开的那几段。 */
  const dress = (b: Book): Book => {
    let d = dressed.get(b); if (d) return d;
    const own = world.book.app.talks?.filter(k => world.own.has(k.id)) ?? [];
    d = { app: { ...b.app, settings, ...(waits && b.app.asks.length ? { asks: [] } : {}), ...(own.length ? { talks: [...own, ...b.app.talks] } : {}) }, threads: own.length ? { ...b.threads, ...Object.fromEntries(own.map(k => [k.id, world.book.threads[k.id] ?? []])) } : b.threads };
    dressed.set(b, d); return d;
  };
  const fold = (b: Book, list: Beat[], n = list.length) => { for (let k = 0; k < n; k++) b = reduce(b, list[k]![1]); return b; };
  /** 这一场的此刻，从头算出来。换语言、换场都靠它，和一路放过来的结果一样。 */
  const nowBook = (): Book => {
    if (scene === "night") return night();
    if (answered) return fold(fold(reel.base, reel.pre), beats, i);
    return fold(reel.base, beats, i);
  };
  const night = (): Book => {
    if (late && minute >= late.t) { let k = 0; while (k < late.beats.length && late.beats[k]![0] <= (minute - late.t) * MIN) k++; return k ? late.books[k - 1]! : reel.nights[last(reel.log, late.t * MIN)] ?? reel.night0; }
    return reel.nights[last(reel.log, minute * MIN)] ?? reel.night0;
  };
  const last = (l: Beat[], ms: number) => { let lo = 0, hi = l.length; while (lo < hi) { const m = (lo + hi) >> 1; if (l[m]![0] <= ms) lo = m + 1; else hi = m; } return lo - 1; };

  // ---------- 手机那一头 ----------
  let phase: "live" | "away" | "disconnected" = "live", away: "off" | undefined, desk: DeskSession | undefined, n = 0, eyes = false, port: Parameters<Port["join"]>[0] | undefined, shot: { key: string; jpeg: Uint8Array; thumb: string } | undefined;
  const copy = <T,>(v: T) => v === undefined ? v : JSON.parse(JSON.stringify(v)) as T;
  const source = () => { const a = world.book.app; return { talks: a.talks, projects: a.projects, asks: a.asks, thread: (id: string) => world.book.threads[id], member: (id: string) => a.members.find(m => m.id === id), now: clock.date() }; };
  const macName = () => "MacBook Pro";
  const calls = new Proxy({}, { get: (_, name) => (a: unknown) => world.call(String(name), a) }) as Record<string, (a: never) => unknown>;
  /** 屏幕黑没黑、锁没锁，两边都要知道。 */
  const screen = (v: Partial<typeof power.screen>) => { Object.assign(power.screen, v); port?.push({ t: "mac", ...power.screen }); black(power.screen.dark || power.screen.locked, power.screen.locked && !power.screen.dark ? hhmm() : ""); };
  const control = {
    ...Object.fromEntries((["power.state", "power.awake"] as const).map(k => [k, (a: unknown) => world.call(k, a)])),
    "power.do": (a: { do: PowerDo }) => {
      if (a.do === "light") screen({ dark: false }); else if (a.do === "lock") screen({ locked: true }); else if (a.do === "dark") screen({ dark: true });
      else { port?.push({ t: "away", do: "off" }); away = "off"; later(900, () => { black(true); phase = "away"; port?.change(); }); }
      return {};
    },
    // 演示里没有真密码，打什么都解得开
    "power.unlock": () => { screen({ dark: false, locked: false }); return {}; },
  };
  let blackOut = false;
  const black = (v: boolean, text = "") => { blackOut = v; for (const s of [mac, mini]) s?.dark(v, text); if (mac && !manual) mac.lane.rest = v; /* 盖着黑屏，底下不用画 */ };
  const wakeUp = () => { if (dead) return; screen({ dark: false, locked: false }); away = undefined; phase = "live"; port?.change(); void frame(); };
  const session = () => {
    void desk?.close(); n = 0;
    desk = new DeskSession({ state: () => world.book.app, calls, subscribe: f => { world.ears.add(f); return () => { world.ears.delete(f); }; }, thread: id => world.book.threads[id] ?? [], cached: id => world.book.threads[id], root: p => world.book.app.projects.find(x => x.id === p)?.path, home: "/Users/demo", mac: { name: macName(), os: "27.4", app: "1.0" }, now: () => clock.now, log() {}, push: m => port?.push(copy(m.p)), tray: { tray: tray.phone, from: () => IPHONE }, clip: tray.clip, power: control as never });
  };
  const reviews = () => { const a = world.book.app; return a.asks.map(x => { const from = origin(x, a.members, world.talk(x.talk)); return mobileReview(x, from.who, a.projects.find(p => p.id === x.project)?.name, from); }); };
  let told = 0;
  /** 待确认和进行中的列表走网关另一条路，不经 desk。凑一起再报，免得一口气重画十几遍。 */
  const news = () => { if (told || !port) return; told = back.timeout(() => { told = 0; port?.change(); }, 16) as number; };
  world.ears.add(p => { if (p.t === "set" ? p.asks || p.settings : p.t === "talk" || p.t === "talk-gone") news(); });
  const phonePort: Port = {
    snap: () => phase === "live" ? { phase, away: undefined, stuck: false, press: true, can: ["desk", "files", "point", "power", "unlock", "tray"], mac: macName(), lang: look.lang, water: settings.water, displays: [{ id: "1", name: word("内建显示器", "Built-in Display"), w: WIN.w, h: WIN.h }] as never, display: "1", link: "direct", rttMs: 12, perms: { screen: true, input: true }, asks: copy(reviews()), talks: copy(phoneBoard(source())), detail: null } : { phase, away, link: null, rttMs: null },
    async call(op, arg) {
      if (op === "wake") { if (phase === "disconnected") later(500, wakeUp); else if (away) later(2500, wakeUp); return {}; }
      if (op === "leave") { phase = "disconnected"; port?.change(); return {}; }
      if (phase !== "live" || !desk) throw Error(word("电脑没有连上", "The computer is not connected"));
      const r = await desk.call({ t: "call", n: ++n, do: op, arg: copy(arg) });
      await new Promise<void>(f => void back.timeout(f, 12));
      if (!r.ok) throw Error(r.error); return copy(r.data);
    },
    answer(id, ok, picks, keep) {
      const ask = world.book.app.asks.find(a => a.id === id); if (!ask) return false;
      const from = origin(ask, world.book.app.members, world.talk(ask.talk)); if (!accepts(mobileReview(ask, from.who, undefined, from), ok, picks, keep)) return false;
      back.timeout(() => void world.call("answer", picks ? { id, do: "choose", picks } : { id, do: ok ? (keep ?? "yes") : "no" }), 30);
      return true;
    },
    input: e => input(e),
    eyes(v) { if (eyes === v) return; eyes = v; if (v) { openMini(); void frame(); } },
    // 手机整页更新一次十几毫秒，等 Mac 不画的那一格再给它
    join(to) { port = { ...to, change: () => { if (ready && !manual && on) stirred = () => to.change(); else to.change(); } }; to.change(); void frame(); },
  };

  // ---------- 手机里看见的那台电脑 ----------
  let mini: Screen | undefined, nest: HTMLElement | undefined, seat: HTMLElement | undefined;
  const aim = () => mac ?? mini;
  const size = () => { if (!mini || !nest) return; mini.resize(WIN.w, WIN.h); };
  function openMini() {
    if (mini || !nest) return;
    seat = nest.ownerDocument.createElement("div"); seat.style.cssText = "position:absolute;inset:0;z-index:1;pointer-events:none;overflow:hidden"; nest.append(seat);
    mini = new Screen(seat, "mac", base, word("手机上看到的电脑画面", "The Mac as seen on the phone"), 11, { ...shared, first: { ...look }, mac: m => { miniSide = m; later(60, () => mirror(true)); } }, manual ? 1 : 4); mini.calm = mini.lane.every; mini.lane.phase = 2;
    mini.glass.remove(); size(); if (blackOut) mini.dark(true, "", true);
    if (manual) void mini.up.then(() => mini!.inside.freeze());
  }
  /** 手机里的画面跟着电脑走：看着哪一页、滚到哪儿、正打着什么字，都一样。 */
  const SCROLL = ["#chat", "#side .in", "#settings", "#pair", "#quota"];
  function mirror(all = false) {
    if (!mini || !miniSide || !mac || !macSide) return;
    const a = macSide.at(), b = miniSide.at();
    if (a.page !== b.page) miniSide.page(a.page); else if (!a.page && a.talk !== b.talk) { if (a.talk) miniSide.see(a.talk); else miniSide.home(a.project); }
    for (const q of SCROLL) { const x = mac.find(q), y = mini.find(q); if (x && y && Math.abs(x.scrollTop - y.scrollTop) > 1) y.scrollTop = x.scrollTop; }
    const x = mac.find("#text") as HTMLTextAreaElement | null, y = mini.find("#text") as HTMLTextAreaElement | null; if (x && y && (all || x.value !== y.value)) miniSide.type(x.value);
  }
  const picture = () => clock.hold(paint());
  async function paint() {
    const key = `${look.water}-${look.lang}-${look.night ? "night" : "day"}`; if (shot?.key === key) return shot;
    const name = SHOTS.includes(key) ? key : SHOTS.find(k => k.endsWith(`${look.lang}-${look.night ? "night" : "day"}`)); 
    const draw = async (w: number, h: number, img?: HTMLImageElement) => { const c = document.createElement("canvas"); c.width = w; c.height = h; const x = c.getContext("2d")!; x.fillStyle = look.night ? "#0a1030" : "#eef1fb"; x.fillRect(0, 0, w, h); if (img) x.drawImage(img, 0, 0, w, h); const b = await new Promise<Blob>(f => c.toBlob(v => f(v!), "image/jpeg", .86)); return new Uint8Array(await b.arrayBuffer()); };
    let img: HTMLImageElement | undefined; if (name) { img = new Image(); img.src = new URL(`shots/${name}.webp`, base).href; try { await img.decode(); } catch { img = undefined; } }
    const [jpeg, small] = [await draw(WIN.w, WIN.h, img), await draw(320, 206, img)]; let s = ""; for (const b of small) s += String.fromCharCode(b);
    return shot = { key, jpeg, thumb: btoa(s) };
  }
  /** 手机上最近看到的那一帧：右上角的小画面、「电脑面板」都拿它画，没翻到屏幕那页也得有。 */
  async function frame() { const p = await picture(); if (port && !dead) { later(200, () => { shown = true; }); port.frame(p.jpeg, WIN); } }

  let pointer = { x: .5, y: .5 }, dragging = false, field: HTMLInputElement | HTMLTextAreaElement | null = null;
  function input(e: LocalInput | Record<string, unknown>) {
    const m = e as { k: string; x?: number; y?: number; b?: string; n?: number; dx?: number; dy?: number; text?: string; s?: string; key?: string }, s = aim(); if (!s?.inside) return;
    if (blackOut && !away) screen({ dark: false });
    if (m.x !== undefined && m.y !== undefined) { pointer = { x: m.x, y: m.y }; mac?.cursor(pointer); say({ at: "pointer", x: m.x, y: m.y }); }
    const x = pointer.x * s.size.w, y = pointer.y * s.size.h, doc = s.frame.contentDocument!;
    if (m.k === "click" && m.b !== "right") for (let c = 0; c < (m.n ?? 1); c++) { s.inside.press("down", x, y, false); s.inside.press("up", x, y, false); const el = doc.elementFromPoint(x, y)?.closest<HTMLTextAreaElement>("textarea,input"); field = el ?? null; }
    if (m.k === "down") { dragging = true; s.inside.press("down", x, y, false); }
    if (m.k === "drag" && dragging) s.inside.press("move", x, y, false);
    if (m.k === "up" && dragging) { dragging = false; s.inside.press("up", x, y, false); }
    if (m.k === "scroll") for (let el = doc.elementFromPoint(x, y); el; el = el.parentElement) if (el.scrollHeight > el.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(el).overflowY)) { el.scrollTop -= m.dy ?? 0; break; }
    if ((m.k === "text" || m.k === "key") && field?.isConnected) {
      const key = m.key, v = field.value;
      if (m.k === "text") field.value = v + (m.text ?? m.s ?? ""); else if (key === "Backspace") field.value = v.slice(0, -1); else if (key === "Enter" || key === "Return") { field.form?.requestSubmit(); return; } else return;
      field.dispatchEvent(new (doc.defaultView as unknown as typeof globalThis).InputEvent("input", { bubbles: true }));
    }
  }

  // ---------- 另一台 Mac ----------
  // 前面那台填地址，弹出的窗口里是配对码；到那台上输进去，窗口里就是那台的对话。窗口装的是手机那套网页，和真软件一样。
  let farMacs: FarMac[] = [], farTold = new Set<(l: FarMac[]) => void>(), link: "none" | "code" | "matched" | "live" = "none";
  const far: FarShell = {
    list: async () => copy(farMacs),
    async add(url) {
      if (scene !== "other") throw Error(word("官网里的演示连不了别的电脑，下载后可以用", "This demo cannot connect to other computers. It works in the app."));
      const name = url.replace(/^https?:\/\//, "").replace(/\/.*$/, ""), m: FarMac = { id: "studio", name, base: `https://${name}`, known: false, stage: "connecting" };
      farMacs = [m, ...farMacs.filter(x => x.id !== m.id)]; farNews(); back.timeout(showCode, 260); return m;
    },
    async open(id) { if (id === "studio" && link === "live") pane && (paneBox!.style.opacity = "1"); }, async rename(id, name) { farMacs = farMacs.map(m => m.id === id ? { ...m, name } : m); farNews(); }, async forget(id) { farMacs = farMacs.filter(m => m.id !== id); farNews(); },
    async wake(id) { later(2500, () => { farMacs = farMacs.map(m => m.id === id ? { ...m, stage: "closed" as const, seen: clock.date() } : m); farNews(); }); return { sent: 1 }; },
    onChange(f) { farTold.add(f); },
  };
  const farNews = () => { for (const f of farTold) f(copy(farMacs)); };
  const farReset = () => {
    link = "none"; paneShow(false); farMacs = [{ id: "mini", name: "Mac mini", base: "", known: true, stage: "away", near: true, seen: clock.date() - 3 * 3600000, nets: [{ name: "en0", mac: "02:00:00:00:00:01", wired: true }] }]; farNews(); otherTell();
  };
  function showCode() { if (scene !== "other" || link !== "none") return; link = "code"; panePort?.change(); paneShow(true); otherTell(); say({ at: "coded" }); }
  const matched = () => {
    link = "matched"; panePort?.change(); otherTell();
    later(700, () => { link = "live"; farMacs = farMacs.map(m => m.id === "studio" ? { ...m, name: "Mac Studio", known: true, stage: "live" as const, seen: clock.date() } : m); farNews(); otherTell(); panePort?.change(); paneSide?.open(quiet().talks[0]!.id); say({ at: "linked" }); });
  };
  /** 那台 Mac 上开着的是另一个项目，已经做完。只看不改。 */
  const quiet = (): Book["app"] => {
    const b = reel.base.app, id = b.projects[1]?.id, { phone: _, ...r } = b.remote, fixed = { state: "ok", host: FAR } as never;
    return { ...b, settings, projects: b.projects.filter(p => p.id === id), talks: b.talks.filter(k => k.project === id), remote: link === "live" || link === "matched" ? { ...r, stage: "live", via: "fixed", fixed, codes: 0, phone: { name: macName(), since: clock.date(), link: "direct", kind: "mac" } as never } : { ...r, stage: "standby", via: "fixed", fixed, codes: link === "code" ? 1 : 0 } as never };
  };
  const otherTell = () => otherSink?.(JSON.stringify({ t: "set", remote: quiet().remote }));
  const quietHost: Pick<Host, "call" | "connect"> = {
    call: async (name, a) => {
      if (name === "remote.pair") { if ((a as { code: string }).code !== CODE || link !== "code") return { no: "none" }; matched(); return { name: macName() }; }
      return name === "thread" ? threadPage(reel.base, a as Calls["thread"][0]) : name === "talk.set" || name === "settings.set" ? {} : world.call(name === "talk.send" ? "remote.start" : name, a);
    },
    connect(sink) { otherSink = sink; back.timeout(() => sink(JSON.stringify({ t: "hello", state: quiet() })), 0); return () => { otherSink = undefined; }; },
  };
  let otherSink: ((s: string) => void) | undefined, other: Screen | undefined;
  function openOther() {
    if (other || !at.other) return;
    other = new Screen(at.other, "mac", base, word("另一台 Mac 上的群游", "Shoal on another Mac"), 23, { first: { ...look }, ...quietHost, far: { ...far, list: async () => [], onChange() {} }, mac: m => { otherSide = m; m.page("pair"); } }, manual ? 1 : 4); other.calm = other.lane.every; other.lane.phase = 2;
    if (manual) void other.up.then(() => other!.inside.freeze());
  }
  // 弹出来的那扇窗口
  let pane: Screen | undefined, paneBox: HTMLElement | undefined, paneSide: PhoneInside | undefined, panePort: Parameters<Port["join"]>[0] | undefined, paneDesk: DeskSession | undefined, paneAt = 0;
  const PANE = { w: 880, h: 580 };
  function openPane() {
    if (pane || !mac || !at.other) return;
    // 外面一圈是系统画的窗口：标题栏和三个圆点
    paneBox = document.createElement("div"); paneBox.style.cssText = "position:absolute;left:13%;top:13%;width:80%;height:80%;border-radius:10px;overflow:hidden;background:#1b1e2b;box-shadow:0 0 0 .5px #0009,inset 0 0 0 .5px #ffffff38,0 24px 60px #000a;opacity:0;visibility:hidden;translate:0 10px;transition:opacity .28s,translate .28s cubic-bezier(.22,1,.36,1),visibility 0s .28s";
    paneBox.innerHTML = `<div style="position:absolute;inset:0 0 auto;height:4.6%;display:flex;align-items:center;gap:5px;padding-left:8px;font:500 9px system-ui;color:#dfe3ee">${["#ff5f57", "#febc2e", "#28c840"].map(c => `<i style="width:8px;height:8px;border-radius:50%;background:${c}"></i>`).join("")}<span style="flex:1;text-align:center;padding-right:52px">Mac Studio</span></div><div style="position:absolute;inset:4.6% 0 0"></div>`;
    mac.box.append(paneBox);
    paneDesk = new DeskSession({ state: quiet, calls: new Proxy({}, { get: (_, name) => (a: unknown) => quietHost.call(String(name), a) }) as typeof calls, subscribe: () => () => {}, thread: id => reel.base.threads[id] ?? [], cached: id => reel.base.threads[id], root: p => world.book.app.projects.find(x => x.id === p)?.path, home: "/Users/demo", mac: { name: "Mac Studio", os: "27.4", app: "1.0" }, now: () => clock.now, log() {}, push: m => panePort?.push(copy(m.p)), tray: { tray: tray.phone, from: () => IPHONE }, clip: tray.clip, power: control as never });
    const view = (): ReturnType<Port["snap"]> => { const b = quiet(); return { lang: look.lang, water: settings.water, mac: "Mac Studio", home: true, ...(link === "live" ? { phase: "live", away: undefined, can: ["desk", "files", "point", "power", "unlock", "tray"] as never, displays: [{ id: "1", name: word("内建显示器", "Built-in Display"), w: WIN.w, h: WIN.h }] as never, display: "1", link: "direct", rttMs: 14, perms: { screen: true, input: true }, asks: [], talks: copy(phoneBoard({ talks: b.talks, projects: b.projects, asks: [], thread: (id: string) => reel.base.threads[id], member: (id: string) => b.members.find(m => m.id === id), now: clock.date() })), detail: null } : { phase: "pair", pair: { code: CODE, ...(link === "matched" ? { matched: true as const } : {}) }, talks: [], asks: [] }) }; };
    const port: Port = {
      snap: view, answer() { return false; }, input() {}, eyes() {}, join(to) { panePort = to; to.change(); },
      async call(op, arg) { if (link !== "live") throw Error(word("电脑没有连上", "The computer is not connected")); const r = await paneDesk!.call({ t: "call", n: ++paneAt, do: op, arg: copy(arg) }); await new Promise<void>(f => void back.timeout(f, 12)); if (!r.ok) throw Error(r.error); return copy(r.data); },
    };
    pane = new Screen(paneBox.lastElementChild as HTMLElement, "phone", base, word("连着那台 Mac 的窗口", "The window onto the other Mac"), 31, { ...shared, far: undefined, win: true, port, phone: p => { paneSide = p; } }, manual ? 1 : 4);
    pane.calm = pane.lane.every; pane.lane.phase = 1; pane.lane.rest = true; pane.resize(PANE.w, PANE.h * .954);
    if (manual) void pane.up.then(() => pane!.inside.freeze());
  }
  function paneShow(on: boolean) { if (!paneBox || !pane) return; pane.lane.rest = !on; Object.assign(paneBox.style, on ? { opacity: "1", visibility: "visible", translate: "0 0", transitionDelay: "0s" } : { opacity: "0", visibility: "hidden", translate: "0 10px" }); }
  /** 自己演一遍配对：填地址，看见数字，到那台上一位一位输进去。 */
  function pairUp() {
    if (link !== "none") { farReset(); return void later(500, pairUp); }
    const mine = ++clip, ok = () => mine === clip && scene === "other", type = (s: Screen, q: string, text: string, ms: number, then: () => void) => { const go = (k: number) => { if (!ok()) return; const el = s.find(q) as HTMLInputElement | null; if (!el) return; el.value = text.slice(0, k); el.dispatchEvent(new (el.ownerDocument.defaultView as unknown as typeof globalThis).InputEvent("input", { bubbles: true })); if (k < text.length) later(ms, () => go(k + 1)); else then(); }; go(1); };
    macSide?.page("pair"); otherSide?.page("pair");
    later(200, () => {
      if (!ok() || !mac || !other) return; const fold = mac.find("#fold-cx-add"); if (fold?.getAttribute("aria-expanded") === "false") fold.click();
      mac.find("#cx-link")?.scrollIntoView({ block: "nearest" });
      later(420, () => type(mac!, "#cx-link", FAR, 42, () => later(360, () => { if (!ok()) return; mac?.find('#pair [data-connect="add"]')?.click(); later(1500, () => { if (ok() && other) type(other, "#pair-pin", CODE, 230, () => {}); }); })));
    });
  }

  // ---------- 两块屏 ----------
  const shared: Pick<Host, "call" | "connect" | "first" | "far"> = { first: { ...look }, call: (name, a) => world.call(name, a), connect: sink => world.hello(sink), far };
  let mac: Screen | undefined, phone: Screen | undefined;
  const screens = () => [mac, phone, mini, other, pane].filter((s): s is Screen => !!s);
  const hhmm = () => { const d = new Date(clock.date()); return `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`; };
  let bar = "";

  // ---------- 剧情 ----------
  const topic = () => scene === "night" ? "n1" : "x1";
  const asking = (): Ask | undefined => world.book.app.asks.find(a => a.talk === topic());
  /** 一条推送落下去之前看一眼：剧情走到了哪一步，外面的鱼要知道。 */
  const notice = (p: Push) => {
    const id = topic();
    if (p.t === "item" && p.thread === id && p.item.t === "me") say({ at: "sent" });
    if (p.t === "item" && p.thread === id && p.item.t === "say" && !answered && !(world.book.threads[id] ?? []).some(x => x.t === "say")) say({ at: "split" });
    if (p.t === "set" && p.asks?.length) say({ at: "ask", who: vendor(p.asks[0]!.who) });
    if (p.t !== "talk" || p.talk.id !== id) return;
    const was = world.talk(id); let k = 0;
    for (const j of p.talk.jobs) {
      const old = was?.jobs.find(x => x.id === j.id);
      if (!old) { const who = vendor(j.who); later(OUT[k++] ?? 0, () => say({ at: "out", who })); }
      else if (old.state !== "done" && j.state === "done") say({ at: "back", who: vendor(j.who) });
    }
    if (was && was.state !== "done" && p.talk.state === "done") { say({ at: "end" }); later(900, () => { if (!phone?.active) phoneSide?.latest(); }); }
  };
  const TALK = 9400;
  /** 这一场从剧情的哪一刻开始，毫秒。 */
  const opens = (s: Scene) => s === "story" ? 0 : s === "talk" ? TALK : s === "ask" || s === "nod" ? 13000 : 13000 + 8000;
  const t = () => clock.now - began;
  const PROMPT = () => { const m = reel.tape.pre.find(([, p]) => p.t === "item" && p.item.t === "me")![1]; return m.t === "item" && m.item.t === "me" ? m.item.text : ""; };

  /** 换场的活排成几份，一帧做一份：全挤在一帧里，滚着的页面会顿一下。逐帧导出时不拆。 */
  let chores: (() => void)[] = [], since = 0, rolled = -1e9;
  const soon = (f: () => void) => { if (manual || !ready) f(); else chores.push(f); };
  const rolling = () => { rolled = performance.now(); };
  if (!manual) window.addEventListener("scroll", rolling, { passive: true });
  /** 手指还在滚就先不换，停下来或者等够了再换：一路滚过去的那几场不用白换。 */
  function turnTo() { if (want === scene) return; const now = performance.now(); if (now - rolled > 110 || now - since > 420) swap(); }
  const swap = () => { enter(want); if (scene === "night") seek(wantMinute); };
  /** 滚动一帧拨一次钟太费：记下要拨到几点，等屏里谁都不画的那一格再拨。 */
  let dial = false, leafing: (() => void) | undefined, stirred: (() => void) | undefined;
  const tidy = () => { if (!clock.spare) return; if (leafing) { const f = leafing; leafing = undefined; return f(); } if (stirred) { const f = stirred; stirred = undefined; return f(); } if (!world.post(3)) return; world.slow = false; const next = chores.shift(); if (next) return next(); if (dial) { dial = false; if (scene === "night" && minute !== wantMinute) seek(wantMinute); } };

  function enter(s: Scene) {
    // 手机的数据是直接看后台的，先翻页，不然会闪一下别的对话
    chores = []; leafing = ready && !manual && s !== "app" && s !== "other" ? () => { lively(); turnPhone(s); } : undefined; world.slow = ready && !manual;
    scene = s; turn++; asked = -1; answered = null; after = 0; stopped = false; typed = false; late = null; waits = false; tap = 0; field = null; dragging = false; clip++; shown = false; gate = 0; due = -1; leaf = -1; lit = "";
    world.own.clear(); dressed = new WeakMap(); disk.files = reel.tape.files; disk.sent.clear(); disk.clip = word("七天的卡片窄屏排成两行，字号跟着缩小一级。", "On narrow screens the seven-day card wraps to two rows, one type size smaller."); power.awake = true; power.screen = { dark: false, locked: false };  world.tape = reel.tape;
    for (const x of [mac, phone, other]) x?.leave();
    // 替人按到一半就换场了：手指要抬起来，不然下一场接着这一下
    if (phone?.inside) { phone.inside.press("cancel", 0, 0, true); }
    const from = opens(s); began = clock.now - from; mac?.cursor(null);
    if (s === "night") { minute = 0; clock.set(NIGHT, 59000); }
    else {
      clock.set(STORY + from); beats = reel.pre; i = last(reel.pre, s === "story" ? -1 : s === "talk" ? TALK : 1e9) + 1;
      if (s === "ask" || s === "nod") asked = from;
      if (opens(s) > 13000) { answered = "once"; tap = STORY + 13000; beats = reel.after("once", tap); i = beats.length; after = 13000; }
    }
    // 换场把卡收走，不是电脑上有人答了：先当成答过的，手机就不弹「电脑上已经处理了」
    if (opens(s) !== 13000) for (const x of [phone, pane]) for (const c of x?.all("#ask-track > *") ?? []) c.dataset.answered ||= "yes";
    tray.reset(look.lang, STORY, TRAY[look.lang]);
    world.morph(dress(nowBook())); if (blackOut || away || phase !== "live") { away = undefined; phase = "live"; port?.change(); void frame(); } screen({ locked: s === "app" }); if (s === "other" || link !== "none" || !farMacs.length) farReset();
    if (mini) mini.lane.rest = s !== "control"; if (other) other.lane.rest = s !== "other"; if (phone) phone.lane.rest = s === "app" || s === "other";
    if (mini) size(); soon(() => show(s));
  }
  /** 手机翻页、弹卡的那一小会儿画得勤一点：手机隔一格画一次，还是和 Mac、剧情推送错开。滑完降回去。 */
  let brisk = 0;
  const lively = () => { /* 没就绪前格格都画，和出静图时一样，换上去才对得上 */ if (manual || !ready || !phone || phone.active) return; const mine = ++brisk; phone.lane.every = 2; later(1300, () => { if (mine !== brisk) return; if (phone && !phone.active) phone.lane.every = phone.calm; }); };
  function show(s: Scene) {
    lively();
    // 先收掉来访者打开的弹层，再翻到这一场该在的那一页
    const esc = (x?: Screen) => x?.frame.contentDocument?.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); if (manual || touched) esc(mac);
    // 已经在那一页就不动；来访者动过的才从头摆一遍。每一步都要整页排版，各占一帧
    const fresh = manual || touched || !ready, want = s === "transfer" || s === "copy" ? "tray" : s === "other" ? "pair" : "", clear = () => { if (fresh || (mac?.find("#text") as HTMLTextAreaElement | null)?.value) macSide?.type(""); }; touched = false;
    soon(() => { if (fresh || (macSide?.at().page && macSide.at().page !== want)) macSide?.page(""); clear(); });
    soon(() => { if (s === "story") macSide?.home("p-0001"); else if (fresh || macSide?.at().talk !== topic()) macSide?.see(topic()); clear(); });
    if (s === "other") soon(() => { openOther(); openPane(); if (fresh || otherSide?.at().page !== "pair") otherSide?.page("pair"); });
    if (want) soon(() => { if (fresh || macSide?.at().page !== want) macSide?.page(want as "tray"); });
    if (s === "other") return void later(1500, pairUp);
    if (s !== "app" && (manual || !ready)) turnPhone(s);
  }
  function turnPhone(s: Scene) {
    if (!phoneSide) return;
    if (s === "night") { leaf = -1; return seek(minute); }
    // 画面先送到再翻过去，不让人看见软件自己等画面的那一页
    if (s === "control" || s === "power") void frame();
    if (s === "story") phoneSide.list(); else if (s === "control") phoneSide.pad(); else { phoneSide.open(topic()); if (s === "transfer" || s === "copy") later(300, () => leafTo("#pocket-layer .tiles", () => phoneSide!.transfer())); if (s === "power") later(300, () => leafTo(LOCK, () => phoneSide!.computer())); }
    if (mini) miniSide?.see(topic());
    if (s === "control") { mac?.cursor(pointer = { x: .5, y: .5 }); later(900, glide); } else mac?.cursor(null);
    if (s === "power") act([1700, () => poke(DIM)], [3600, () => poke(DIM)], [5200, () => poke(LOCK)], [7000, () => poke(LOCK)], [8300, () => poke("form.unlock button[type=submit]")]);
    if (s === "transfer") act([1500, () => poke("#pocket-layer .tiles button")], [4200, () => void world.call("tray.put", { text: word("周日下午有雨，记得带伞", "Rain on Sunday afternoon. Take an umbrella") })]);
    if (s === "copy") act([1300, paste], [2300, () => poke("#pocket-layer .paste + button")], [3400, () => reach("#tray .tr-row [data-tray=copy]")], [4300, () => { if (mac) hit(mac, mac.find("#tray .tr-row [data-tray=copy]")); }], [5200, () => { macSide?.page(""); if (macSide?.at().talk !== topic()) macSide?.see(topic()); }], [5700, () => reach("#text")], [6500, () => { macSide?.type(NOTE()); }]);
  }
  /** 对话还在路上时翻过去，读完会被它盖回来：没翻到就再翻一次。 */
  function leafTo(q: string, open: () => void, more = 3) { if (phone?.active || phone?.find(q)) return; open(); if (more) later(360, () => leafTo(q, open, more - 1)); }
  /** 手机在触控板那一页时先自己划一下，看得出两边是连着的。人一碰就停。 */
  let clip = 0, shown = false, touched = false;
  function glide() {
    if (!phone || !phoneSide) return; const mine = ++clip, pad = phone.find("#pad")?.getBoundingClientRect(); if (!pad?.width || !eyes || !shown) { later(120, () => { if (mine === clip) glide(); }); return; }
    const x = pad.x + pad.width * .22, y = pad.y + pad.height * .66, N = 78, go = (k: number) => { if (mine !== clip || !phone) return; if (k > N) { phone.inside.press("up", x + 205, y - 41, true); return; } const u = k / N, e = u * u * (3 - 2 * u); phone.inside.press(k ? "move" : "down", x + 205 * e, y - 70 * Math.sin(e * Math.PI * .8), true); back.timeout(() => go(k + 1), 16); };
    go(0);
  }

  // 手机那几件事各自演一遍，按的都是屏里的真按钮。来访者先动了手就停。
  const DIM = "#pocket-layer .power button:nth-child(2)", LOCK = "#pocket-layer .power button:nth-child(1)", NOTE = () => word("加一条提醒：周日下午有雨", "Add a reminder: rain on Sunday afternoon");
  const act = (...steps: [number, () => void][]) => { const mine = ++clip; for (const [ms, f] of steps) later(ms, () => { if (mine === clip && !phone?.active && !mac?.active) { lively(); f(); } }); };
  const poke = (q: string) => { if (phone) hit(phone, phone.find(q)); };
  function paste() { const box = phone?.find("#pocket-layer .paste"); if (!box) return; box.textContent = NOTE(); box.dispatchEvent(new (box.ownerDocument.defaultView as unknown as typeof globalThis).InputEvent("input", { bubbles: true })); }
  /** 电脑上的指针走过去。 */
  function reach(q: string) {
    const b = mac?.find(q)?.getBoundingClientRect(); if (!mac || !b?.width) return; const from = pointer, to = { x: (b.x + Math.min(b.width / 2, 90)) / mac.size.w, y: (b.y + b.height / 2) / mac.size.h }, mine = clip;
    const go = (k: number) => { if (mine !== clip || !mac) return; const u = k / 30, e = u * u * (3 - 2 * u); mac.cursor(pointer = { x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e }); if (k < 30) back.timeout(() => go(k + 1), 16); }; go(0);
  }

  let gate = 0, due = 0;
  function run() {
    if (scene === "night" || stopped) return;
    const now = t();
    if (scene === "story" && !answered) {
      // 发送之前，在输入框里一个字一个字打出来；来访者占着输入框就不跟他抢，直接发
      if (!typed && now >= 600) { typed = true; say({ at: "typing" }); }
      if (typed && now < 3200 && !mac?.active) { const all = [...PROMPT()], k = Math.min(all.length, Math.floor((now - 600) / 2300 * all.length)); const at = macSide?.at(); if (at && !at.page && !at.talk) macSide!.type(all.slice(0, k).join("")); }
    }
    const from = answered ? after : 0;
    // 每来一条 Mac 就整页重排一次，所以攒着，200 毫秒放一批，字还是一截一截地出来
    if (now >= gate) { due = now; gate = now + 200; }
    if (clock.spare) for (let most = 3; most && i < beats.length && beats[i]![0] + from <= due; most--) { // 一帧最多推三条：同一刻挤着十几条时摊到后面几帧，不掉帧
      // 「看它们做到哪了」：不弹卡，当作已经点过头，一路看到交回来
      const asks = beats[i]![1]; if (scene === "talk" && !answered && asks.t === "set" && asks.asks?.length) { answered = "once"; after = now; tap = clock.date(); beats = reel.after("once", tap); i = 0; break; }
      const p = beats[i++]![1], sent = p.t === "item" && p.item.t === "me" && p.thread === "x1"; notice(p); world.push(p);
      if (sent) { const at = macSide?.at(); macSide?.type(""); if (at && !at.page && !at.talk) later(20, () => macSide?.see("x1")); later(2300, () => { if (!phone?.active) { lively(); phoneSide?.open("x1"); } }); }
      if (p.t === "set" && p.asks?.length && asked < 0) { asked = now; lively(); if (!phone?.active) phoneSide?.open("x1"); }
    }
    if ((scene === "story" || scene === "ask") && asked >= 0 && !answered && now - asked >= (more.hold ?? 6000)) { asked = Infinity; press("once"); }
  }
  const hit = (s: Screen, el?: HTMLElement | null) => { const r = el?.getBoundingClientRect(); if (!r?.width) return false; const x = r.x + r.width / 2, y = r.y + r.height / 2; s.inside.press("down", x, y, s.kind === "phone"); back.timeout(() => s.inside.press("up", x, y, s.kind === "phone"), 110); return true; };
  /** 替人按下那张卡上的真按钮；万一卡没露全按不动，直接给答复，剧情不能卡住。 */
  function press(v: Answer) {
    const ask = asking(); if (!ask) return;
    const card = '#ask-track [data-front="true"] ', open = phone && !blackOut;
    if (v !== "always" && open) hit(phone!, phone!.find(card + (v === "once" ? ".ask-allow" : ".ask-deny")));
    else if (mac) { hit(mac, mac.find(`#ask [data-act="${v === "once" ? "yes" : v}"]`)); if (v === "always") later(700, () => { const b = mac!.all("#pop button:not([hidden])"); hit(mac!, b[b.length - 1]); }); }
    later(v === "always" ? 1100 : 420, () => { if (asking()?.id === ask.id) void world.call("answer", { id: ask.id, do: v === "once" ? "yes" : v }); });
  }
  world.onAnswer = (a, ask) => {
    if (ask.talk !== topic()) return false;
    if (scene === "night") {
      if (a.do === "choose" && a.picks?.[0] === ask.options?.[1]?.title) return handOver();
      waits = true; dressed = new WeakMap(); world.morph(dress(nowBook())); return true;
    }
    const v: Answer = a.do === "no" ? "no" : a.do === "always" ? "always" : "once"; if (answered) return false;
    answered = v; after = t(); tap = clock.date(); beats = reel.after(v, tap); i = 0;
    say({ at: v === "no" ? "refused" : "allowed", who: vendor(ask.who) }); run(); return true;
  };
  const handOver = () => { if (late || minute < 10 || minute >= 242) return false; const tapAt = clock.date(), from = reel.nights[last(reel.log, minute * MIN)] ?? reel.night0, list = reel.moved(tapAt), books: Book[] = []; let b = from; for (const [, p] of list) books.push(b = reduce(b, p)); late = { t: minute, tap: tapAt, books, beats: list }; seek(minute + 1.5); return true; };
  world.onMove = talk => talk === "n1" && handOver();
  world.onStop = talk => { if (talk === topic()) stopped = true; world.own.delete(""); };
  world.onSettings = v => { const l = v.lang && v.lang !== look.lang; settings = { ...settings, ...v }; if (v.water && v.water !== "tide") look.water = v.water as Look["water"]; if (v.theme) look.night = v.theme === "dark"; if (l) void api.look({ lang: v.lang }); else { dressed = new WeakMap(); } };

  function seek(m: number) {
    if (scene !== "night" || !reel) return;
    const was = minute; minute = Math.max(0, Math.min(516, m)); if (late && minute < 10) { late = null; }
    if (minute < 10) waits = false;
    clock.set(NIGHT + minute * MIN, 59000); world.slow = ready && !manual; world.morph(dress(night()));
    // 手机上点了熄屏，屏幕黑着，活照做；早上点亮、解锁。来访者自己在手机上点亮了，走到下一段之前都算数
    const dark = minute >= 25 && minute < 512, locked = minute >= 60 && minute < 514, key = `${dark}${locked}`;
    if (key !== lit) { lit = key; screen({ dark, locked }); }
    if (minute > was) for (const [at, e] of TURNS) if (was < at && minute >= at && !(late && at > 25 && at < 510)) say({ at: e, ...(e === "empty" || e === "resumed" || e === "done" ? { who: "codex" } : {}) });
    if (leafing) return; // 手机翻页还排着队，轮到时按那一刻翻
    const next = pageAt(minute), midnight = was >= 60 !== minute >= 60; if (next === leaf && !midnight) return;
    leaf = next; const mine = ++clip; lively();
    if (next === 1 || next === 3) phoneSide?.computer(); else if (next === 4) { if (!phone?.find(LOCK)) phoneSide?.computer(); later(phone?.find(LOCK) ? 0 : 260, () => { if (mine === clip) phone?.find(LOCK)?.click(); }); }
    // 过了零点，手机上写的是哪天几点要重写；往回拖也一样
    else { phoneSide?.open("n1"); if (next === 5) later(500, () => { if (mine === clip) phoneSide?.latest(); }); }
  }
  let leaf = -1, lit = "";

  // ---------- 一帧 ----------
  let raf = 0, prev = 0, ticks = 0;
  const step = (ms: number) => {
    clock.advance(ms); if (ready && !manual) { turnTo(); tidy(); } if (ready) run(); const now = hhmm(); if (now !== bar && phone?.inside) { bar = now; phone.inside.bar(now); }
    if (mini && ++ticks >= 4 && clock.spare) { ticks = 0; mirror(); }
  };
  const loop = (now: number) => { raf = requestAnimationFrame(loop); const dt = Math.min(100, Math.max(0, now - prev)); prev = now; step(dt); };
  const go = () => { if (raf || !on || dead || manual || !ready) return; for (const s of screens()) s.inside?.hold(false); prev = performance.now(); raf = requestAnimationFrame(loop); };
  const halt = () => { cancelAnimationFrame(raf); raf = 0; for (const s of screens()) s.inside?.hold(true); };
  // 逐帧走时每一步都得真画出来：漏一帧，字的图层会留在另一个时刻的位置上，差半个像素
  const breath = () => manual ? new Promise<void>(f => { requestAnimationFrame(() => requestAnimationFrame(() => f())); }) : new Promise<void>(f => { const id = requestAnimationFrame(() => { clearRealTimeout(slow); f(); }), slow = realTimeout(() => { cancelAnimationFrame(id); f(); }, 60); });
  const realTimeout = window.setTimeout.bind(window), clearRealTimeout = window.clearTimeout.bind(window);

  // 黑屏、指针的淡入淡出画在 iframe 外面，也得一起拨
  const outer = new Map<Animation, number>(), grip = () => { for (const s of screens()) { s.inside?.step(); wind(s.box.getAnimations({ subtree: true }), outer, clock.now); } };
  const settle = async () => { await clock.settle(); for (const s of screens()) await s.frame.contentDocument?.fonts.ready; grip(); };
  const boot = async () => {
    const tape = tapes[look.lang](); clock.set(STORY);
    const opened = tape.then(v => { reels[look.lang] = reel = new Reel(v); world.tape = v; suit(); world.lang = look.lang; world.book = { app: { ...reel.base.app, settings }, threads: reel.base.threads }; disk.files = v.files; tray.reset(look.lang, STORY, TRAY[look.lang]); session(); farReset(); });
    await opened; if (dead) return;
    if (at.mac) mac = new Screen(at.mac, "mac", base, word("群游在 Mac 上，真实界面，演示数据", "Shoal on a Mac. Real interface, demo data"), 5, { ...shared, mac: m => { macSide = m; } }); if (more.size?.mac) mac?.resize(more.size.mac.w, more.size.mac.h);
    if (at.phone) phone = new Screen(at.phone, "phone", base, word("群游在手机上，真实界面，演示数据", "Shoal on a phone. Real interface, demo data"), 7, { ...shared, far: undefined, port: phonePort, surface: el => { nest = el; }, phone: p => { phoneSide = p; } }); if (more.size?.phone) phone?.resize(more.size.phone.w, more.size.phone.h);
    for (const s of [mac, phone]) if (s) s.onPress = () => { clip++; if (s === mac) touched = true; };
    // 起来的过程里也要有人推着表走，界面自己的计时才会跑；先不画，不然鱼游了几下全看机器快慢
    let up = 0; const all = [mac, phone].filter((s): s is Screen => !!s); for (const s of all) void s.up.then(() => { s.inside.freeze(); up++; });
    while (up < all.length && !dead) { clock.advance(16, false); await breath(); }
    // 两屏先后起来，头几次取数可能还在路上。逐帧走时等到都闲下来再对表，不然取数落在对表前还是后，每遍不同
    if (manual) for (let k = 0; k < 40 && !dead; k++) { clock.advance(16, false); await settle(); await breath(); }
    // 后面几章要用的几扇窗口趁页面还是静图时先备好，滚到了只管亮出来，不在滚动里现开。放在对表之前：备它们要走一秒表，放在后面，水和鱼就比静图晚一秒，换上去会跳
    if (!manual && mac) { openMini(); openOther(); openPane(); if (other) other.lane.rest = want !== "other"; if (mini) mini.lane.rest = want !== "control"; await Promise.race([Promise.all([mini, other, pane].map(s => s?.up)), new Promise<void>(f => { const go = (n: number) => { clock.advance(16, false); void breath().then(() => n ? go(n - 1) : f()); }; go(60); })]); if (dead) return; }
    if (dead) return; clock.align(60000); ticks = 0;
    enter(want); for (let k = 0; k < WARM && !dead; k++) { step(100); for (const s of screens()) s.inside?.step(); if (k === 3) await Promise.all(all.map(s => s.frame.contentDocument!.fonts.ready)); await breath(); if (manual) await settle(); }
    began = clock.now - opens(scene); if (scene === "night") seek(wantMinute); else clock.set(STORY + opens(scene));
    ready = true; if (!manual) { /* 四格一轮：Mac、空、手机里的画面、手机。每秒约 15 次，和真软件闲着时一样 */ if (mac) mac.calm = mac.lane.every = phone ? 4 : 2; if (phone) { phone.calm = phone.lane.every = mac ? 4 : 1; phone.lane.phase = 1; } for (const s of screens()) s.inside?.free(); if (on) go(); else halt(); }
  };
  const WARM = 14; let want: Scene = "story", wantMinute = 0;

  const SPOTS: Record<Spot, { mac?: string; phone?: string }> = {
    composer: { mac: "#dock", phone: "#chat .compose" }, send: { mac: "#send", phone: "#chat .compose button:last-of-type" }, jobs: { mac: "#talk .team|#crew", phone: "#chat .jobs" },
    card: { mac: "#ask", phone: '#ask-track [data-front="true"]' }, reply: { mac: "#talk .say", phone: "#chat .answer" }, pointer: {}, link: { mac: '#pair [data-connect="add"]|#fold-cx-add' }, dim: { phone: DIM },
  };
  let owed: Partial<Look> | undefined;
  const booted = boot();
  const api: Live & { hand: Hand } = {
    ready: booted,
    go(s) { if (want !== s) since = performance.now(); want = s; if (ready && (manual || s === scene || !on)) swap(); },
    seek(m) { wantMinute = m; if (!ready || scene !== want) return; if (manual || !on) seek(m); else dial = true; },
    answer(v) { if (!ready) return; if (scene !== want) swap(); if (scene === "other") return pairUp(); if (scene === "app") return screen({ locked: v !== "once" }); if (scene !== "night" && !answered) press(v); },
    move(on) { if (scene !== "night" || !ready) return; if (on) handOver(); else if (late) { late = null; const m = minute; seek(m); } },
    pause() { if (!on) return; on = false; if (ready) halt(); },
    resume() { if (on) return; on = true; if (owed) { const v = owed; owed = undefined; api.look(v); } go(); },
    drift(v) { if (!manual) for (const s of screens()) s.lane.drag = v && !s.active ? 3 : 1; },
    look(v) {
      // 停着的时候换水色，谁也看不见，等回来再换
      if (!on && ready && !manual) { owed = { ...owed, ...v }; return; }
      const lang = v.lang ?? look.lang, turned = lang !== look.lang; Object.assign(look, v); if (!reel) return;
      const apply = () => {
        reel = reels[look.lang]!; suit(); world.lang = look.lang; world.tape = reel.tape; disk.files = reel.tape.files; tray.reset(look.lang, STORY, TRAY[look.lang]);
        // 两种语言的逐字推送条数不同，换录像要按已播时间找位置。
        const next = answered ? reel.after(answered, tap) : reel.pre;
        if (turned && i) i = i === beats.length ? next.length : last(next, beats[i - 1]![0]) + 1;
        beats = next;
        if (late) { const l = late; late = null; const list = reel.moved(l.tap), books: Book[] = []; let b = reel.nights[last(reel.log, l.t * MIN)] ?? reel.night0; for (const [, p] of list) books.push(b = reduce(b, p)); late = { ...l, beats: list, books }; }
        if (turned && !phone?.active) phoneSide?.relang(topic());
        world.morph(dress(nowBook())); for (const m of [macSide, miniSide, otherSide]) m?.night(look.night); for (const p of [phoneSide, paneSide]) p?.look({ lang: look.lang, night: look.night }); panePort?.change(); otherSink?.(JSON.stringify({ t: "hello", state: quiet() })); farNews(); shot = undefined; port?.change(); void frame();
        Object.assign(shared.first, look);
      };
      if (reels[lang]) return apply();
      if (!turned) return;
      void tapes[lang]().then(x => { reels[lang] ??= new Reel(x); if (!dead && look.lang === lang) apply(); }, () => {});
    },
    spot(name, where = "mac") {
      const s = where === "phone" ? phone : mac; if (!s || !ready) return null;
      if (name === "pointer") { const b = s.at.getBoundingClientRect(); return scene === "control" && where === "mac" ? new DOMRect(b.x + pointer.x * b.width, b.y + pointer.y * b.height, 1, 1) : null; }
      // 几个地方从前往后找，头一个看得见的算
      for (const q of SPOTS[name][where]?.split("|") ?? []) { const l = s.all(q), r = s.rect(l[l.length - 1]); if (r) return r; } return null;
    },
    on: () => () => {},
    dispose() { dead = true; window.removeEventListener("scroll", rolling); on = false; cancelAnimationFrame(raf); raf = 0; void desk?.close(); void paneDesk?.close(); world.ears.clear(); world.sinks.clear(); for (const s of [pane, mini, other, phone, mac]) s?.end(); mac = phone = mini = other = pane = undefined; },
    hand: { step(ms) { step(ms); grip(); }, settle, now: t },
  };
  return api;
}
