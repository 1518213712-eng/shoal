// 屏里放真软件。这个文件只有薄薄一层：接口，和把 live/live.js 拉进来。拉不到就留着静图，事件照时间发，外面的鱼不停。
// 接口两边都照着写，要改先改 site/设计.md。
import type { Hue } from "../../../shared/waters";

/** 两块屏一起换场。story 按时间自己走，night 由滚动拖着走，手机那六件和 other 自己演一遍，nod 停着等人点。app：Mac 锁着，answer("once") 解开，answer("no") 再锁上。 */
export type Scene = "story" | "night" | "talk" | "ask" | "control" | "power" | "transfer" | "copy" | "app" | "other" | "nod";
export type Answer = "once" | "always" | "no";
export type Spot = "composer" | "send" | "jobs" | "card" | "reply" | "pointer" | "link" | "dim";

export interface LiveEvent {
  at:
    | "typing" | "sent" | "split" | "out" | "ask" | "allowed" | "refused" | "back" | "end"
    | "empty" | "dimmed" | "resumed" | "done" | "reminded" | "opened"
    | "pointer" | "coded" | "linked";
  /** 哪一家，键和 vendors.ts 一致 */
  who?: string;
  /** pointer 用，0 到 1，在那台 Mac 屏幕上的位置 */
  x?: number;
  y?: number;
}

export interface Look { lang: "zh" | "en"; water: Hue; night: boolean }

export interface Live {
  /** 两块屏都画出第一帧。之前页面上是同一时刻的静图 */
  ready: Promise<void>;
  /** 换场；再叫同一场等于从头来 */
  go(scene: Scene): void;
  /** 只在 night 有用：从 23:00 起过了几分钟，0 到 516。往回拖也对 */
  seek(minute: number): void;
  /** 替屏里那张卡点一下，给键盘和读屏用 */
  answer(v: Answer): void;
  /** 只在 night 有用：不等了，改派给 Claude；false 是还是等它回来 */
  move(on: boolean): void;
  /** 离开视口就停，停了一帧都不画 */
  pause(): void;
  resume(): void;
  /** 屏正在页面上移动：里头少画几次，把力气让给移动。停稳了再说 false。 */
  drift(on: boolean): void;
  look(v: Partial<Look>): void;
  /** 屏里那样东西现在在页面上的哪儿，鱼照着它进出；不在画面里就是 null */
  spot(name: Spot, on?: "mac" | "phone"): DOMRect | null;
  on(f: (e: LiveEvent) => void): () => void;
  dispose(): void;
  /** 逐帧导出和检查用：自己定每一帧隔多久。只有 manual 时才有。 */
  hand?: { step(ms: number): void; now(): number; /** 走完一步、拍之前各等一次：起窗、解图都落定，新起头的动画也收住 */ settle?(): Promise<void> };
}

const NIGHT: Array<[number, LiveEvent["at"]]> = [[10, "empty"], [25, "dimmed"], [240, "resumed"], [281, "done"], [510, "reminded"], [514, "opened"]];

/** 拉不到真软件时：只按时间报事件。 */
function shell(at: Places, say: (e: LiveEvent) => void): Live {
  let scene: Scene = "story", clock = 0, last = 0, raf = 0, on = true, asked = 0, answered: Answer | null = null, step = 0, minute = -1;
  type Beat = [number, LiveEvent];
  const before: Beat[] = [[0.6, { at: "typing" }], [3.2, { at: "sent" }], [5, { at: "split" }], [6.2, { at: "out", who: "codex" }], [6.6, { at: "out", who: "claude" }], [7, { at: "out", who: "antigravity" }], [10, { at: "ask", who: "codex" }]];
  const after = (): Beat[] => answered === "no"
    ? [[0, { at: "refused", who: "codex" }], [3, { at: "back", who: "claude" }], [4, { at: "back", who: "antigravity" }], [7, { at: "end" }]]
    : [[0, { at: "allowed", who: "codex" }], [3, { at: "back", who: "claude" }], [4, { at: "back", who: "antigravity" }], [5.5, { at: "back", who: "codex" }], [7, { at: "end" }]];
  const tick = (now: number) => {
    raf = requestAnimationFrame(tick);
    const dt = Math.min(0.1, (now - last) / 1000); last = now;
    if (scene !== "story") return;
    clock += dt;
    if (!asked) { while (step < before.length && clock >= before[step]![0]) { const b = before[step++]!; say(b[1]); if (b[1].at === "ask") asked = clock; } return; }
    if (!answered) { if (clock - asked < 6) return; answered = "once"; }
    if (step < 100) { step = 100; clock = asked = 1e3; }
    const beats = after(); while (step - 100 < beats.length && clock - 1e3 >= beats[step - 100]![0]) say(beats[step++ - 100]![1]);
  };
  const run = () => { if (raf || !on) return; last = performance.now(); raf = requestAnimationFrame(tick); };
  const box = (el?: HTMLElement) => el?.getBoundingClientRect() ?? null;
  return {
    ready: new Promise(() => {}),
    go(s) { scene = s; clock = asked = step = 0; answered = null; minute = -1; run(); },
    seek(m) { if (scene !== "night") return; for (const [t, e] of NIGHT) if (minute < t && m >= t) say({ at: e }); minute = m; },
    answer(v) { if (scene === "story" ? asked && !answered : true) { answered = v; if (scene !== "story") say({ at: v === "no" ? "refused" : "allowed", who: "codex" }); } },
    move() { /* 空壳没有画面可换 */ },
    pause() { on = false; cancelAnimationFrame(raf); raf = 0; },
    resume() { on = true; run(); },
    drift() { /* 空壳不画 */ },
    look() { /* 空壳没有画面可换 */ },
    spot(name, where = "mac") {
      const r = box(where === "phone" ? at.phone : at.mac); if (!r) return null;
      const [x, y, w, h] = { composer: [0.28, 0.86, 0.6, 0.08], send: [0.85, 0.88, 0.03, 0.05], jobs: [0.3, 0.42, 0.55, 0.2], card: [0.3, 0.55, 0.5, 0.25], reply: [0.3, 0.2, 0.55, 0.5], pointer: [0.5, 0.5, 0.01, 0.02], link: [0.7, 0.3, 0.1, 0.05], dim: [0.55, 0.36, 0.38, 0.06] }[name] as [number, number, number, number];
      return new DOMRect(r.x + r.width * x, r.y + r.height * y, r.width * w, r.height * h);
    },
    on: () => () => {},
    dispose() { on = false; cancelAnimationFrame(raf); raf = 0; }
  };
}

/** 逐帧导出和检查用的，页面不用管。hold：卡片弹出后等几毫秒自己过；size：两块屏按多大排版。 */
export interface More { manual?: boolean; base?: string; fail?: (e: unknown) => void; hold?: number; size?: { mac?: { w: number; h: number }; phone?: { w: number; h: number } } }
type Places = { mac?: HTMLElement; phone?: HTMLElement; other?: HTMLElement };
type Play = typeof import("./brain").play;
/** 官网挂在子路径下，英文页又在 en/ 里：跟着这段脚本自己的地址找。 */
const HOME = new URL("live/", (typeof document !== "undefined" && (document.currentScript as HTMLScriptElement | null)?.src) || (typeof document !== "undefined" ? document.baseURI : "http://localhost/")).href;

export function live(at: Places, look: Look, more: More = {}): Live {
  const ears = new Set<(e: LiveEvent) => void>(), say = (e: LiveEvent) => { for (const f of [...ears]) f(e); }, base = more.base ?? HOME, now: Look = { ...look };
  let real: Live | undefined, scene: Scene | undefined, minute = -1, on = true, gone = false, open = () => {};
  const ready = new Promise<void>(f => { open = f; });
  const take = (l: Live) => { real = l; if (scene) l.go(scene); if (minute >= 0) l.seek(minute); if (!on) l.pause(); };
  const tape = (lang: string) => fetch(new URL(`${lang}.json`, base)).then(r => { if (!r.ok) throw Error(String(r.status)); return r.json(); });
  // 录像和脚本一起拉，不排队
  const first = tape(look.lang); first.catch(() => {});
  void (import(new URL("live.js", base).href) as Promise<{ play: Play }>).then(async ({ play }) => {
    await first; if (gone) return;
    const l = play(at, now, { zh: () => look.lang === "zh" ? first : tape("zh"), en: () => look.lang === "en" ? first : tape("en") }, base, say, more);
    take(l); await l.ready; if (!gone) open();
  }).catch(e => { more.fail?.(e); if (gone) return; real?.dispose(); for (const el of Object.values(at)) el?.replaceChildren(); take(shell(at, say)); });
  return {
    ready,
    go(s) { scene = s; minute = -1; real?.go(s); },
    seek(m) { minute = m; real?.seek(m); },
    answer(v) { real?.answer(v); },
    move(v) { real?.move(v); },
    pause() { on = false; real?.pause(); },
    resume() { on = true; real?.resume(); },
    drift(v) { real?.drift(v); },
    look(v) { Object.assign(now, v); real?.look(v); },
    spot: (name, where) => real?.spot(name, where) ?? null,
    on(f) { ears.add(f); return () => { ears.delete(f); }; },
    dispose() { gone = true; real?.dispose(); ears.clear(); },
    ...(more.manual ? { hand: { step: (ms: number) => real?.hand?.step(ms), now: () => real?.hand?.now() ?? 0, settle: async () => { await real?.hand?.settle?.(); } } } : {}),
  };
}
