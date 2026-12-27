// 派活卡片里每行底下的那道航迹：全组共用一条时间轴，格子亮着是那一段有动静，暗着是没有。
// 谁卡住了，它那道的尾巴就是暗的。老记录里没有动静数据，只画一道匀的，不编。
import { busiest, mark } from "../../product/trail";
import { t } from "../../product/i18n";
import { endOf, lane, reach, squeeze, stack } from "./course";
import { tick, type Sub, type Talk } from "./data";
import { latest } from "./live";
import { runs, S, talk } from "./state";
import { amber, colorOf } from "./water";

const PITCH = 5, CELL = 3, TALL = 4, CAP = 6, H = 8, MIN = 60000, RIPPLE = 520;

/** 在做的那行下面的小字：这会儿在干什么；一分钟以上没有新动静就说出来。跑着命令的时候安静是正常的，不标黄。 */
function doing(u: Sub, now: number): { text: string; warn: boolean } {
  const r = runs().find((x) => x.sub === u.id), what = r?.called ? t("任务派发中") : r?.now || t("思考中"), tr = u.job.trail;
  if (r?.status === "wait") return { text: what, warn: true };
  const quiet = tr ? now - u.job.from - tr.at * 1000 : 0; if (quiet < MIN) return { text: what, warn: false };
  const s = latest.get(u.sid)?.step;
  return { text: `${what} · ${t("{n} 分钟没有新动静", { n: Math.floor(quiet / MIN) })}`, warn: quiet >= 3 * MIN && !(s && s.ok === undefined && s.verb === "run") };
}

interface Row { c: HTMLCanvasElement; u: Sub; w: number; since: HTMLElement | null; now: HTMLElement | null }
interface Card { id: string; t0: number; live: boolean; rows: Row[]; tail: HTMLElement | null }
const known = new WeakMap<HTMLElement, Card>(), shown = new Map<string, number>(), hits = new Map<string, number>();
let cards: Card[] = [], stale = true, wide = 0, night = false, half = 0, watch: ResizeObserver | undefined;

/** 收到一次动静：接着后台记的往后补，卡片上那格马上亮。hard 是做了一步，从头上荡开一道。 */
export function felt(sid: string, hard = false) {
  const j = talk()?.raw.jobs.findLast((x) => x.ses === sid && x.state !== "done"); if (!j) return;
  j.trail = mark(j.trail, Date.now() - j.from);
  if (hard && performance.now() - (hits.get(j.id) ?? -1e9) > 900) hits.set(j.id, performance.now());
}

/** 对话重画以后认一遍卡片。没换过的节点接着用，只把活的最新样子换上。 */
export function seeTracks(k?: Talk) {
  if (!k) { cards = []; stale = true; shown.clear(); hits.clear(); return; }
  const box = document.querySelector<HTMLElement>("#talk")!;
  if (!watch) (watch = new ResizeObserver(([e]) => { const w = Math.round(e!.contentRect.width); if (w !== wide) { wide = w; stale = true; } })).observe(box);
  const subs = new Map(k.subs.map((u) => [u.id, u]));
  cards = [...box.querySelectorAll<HTMLElement>(":scope > .team")].flatMap((el) => {
    const was = known.get(el);
    if (was) {
      for (const r of was.rows) r.u = subs.get(r.u.id) ?? r.u;
      const live = was.rows.some(r => r.u.state !== "done");
      if (live !== was.live) { was.live = live; stale = true; }
      return [was];
    }
    const rows = [...el.querySelectorAll<HTMLCanvasElement>(".trk")].flatMap((c): Row[] => { const u = subs.get(c.dataset.job!), row = c.parentElement!; return u ? [{ c, u, w: 0, since: row.querySelector("[data-since]"), now: row.querySelector(".jm-now") }] : []; });
    if (!rows.length) return [];
    const card: Card = { id: el.dataset.k!, t0: Math.min(...rows.map((r) => r.u.job.from)), live: rows.some((r) => r.u.state !== "done"), rows, tail: el.querySelector(".tk-end") };
    // 节点换新的时候，呼吸接着原来的相位走
    el.style.setProperty("--beat", `-${Math.floor(performance.now() % 1600)}ms`);
    known.set(el, card); stale = true;
    return [card];
  });
  const visible = new Set(cards.map(card => card.id));
  for (const id of shown.keys()) if (!visible.has(id)) shown.delete(id);
  for (const id of hits.keys()) if (!subs.has(id)) hits.delete(id);
}

const put = (el: HTMLElement | null, s: string) => { if (el && el.textContent !== s) el.textContent = s; };
export function stepTracks(dt: number, calm: boolean) {
  if (!cards.length) return;
  if (night !== S.night) { night = S.night; stale = true; }
  const now = Date.now(), beat = Math.floor(now / 500), turn = beat !== half; half = beat;
  // 先量所有行，再写时间和画布尺寸。
  for (const c of cards) for (const r of c.rows) if (stale || !r.w) r.w = r.c.clientWidth;
  for (const c of cards) {
    const target = c.live ? reach(now - c.t0) : Math.max(1000, ...c.rows.map((r) => endOf(r.u.job, now) - c.t0)), was = shown.get(c.id) ?? target;
    const span = calm || Math.abs(target - was) < target * 0.004 ? target : was + (target - was) * (1 - Math.exp(-dt * 9)), all = stale || span !== was;
    if (!c.live && !all) continue;
    shown.set(c.id, span);
    if (turn || all) put(c.tail, `+${tick(target)}`);
    for (const r of c.rows) {
      const on = r.u.state !== "done";
      if (on && (turn || all)) {
        put(r.since, tick(now - r.u.job.from));
        if (r.now) { const d = doing(r.u, now); put(r.now, d.text); r.now.classList.toggle("warn", d.warn); }
      }
      if (on || all || turn) paint(r, c, span, now, calm);
    }
  }
  stale = false;
}

function paint(r: Row, c: Card, span: number, now: number, calm: boolean) {
  const el = r.c, d = Math.min(3, devicePixelRatio || 1), wd = Math.round(r.w * d), hd = Math.round(H * d); if (!wd) return;
  if (el.width !== wd || el.height !== hd) { el.width = wd; el.height = hd; }
  // 都落在整像素上，格子才一样宽、一样清楚
  const g = el.getContext("2d")!, step = Math.max(2, Math.round(PITCH * d)), cell = Math.max(1, Math.round(CELL * d)), cols = Math.max(1, Math.floor((wd + step - cell) / step));
  const j = r.u.job, on = r.u.state !== "done", cells = lane(j, c.t0, span, cols, now), end = cells.findLastIndex((v) => v !== -1), at = c.live ? Math.min(cols - 1, Math.floor((now - c.t0) / (span / cols))) : -1;
  const ink = S.night ? "#f3f5f8" : "#0d1014", color = colorOf(r.u.who), wait = r.u.state === "wait";
  const age = calm ? Infinity : performance.now() - (hits.get(j.id) ?? -1e9), front = end - (age / 1000) * 96;
  const bar = (i: number, tall: number) => { const h = Math.round(tall * d); g.fillRect(i * step, Math.round((hd - h) / 2), cell, h); };
  g.clearRect(0, 0, wd, hd);
  for (let i = 0; i < cols; i++) {
    const v = cells[i]!;
    if (v === -1) { g.fillStyle = ink; g.globalAlpha = i === at ? 0.3 : S.night ? 0.085 : 0.11; bar(i, TALL); continue; }
    const wave = on && age < RIPPLE ? Math.exp(-(((i - front) / 3.2) ** 2)) * (1 - age / RIPPLE) : 0;
    g.fillStyle = color; g.globalAlpha = Math.min(1, (Number.isNaN(v) ? 0.42 : v ? 0.52 + 0.048 * v : 0.24) + wave * 0.6); bar(i, TALL + wave * 2);
  }
  // 头：在做的一明一暗，做完的立一根，没做完的和等你点头的换成琥珀色
  g.fillStyle = r.u.cut || wait ? amber() : on ? ink : color;
  g.globalAlpha = on && !calm ? 0.62 + 0.38 * Math.cos((now % 1200) / 1200 * Math.PI * 2) : 1;
  bar(end, on ? H : CAP); g.globalAlpha = 1;
}

// ---------- 一段对话缩成一张小图（⌘K 的预览、总览的对话脉络里用） ----------

const ROW = 7, MOST = 18;
/** on 是正说着的那一件，别的压暗。tight：同时在做的多了就把行距收紧，不占太高。 */
export function drawMap(c: HTMLCanvasElement, subs: Sub[], on = "", tight = false) {
  const now = Date.now(), jobs = [...subs].sort((a, b) => a.job.from - b.job.from), spans = jobs.map((u): [number, number] => [u.job.from, Math.max(u.job.from + 1000, endOf(u.job, now))]);
  const row = stack(spans), rows = Math.min(MOST, Math.max(...row) + 1), at = squeeze(spans), d = Math.min(3, devicePixelRatio || 1), high = tight && rows > 8 ? 5 : ROW;
  c.style.height = `${rows * high}px`;
  const wd = Math.round(c.clientWidth * d), step = Math.max(2, Math.round(PITCH * d)), cell = Math.max(1, Math.round(CELL * d)), tall = Math.round(TALL * d), cols = Math.max(1, Math.floor((wd + step - cell) / step)); if (!wd) return;
  c.width = wd; c.height = Math.round(rows * high * d);
  const g = c.getContext("2d")!, bar = (i: number, y: number) => g.fillRect(i * step, Math.round(y * high * d), cell, tall), ink = S.night ? "#f3f5f8" : "#0d1014";
  g.fillStyle = ink; g.globalAlpha = S.night ? 0.085 : 0.11;
  for (let y = 0; y < rows; y++) for (let i = 0; i < cols; i++) bar(i, y);
  jobs.forEach((u, n) => {
    if (row[n]! >= rows) return;
    const [a, b] = spans[n]!, f0 = at(a), f1 = Math.max(f0 + 1e-6, at(b)), first = Math.min(cols - 1, Math.floor(f0 * cols)), last = Math.max(first, Math.min(cols, Math.ceil(f1 * cols)) - 1), when = (i: number) => ((i / cols - f0) / (f1 - f0)) * (b - a);
    const live = u.state !== "done", dim = on && on !== u.id ? 0.4 : 1;
    g.fillStyle = colorOf(u.who);
    for (let i = first; i <= last; i++) {
      const v = u.job.trail ? busiest(u.job.trail, when(i), when(i + 1)) : NaN;
      // 末尾那一格：还在做的亮着，断了的和等你点头的是琥珀色
      const tip = i === last && (live || !!u.cut); if (tip) g.fillStyle = u.cut || u.state === "wait" ? amber() : ink;
      g.clearRect(i * step, Math.round(row[n]! * high * d), cell, tall);
      g.globalAlpha = (tip ? 1 : Number.isNaN(v) ? 0.6 : v ? 0.52 + 0.048 * v : 0.24) * dim; bar(i, row[n]!);
    }
  });
  g.globalAlpha = 1;
}
