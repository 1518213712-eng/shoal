import { returned } from "./flow/metrics";
// 一个项目一个池子。水面 = 等你拿主意；中间一家一块，块里一行是它用过的一种模型和推理强度（在做的在自己那行游，做完了停在右岸）；池底 = 这回没参与。
import { AsciiRenderer, type SharkLook } from "./ascii-sharks/renderer";
import { hash3 } from "./ascii-sharks/math";
import { SHARK_NODES, type World } from "./ascii-sharks/world";
import * as scroll from "./water-scroll";
import { Deep, type Light } from "./deep";
import { Pool, enterLane, type Rect, type Swimmer } from "./pool";
import { CODEX_EFFORTS as EFFORTS } from "../../product/contract";
import { t } from "../../product/i18n";
import { ai, baseOf, here, left, member, members, trayMembers, modelsOf, MOST, poolOf, provOf, saveLanes, slot, TABLE, useKey, uses, type Lane, type Use } from "./data";
import { board, liveHere, project, runs, S, sub, talk, type Run } from "./state";
import { clear, mix, paintWater, peekWater, seen, tint, turn } from "./tint";
import { A, call, latest, rev } from "./live";
import { say } from "./data";
import type { Water } from "../../shared/waters";

const $ = <T extends HTMLElement>(q: string) => document.querySelector<T>(q)!;
export const pool = new Pool();

const canvas = $<HTMLCanvasElement>("#sea");
const box = $("#water");
export const paint = new AsciiRenderer(canvas);
paint.setFontFamily('"SF Mono", ui-monospace, Menlo, monospace');
/** 额度、新手引导、动作说明里的那缸水：和池子同一种颜色，水色变了跟着变。 */
export function soak(p: AsciiRenderer) {
  let at = -1; const draw = p.render.bind(p);
  p["paintBackground"] = () => { at = -1; };
  p.render = (world, dt) => { if (at !== turn) { at = turn; wash(p, -1); } draw(world, dt); };
}
// 渲染器换大小、换深浅时会自己重画底图，让它画我们这一张
let washed = "";
paint["paintBackground"] = () => { washed = ""; };
export const pulses = new Map<string, number>();
paint.deep = true;
/** X0 是侧栏右边，PL 是池子（此刻）左边；水本身铺满整个窗口。 */
export const geo = { W: 0, H: 0, X0: 0, PL: 0, LEFT: 0, TOP: 0, SKY: 64, finX: [] as number[], /** 问你的那条停在哪儿：输入框上沿、问题的右边。没在问就是空的。 */ ask: null as { who: string; x: number; y: number; L: number } | null };

const rgb = (hex: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
/** 白底上太淡的两家换一个深一点的同色。 */
const DAY: Record<string, string> = { grok: "#4c505c", opencode: "#857a63", workbuddy: "#1aa67a", codex: "#0f8f70", kimi: "#128fd6" };
export const colorOf = (id: string, night = S.night) => (night ? ai(id).color : DAY[baseOf(id)] ?? ai(id).color);
const ink = () => (S.night ? "#f0f3f6" : "#0d1014");
const bg = () => tint.bg;
/** 「墨」照原来的黑白画，不套水色那一套。 */
const plain = () => tint.hue === "ink";
const rope = () => (S.night ? "240,243,246" : "13,16,20");
const AMBER = () => (S.night ? "#ffd23f" : "#8a5200");

/**
 * 水体：渲染器底下那张不动的图。水面最浓，往下沉到 deep；字从水面往下十几像素才开始，所以 mid 只留在那一条里。
 * 换水色、换窗口大小时才画一次，每帧只是贴上去，不多花。sky 是水面的高度，0 就是没有水面（分工表），-1 是别的页里的一小缸水。
 */
export function wash(p: AsciiRenderer, sky: number) {
  const c = p["bg"], g = c.getContext("2d"), H = p["height"]; if (!g || !H) return;
  g.setTransform(1, 0, 0, 1, 0, 0);
  const w = g.createLinearGradient(0, 0, 0, c.height), at = (y: number, color: string) => w.addColorStop(Math.max(0, Math.min(1, y / H)), color);
  if (plain() && sky < 0) { at(0, tint.bg); at(H, tint.bg); }
  else if (plain()) { at(0, S.night ? "#12161b" : "#ffffff"); at(H, S.night ? "#050607" : "#e9eef3"); }
  else {
    const { top, deep, mid, lit } = tint;
    if (sky > 0) { at(0, mid); at(sky - 6, mix(mid, lit, S.night ? 0.3 : 0.2)); at(sky + 3, mid); at(sky + 24, mix(mid, top, 0.72)); at(sky + 46, top); } else at(0, top);
    at(Math.max(sky > 0 ? sky + 60 : 0, H * 0.34), mix(top, deep, 0.2)); at(H * 0.76, deep); at(H, S.night ? mix(deep, tint.bg, 0.45) : mix(deep, tint.mid, 0.1));
  }
  g.fillStyle = w; g.fillRect(0, 0, c.width, c.height);
}

/** 池子上的一行字。宽屏上一行是一种配置（哪个模型、推理强度几档），run 是这会儿正用着它的那一条；窄屏上一行就是一条鲨鱼。 */
export let rows: { reserve?: number; more?: number; id: string; rect: Rect; slim?: boolean; use?: Use; run?: Run; many?: boolean }[] = [];
/** 池子里分的几块水域：水面是等你的，往下一家一块（who 是哪一家，lead 是总控在的那一块），池底是没参与的。 */
export let zones: { key: string; name: string; n: number; rect: Rect; who?: string; lead?: boolean; /** 总控是这一家的。 */ boss?: boolean }[] = [];
/** 这回参与了的：没活的时候也不压暗。 */
let joined = new Set<string>();
/** 还在做的（没交回、没断）。 */
export const hot = (r?: Run) => !!r && r.status !== "done" && r.status !== "missing" && r.status !== "fail";
export interface Spot { key: string; lane: string; zone: "team" | "spare" | "tray"; i: number; id: string; model: string; x: number; y: number; L: number }
export let slots: Spot[] = [];
/** 每格的模型名不被截的最小窗口宽（英文在 1240 以下就开始截）。再窄就不画鲨鱼，一人一行，见 table.ts。 */
export const narrow = (W = geo.W) => W < 1280;
export const grid = { h: 100, left: 0, team: 0, spare: 0, col: 0, tray: 0, cell: 0, rows: 1, trayX: 0, trayW: 0 };
let drag: { key: string; id: string; model: string; lane: string; zone: Spot["zone"]; x: number; y: number; moved: boolean; px: number; py: number } | null = null;
const groups: scroll.Group[] = [];
const moving = new Set<string>(), hidden = new Set<string>();
let tucked = false;
/** 分工表里每条鲨鱼自己的那一格：只在里面游，不碰名字、开关和旁边那一格。 */
let cells: NonNullable<typeof paint.area> = [];
/** 对话里字、计时和按钮所在的位置（池子坐标）。鲨鱼从下面游过时按它压淡，见 paint.veil。 */
let veil: NonNullable<typeof paint.veil> = [];
let veilAt = 0;

scroll.listenScroll(box, () => geo.PL, layout);

let onRows = () => {};
let onPick = (_id: string) => {};
export const listen = (r: () => void, p: (id: string) => void) => { onRows = r; onPick = p; };

/** 池子里谁在管：正在跑的那段是谁的就是谁，没在跑就是这个项目的总控。 */
export const driver = () => runs().find((r) => !r.by)?.id ?? project().boss;
/** 不在九家里的（API、自建 agent、总控派出去的小模型）用到了才放进池子。 */
export function ensure(id: string) {
  if (pool.get(id)) return;
  const from = pool.get(poolOf(id));
  // 一起进来的别叠在一处：按名字散开，各在各的位置下水
  const at = [...id].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 997, 7) / 997;
  const f = pool.add(id, ai(id).kind, 60, from?.nodes[0] ?? geo.W * (0.1 + 0.8 * at), from?.nodes[1] ?? geo.H - 60);
  if (from) f.nodes.set(from.nodes);
}
const idOf = (key: string) => key.split(/[|#]/)[0];

const expanded = new Set<string>();
export const idleIds: string[] = [];
let expandedView = "", linkedJob = "", lastPaint = "", dirty = true, skip = false;
let lastPointer = -Infinity, lastDraw = -Infinity, waitFlash = -Infinity;
let activeRows = 0;
addEventListener("focus", () => { dirty = true; });
function hoverKey() {
  return (!S.table && linkedJob && rows.find(r => r.run?.sub === linkedJob)?.id) || S.hover;
}
export function linkJob(job: string) {
  linkedJob = job;
  invalidateScene();
}
export function fishRect(key: string) {
  const f = pool.get(key);
  if (!f || !f.length || !visible(f) || tucked) return;
  const height = Math.round(f.length * .48);
  return { x: Math.round(Math.min(f.nodes[0], f.nodes[f.nodes.length-2])), y: Math.round(f.nodes[1] - height / 2), width: f.length, height };
}
export const moreOpen = (provider: string) => expanded.has(provider);
export function toggleMore(provider: string) {
  if (!expanded.delete(provider)) expanded.add(provider);
  layout();
}

// length 是从鼻尖到尾尖。停下时连相位也固定，避免静止鱼在滚动时变形。
function moor(f: Swimmer, x: number, y: number, length: number, travel = 0, still = true, returning = false) {
  f.want = length;
  f.duty = { do: "hold", x: Math.round(x), y: Math.round(y), travel, still, face: returning ? Math.PI : 0 };
  enterLane(f, true);
  if (still) f.phase = 0;
}

/** 池子这会儿多宽、要变到多宽。没活在跑时收窄，把地方让给对话；有活了再撑开。变的时候滑过去，不跳。 */
let widthFrom = 0, widthAt = 0, poolNow = -1, poolWant = 0, poolKey = "";
import { calm as calmly, invalidateScene } from "./pace";
export { calmly };
export function layout(hard = false) {
  const W = (geo.W = box.clientWidth), H = (geo.H = box.clientHeight);
  const wide = W > 800, home = !S.talk, page = !!S.page && !S.table;
  const view = [S.project, S.talk].join("/");
  const key = [view, S.page, S.table, S.pool, wide].join("/");
  if (view !== expandedView) { expanded.clear(); expandedView = view; linkedJob = ""; }
  dirty = true;
  invalidateScene();
  if (hard || key !== poolKey) widthMotion?.cancel();
  if (key !== poolKey) { clearWater(); pool.finishTransitions(); pulses.clear(); rings.length = 0; }
  geo.X0 = wide ? (!S.side ? (document.documentElement.classList.contains("mac") && !document.documentElement.classList.contains("full") ? 84 : 12) : W > 1240 ? 288 : 244) : 0;
  const slim = Math.max(200, Math.min(236, W * 0.17));
  const liveCount = S.talk ? runs().filter(hot).length : 0;
  const livePool = liveCount > 1 || (S.talk && runs().some(r => r.status === "wait")) ? Math.max(300, Math.min(420, W * 0.28)) : Math.max(284, Math.min(320, W * 0.24));
  const previous = poolWant;
  poolWant = page || S.table || !wide ? 0 : !S.pool ? 52 : home ? slim : liveHere() ? livePool : slim;
  // 换页面、开合侧栏、拉窗口时直接到位；只有活开始和做完时才滑
  if (hard || key !== poolKey || poolNow < 0 || !poolNow || !poolWant || calmly.matches) poolNow = poolWant;
  if (previous !== poolWant) { widthFrom = poolNow; widthAt = performance.now(); }
  // 正文、目录和标签只按最终宽度排一次，逐帧变化的只有水域边缘。
  const poolW = Math.round(poolWant);
  const PL = (geo.PL = W - poolW);
  setWidth(poolW, key === poolKey && !hard);
  shiftPanel();
  const TOP = (geo.TOP = S.table ? 102 : geo.SKY);
  geo.finX = []; idleIds.length = 0; rows = []; slots = []; zones = [];
  groups.length = 0; moving.clear(); hidden.clear(); activeRows = 0;
  const openPool = S.pool && poolW >= 140 ? poolW : 0;
  // 用户把池子收成窄边：鲨鱼不再到对话上面游，各家在不在做看窄边上的图标和小点
  tucked = wide && !page && !S.table && !S.pool;
  if (!wide || !openPool) scroll.viewport(0, 0, 0);
  // 分工表窄到堆叠清单时仍保留格内鲨鱼动画。DOM 清单负责文字和拖拽，画布只负责每格里的游动和尾迹。
  // 窄版分工表由清单里的厂商图标承载成员，画布不再创建或绘制同一批鲨鱼。
  if (S.table) table(W, H, TOP, wide && !narrow(W)); else if (wide) { swim(W, H, TOP, PL, openPool); if (!openPool) { rows = []; zones = []; groups.length = 0; } } else wade(W, H, TOP, PL, poolW, wide, page);
  pool.sort();
  // 移除对话或换项目后，渲染器不再保留已离场的成员。
  if (paint.looks.size) {
    const current = new Set(pool.sharks.map(s=>s.id));
    for (const id of paint.looks.keys()) if (!current.has(id)) paint.looks.delete(id);
  }
  poolKey = key;

  if (!S.table && !page) watchJobs();
  onRows();
  if (groups.length) scroll.decorate(groups, poolW, layout);
}

/** 分工表：一行一类活。左边一起接的，最多三个；右边额度用完再换的；最下面是备选池，固定不动。 */
function table(W: number, H: number, TOP: number, wide: boolean) {
  // 左右和页头对齐：标题的左边就是行名的左边（行名缩进 12px），「完成」的右边就是最右一格的右边。算法同 style.css 的 --pg-gut
  const side = (typeof getComputedStyle === "function" && parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--x0"))) || geo.X0, gut = Math.max(wide ? 36 : 16, (W - side - 1120) / 2);
  const all = trayMembers(), x0 = side + gut - 12, name = W > 1240 ? 196 : 184, pad = gut;
  const cell = (W - x0 - pad) / all.length;
  grid.rows = cell < 78 ? 2 : 1; grid.cell = (W - x0 - pad) / Math.ceil(all.length / grid.rows); grid.trayX = x0; grid.trayW = W - x0 - pad;
  grid.tray = H - 138; grid.h = (grid.tray - TOP - 8) / TABLE.length;
  grid.left = x0; grid.team = x0 + name; grid.col = (W - grid.team - pad - 48) / (MOST * 2); grid.spare = grid.team + grid.col * MOST + 48;
  const keep = new Set<string>();
  cells = [];
  if (wide) {
    TABLE.forEach((l, k) => (["team", "spare"] as const).forEach((zone) => l[zone].forEach((s, i) => {
      // 身子加尾巴要整个落在自己这一格里，所以比格子窄不少
      const L = Math.max(0, Math.floor(Math.min((grid.h - 52) * 1.64, grid.col - 16, 80)));
      const y = TOP + grid.h * k + Math.max(16, 8 + L * .26), x = grid[zone] + grid.col * i;
      slots.push({ key: `${s.who}|${s.model}#${l.id}`, lane: l.id, zone, i, id: s.who, model: s.model, x: x + grid.col * 0.5 + L * 0.5, y, L });
      // 下沿是名字那行字的上沿；上沿是这一行的顶
      cells.push({ x0: x + 3, x1: x + grid.col - 3, y0: TOP + grid.h * k + 4, y1: y + L * .28 + 4 });
    })));
    const per = Math.ceil(all.length / grid.rows), rh = (H - grid.tray - 34 - (grid.rows === 2 ? 10 : 0)) / grid.rows;
    all.forEach((id, i) => {
      const L = Math.min(grid.cell * 0.62, 84), Lr = grid.rows === 2 ? Math.min(L, 48) : L, x = grid.trayX + grid.cell * (i % per), y = grid.tray + 34 + rh * Math.floor(i / per) + (grid.rows === 2 ? 12 : 30);
      slots.push({ key: id, lane: "", zone: "tray", i, id, model: "", x: x + grid.cell * 0.5 + Lr * 0.5, y, L: Lr });
      cells.push({ x0: x + 2, x1: x + grid.cell - 2, y0: Math.max(grid.tray + 30, y - (grid.rows === 2 ? 16 : 22)), y1: y + (grid.rows === 2 ? 14 : 20) });
    });
  }
  for (const s of slots) {
    s.x = Math.round(s.x); s.y = Math.round(s.y);
    keep.add(s.key);
    let f = pool.get(s.key);
    // 格子之外的鲨鱼会被裁掉，所以离自己的格子远的不游过来，直接在格子里靠左一点出现，再游到位；不然路上整条看不见，像是没有
    if (!f || (drag?.key !== s.key && Math.hypot(f.nodes[0] - s.x, f.nodes[1] - s.y) > 60)) { if (f) pool.remove(s.key); f = pool.add(s.key, ai(s.id).kind, s.L, s.x - 24, s.y); }
    f.want = s.L;
    if (drag?.key !== s.key) moor(f, s.x, s.y, s.L);
  }
  for (const s of [...pool.sharks]) if (!keep.has(s.key) && s.key !== drag?.key) pool.remove(s.key);
}

/**
 * 池子（宽屏）：水面是等你拿主意的；往下一家一块，只认提供方——同一家用了几个模型、几档推理强度，在它那一块里一行一种；池底是没参与的。
 * 在总览里看的是整个项目用过的，进了一段对话看的是这一段的。正在做的那几行留出水道给鲨鱼游，没活的停在自己那一家名字的右边。
 * 原来按状态分块（总控、正在做、已交回），同一家的大小模型各算一条、散在几块里，看不出这一家到底用了哪些。
 */
function swim(W: number, H: number, TOP: number, PL: number, poolW: number) {
  // 进了一段对话，列的就是这一段用的；在总览里列的是整个项目的。各家的先后：这一段（或这个项目）的总控那一家在最上面，不跟着哪段在跑变
  const p = project(), b = board(), k = S.talk ? talk() : undefined, live = runs().filter((r) => r.status !== "idle"), lead = k ? k.boss : p.boss;
  const us = uses(k ? [k] : p.talks.filter((x) => !x.gone)), keyOf = (r: Run) => { const u = r.sub ? b?.subs.find((x) => x.id === r.sub) : undefined; return u ? useKey(u.job.who, u.model, u.effort) : b ? useKey(b.boss, b.model, b.effort) : ""; };
  // 正在跑的认领自己那一种配置的那一行；同一种同时跑着两个，就再加一行
  const by = new Map<string, Run[]>(); for (const r of live) by.set(keyOf(r), [...(by.get(keyOf(r)) ?? []), r]);
  const lines = us.flatMap((u): { use: Use; run?: Run; many?: boolean }[] => { const rs = [...(by.get(u.key) ?? [])].sort((x, y) => Number(hot(y)) - Number(hot(x))); return rs.length ? rs.map((r) => ({ use: u, run: r, many: rs.length > 1 })) : [{ use: u }]; })
    .sort((x, y) => Number(!!y.run && !y.run.by) - Number(!!x.run && !x.run.by) || y.use.lead - x.use.lead || (x.use.model === y.use.model ? EFFORTS.indexOf(y.use.effort ?? "low") - EFFORTS.indexOf(x.use.effort ?? "low") : x.use.model < y.use.model ? -1 : 1));
  // 各家的先后是定死的：总控那一家在最上面，其余按固定的顺序，不跟着谁先做完上下跳
  const first = provOf(lead), order = [...here(), ...members()], rank = (id: string) => (order.indexOf(id) + 1 || 99), provs = [...new Set(lines.map((l) => l.use.prov))].sort((x, y) => Number(y === first) - Number(x === first) || rank(x) - rank(y));
  const claimed = new Set(lines.flatMap((l) => (l.run ? [l.run.id] : []))), keep = new Set([...here(), p.boss, ...provs]);
  for (const s of [...pool.sharks]) if (s.key.includes("#") || (!keep.has(s.key) && !claimed.has(s.key))) pool.remove(s.key);
  for (const id of keep) ensure(id);
  for (const id of claimed) ensure(id);
  joined = new Set([...provs, ...claimed]);
  if (!poolW) return;
  const idle = pool.sharks.filter(s => !joined.has(s.key));
  idleIds.push(...idle.map(s => s.key));
  const x0 = PL + 4, x1 = W - 12, gap = 8, head = 32, floor = H - 96;
  const start = TOP + 8;
  scroll.selectPool(p.id, S.talk ?? "");
  // 展开、滚动与实际绘制共用一份行高，不能分别估算。
  const active = (l: typeof lines[number]) => hot(l.run);
  const lists = provs.map(id => {
    const all = lines.filter(l => l.use.prov === id);
    const done = all.filter(l => l.run ? l.run.status === "done" : !l.use.lead && !l.use.missing && l.use.jobs > l.use.cut);
    const rest = S.talk ? Math.max(0, done.length - 3) : 0;
    const open = !scroll.closed(id);
    const shown = !open ? [] : all.filter(l => !rest || expanded.has(id) || done.indexOf(l) < 3);
    shown.sort((a,b) => Number(b.run?.status === "wait") - Number(a.run?.status === "wait") || Number(active(b)) - Number(active(a)));
    return { id, all, shown, rest: open ? rest : 0 };
  });
  const shown = lists.flatMap(x => x.shown);
  const count = shown.filter(active).length;
  activeRows = count;
  const fixed = lists.reduce((v,l) => v + head + gap + (l.rest ? 32 : 0), 0) + (shown.length - count) * 48;
  const tall = Math.max(H >= 800 ? 96 : 80, Math.min(128, Math.floor((floor - start - fixed) / Math.max(1,count) / 4) * 4));
  let y = start - scroll.viewport(start, floor, fixed + count * tall);
  for (const f of pool.sharks) hidden.add(f.key);
  for (const {id, all, shown, rest} of lists) {
    const y0 = y;
    groups.push({ id, name: ai(id).name, count: all.length, busy: all.filter(l => active(l) || (!l.run && (l.use.busy || l.use.wait))).length, y });
    y += head;
    for (const {use,run,many} of shown) {
      const live = hot(run), wait = run?.status === "wait", fail = run?.status === "fail";
      const h = live ? tall : 48, rect = {x0,x1,y0:y,y1:y+h};
      const row: typeof rows[number] = { id: run?.id ?? "u:" + use.key, use, run, many, rect };
      rows.push(row);
      // 文字先分到最小可读宽度，放不下整条鱼就把这段空间还给文字。
      const text = wait ? 116 : live ? 128 : 136;
      const space = x1 - x0 - 36 - text - 24;
      // 像素采样量随身长平方增长，三条以上并行时平分可见水域。等你的一条仍优先放大。
      const cap = wait || count <= 2 ? 204 : Math.max(96, Math.floor(180 / Math.sqrt(count)));
      const length = live ? Math.min(cap, space - (space >= 108 && !wait ? 12 : 0), Math.floor((h - 20) * 1.76)) : 64;
      if (run && (S.talk || live) && space >= length && (!live || length >= 96)) {
        const f = pool.get(run.id)!;
        const travel = Math.min(8, Math.floor((space - length) / 2));
        const range = live && !wait && !run.hold && !calmly.matches ? travel : 0;
        const cy = y + h / 2 + (fail ? 6 : live ? -4 : 0);
        const returning = run.status === "visit";
        moor(f, x1 - 12 - range - (returning ? length : 0), cy, length, range,
          !live || wait || !!run.hold || calmly.matches, returning);
        row.reserve = length + range * 2 + 24;
        hidden.delete(run.id); moving.add(run.id);
      } else if (run) {
        // 没有鱼时，交接仍以这一行的右边为准。
        moor(pool.get(run.id)!, x1 - 12, y+h/2, 0);
      }
      y += h;
    }
    if (rest) {
      rows.push({ id:"more:"+id, more:rest, rect:{x0,x1,y0:y,y1:y+32} });
      y += 32;
    }
    zones.push({key:"p:"+id, name:ai(id).name,n:0,who:id,lead:id===first && live.length>0,boss:id===first && !!p.id,rect:{x0,x1,y0,y1:y}});
    y += gap;
  }
  // 水底单独分格，不再让鱼群绕过整扇窗口。
  if (idle.length) {
    zones.push({key:"idle", name:t("没参与"), n:idle.length, rect:{x0,x1,y0:H-88,y1:H-8}});
    const cols = Math.min(idle.length, Math.max(1,Math.floor((x1-x0-8)/76)));
    const span = (x1-x0-8)/cols;
    idle.slice(0,cols*2).forEach((f,i) => {
      const x = x0 + 4 + span*(i%cols + .5);
      moor(f, x+28, H-(i<cols?49:21), 56, 0, true);
      hidden.delete(f.key);
    });
  }
}

/** 池子（窄屏）：地方小，只排总控和在做的，一条鲨鱼一行；其余的在池底。 */
function wade(W: number, H: number, TOP: number, PL: number, poolW: number, wide: boolean, page: boolean) {
  const AIS = here(), used = new Set(runs().map((r) => r.id)), main = new Set([...AIS, project().boss]);
  for (const s of [...pool.sharks]) if (s.key.includes("#") || (!main.has(s.key) && !used.has(s.key))) pool.remove(s.key);
  const on = runs().filter((r) => r.status !== "idle"), lead = driver();
  const boss = on.find((r) => r.id === lead && !r.by), crew = on.filter((r) => r !== boss), shallow = !wide;
  joined = new Set([lead, ...on.map((r) => r.id)]);
  for (const id of main) ensure(id); // 手机上的分工表不画鲨鱼，回来时要把它们请回来
  for (const r of on) ensure(r.id);
  const near = (r: Run) => geo.ask?.who === r.id, up = poolW || geo.ask ? on.filter((r) => r.status === "wait" && (poolW || near(r))) : [], top = up.filter((r) => !near(r));
  const drift = (id: string, i: number, _all: unknown[]) => {
    const f = pool.get(id)!;
    if (shallow && Math.abs(f.nodes[1] - H) > 120) for (let k = 0; k < SHARK_NODES; k++) { f.nodes[k * 2] = -20 - i * 110 - k * 6; f.nodes[k * 2 + 1] = H - 26; } // 窄屏上不从字上穿过去，直接从池底左边游进来
    hidden.add(id);
  };
  if (!poolW && !geo.ask && !(shallow && !page && S.talk)) return void pool.sharks.map((s) => s.key).forEach(drift);
  const idle = AIS.filter((id) => id !== lead && !crew.some((r) => r.id === id));
  idle.forEach(drift);
  const small = poolW < 260, x0 = shallow ? W * 0.56 : PL + 4, x1 = W - 10, gap = 8, head = 24;
  const floor = shallow ? TOP + 170 : H - 96;
  let y = TOP + 8;
  if (!shallow && top.length) { zones.push({ key: "wait", name: t("待确认"), n: top.length, rect: { x0, x1, y0: y, y1: y + 84 } }); y += 84 + gap; }
  const rise = (r: Run) => { const f = pool.get(r.id)!; if (geo.ask && near(r)) { f.want = geo.ask.L; f.duty = { do: "hold", x: geo.ask.x, y: geo.ask.y, face: Math.PI }; return; } const x = W - 34 - top.indexOf(r) * 120; f.want = small ? 104 : 124; geo.finX.push(x); f.duty = { do: "hold", x, y: TOP + 52 }; };
  const done = shallow ? [] : crew.filter((r) => r.status === "done"), work = shallow ? crew : crew.filter((r) => r.status !== "done");
  const doneH = done.length ? head + done.length * 34 + 6 : 0;
  const deep = floor - y - (doneH ? doneH + gap : 0) - (work.length ? gap : 0);
  const bossH = work.length ? Math.max(shallow ? 40 : 96, Math.min(170, deep * 0.28)) : boss?.status === "wait" && !board()?.subs.length ? 72 : Math.min(deep, 330);
  // 宽的时候字在左、鱼在右，各占一半；窄的时候字在上、鱼在下
  const body = (a: number, b: number) => ({ x0: shallow ? 20 : PL + (small ? 30 : 152), x1: shallow ? W * 0.5 : W - 18, y0: a + (shallow ? 6 : small ? 44 : 12), y1: b - (shallow ? 6 : 14) });
  // 总控
  if (!shallow) zones.push({ key: "boss", name: board()?.mode === "solo" && boss ? t("单独") : t("总控"), n: 0, rect: { x0, x1, y0: y, y1: y + bossH } });
  rows.push({ id: lead, rect: { x0, x1, y0: y + (shallow ? 0 : head - 4), y1: y + bossH } });
  const b = pool.get(lead)!, bw = body(y + (shallow ? 0 : head - 4), y + bossH), mx = (PL + W) / 2, bossY = y + bossH - 16;
  if (boss?.status === "wait" && up.includes(boss)) rise(boss);
  else if (boss?.status === "fail") { b.want = 150; b.duty = { do: "hold", x: mx, y: (bw.y0 + bw.y1) / 2, face: 1.15, still: true }; }
  else {
    b.want = crew.length ? Math.min((bw.y1 - bw.y0) * 1.6, small ? 110 : 190) : Math.min(poolW * 0.46, (bw.y1 - bw.y0) * 0.7, 260);
    const pace = !boss ? 24 : boss.status === "work" ? 70 : 34;
    b.duty = crew.length || small ? { do: "lap", rect: bw, pace } : { do: "roam", rect: { ...bw, x0: bw.x0 + 10, x1: bw.x1 - 10 }, pace };
  }
  y += bossH + gap;
  // 在做的，一人一层
  if (work.length) {
    const all = floor - y - (doneH ? doneH + gap : 0), h = Math.min(shallow ? 60 : 150, (all - (shallow ? 0 : head)) / work.length), top = y;
    if (!shallow) zones.push({ key: "work", name: t("正在做"), n: work.length, rect: { x0, x1, y0: y, y1: y + head + h * work.length } });
    work.forEach((r, i) => {
      const a = top + (shallow ? 0 : head - 4) + h * i, rect = { x0, x1, y0: a, y1: a + h }, f = pool.get(r.id)!, wet = body(a, a + h), mid = (wet.y0 + wet.y1) / 2;
      rows.push({ id: r.id, rect });
      f.want = Math.max(54, Math.min((wet.y1 - wet.y0) * (small ? 1.3 : 1.45), small ? 84 : 138));
      if (r.called) { f.want = 84; f.duty = { do: "hold", x: PL + (poolW / (work.length + 1)) * (i + 1) + 40, y: H - 76, face: -0.4 }; } // 活还在路上：在池底抬头等
      else if (r.status === "wait" && up.includes(r)) rise(r);
      else if (r.status === "visit") f.duty = { do: "hold", x: mx, y: bossY, face: -0.5 }; // 带着结果游到总控跟前
      else if (r.status === "fail") f.duty = { do: "hold", x: mx, y: mid + 6, face: 1.15, still: true }; // 停下了：头朝下
      else if (r.status === "done" || r.status === "missing") f.duty = { do: "hold", x: W - 28, y: mid, still: true };
      else f.duty = { do: "lap", rect: wet, pace: r.status === "work" ? 80 : 40 };
    });
    y = top + (shallow ? 0 : head) + h * work.length + gap;
  }
  // 交回来的，收在一起
  if (done.length) {
    zones.push({ key: "done", name: t("已交回"), n: done.length, rect: { x0, x1, y0: y, y1: y + doneH } });
    done.forEach((r, i) => { const a = y + head - 2 + i * 34, f = pool.get(r.id)!; rows.push({ id: r.id, slim: true, rect: { x0, x1, y0: a, y1: a + 32 } }); f.want = 52; f.duty = { do: "hold", x: W - 22, y: a + 15, still: true }; });
  }
  if (!shallow) zones.push({ key: "idle", name: t("没参与"), n: idle.length, rect: { x0, x1, y0: H - 88, y1: H - 10 } });
}

export function resize() {
  invalidateScene();
  const w = box.clientWidth, h = box.clientHeight;
  if (!w || !h) return;
  paint.resize(w, h, Math.min(w * h > 950000 ? 1.5 : 2, devicePixelRatio), w < 700 ? 3 : 4);
  canvas.style.height = `${h}px`;
  layout(true);
}

/** 水面：一格一格的浪。上面是纸，下面是水。 */
// 每秒合并同一段对话的输出动静。只统计实际收到的步数和输出更新。
const activity: { at: number; amount: number }[] = [];
const samples = new Map<string, { steps: number; say: number; recent: number[] }>();
const sparks = new Map<string, number>();
const approvals = new Map<string,number>();
const waitAt = new Map<string, { id: string; at: number }>();
let sweep = -Infinity, activityTalk = "", streamAt = -1, sampledAt = 0;
function clearWater() {
  sparks.clear(); approvals.clear(); sweep = -Infinity; busy = 0;
}
function sampleActivity(now: number) {
  const k = board();
  if (!k || S.page) return;
  if (activityTalk !== k.id) {
    activityTalk = k.id;
    samples.clear(); activity.length = 0; streamAt = -1;
  }
  if (streamAt === rev.stream && now - sampledAt < 1000) return;
  sampledAt = now; streamAt = rev.stream;
  let amount = 0;
  for (const r of runs()) {
    const sid = r.sub ? k.subs.find(u => u.id === r.sub)?.sid : k.id;
    if (!sid) continue;
    const say = latest.get(sid)?.say ?? 0;
    const prev = samples.get(sid) ?? { steps:r.n, say, recent:[] };
    const delta = Math.max(0,r.n-prev.steps);
    if (delta) {
      if (!calmly.matches) sparks.set(r.id,now);
      for (let i=0; i<Math.min(12,delta); i++) prev.recent.push(now);
    }
    while (prev.recent.length > 12 || now - prev.recent[0] > 60000) prev.recent.shift();
    const f = pool.get(r.id);
    if (f) f.recentSteps = prev.recent.length;
    amount += delta + (say > prev.say ? .25 : 0);
    prev.steps = r.n; prev.say = say;
    samples.set(sid,prev);
  }
  if (!amount) return;
  if (!activity.length || now - activity.at(-1)!.at >= 1000) activity.push({at:now,amount:0});
  activity.at(-1)!.amount += amount;
}
let lastBoard = "", hadWork = false;
function watchJobs() {
  const k = board(), list = runs(), now = performance.now();
  if (!k && lastBoard === S.talk && hadWork && !calmly.matches) {
    const done = talk()?.subs;
    if (done?.length && done.every(u => returned(u.job))) sweep = now;
  }
  if (k?.id !== lastBoard) { waitAt.clear(); hadWork = false; lastBoard = k?.id ?? ""; }
  const pending = list.some(r => r.by && hot(r));
  if (hadWork && !pending && k && !calmly.matches && list.some(r => r.status === "done") && !list.some(r => r.status === "fail" || r.status === "missing")) sweep = now;
  hadWork = pending;
  for (const r of list) if (r.wait && waitAt.get(r.id)?.id !== r.wait) {
    waitAt.set(r.id,{id:r.wait, at:now});
    waitFlash = now;
  }
}
document.defaultView?.addEventListener("shoal:approved", e => {
  const { talk, id } = (e as CustomEvent<{talk:string;id:string}>).detail;
  if (!talk || talk !== lastBoard || calmly.matches) return;
  for (const [key,q] of waitAt) if (q.id === id) {
    waitAt.delete(key);
    approvals.set(key,performance.now());
    invalidateScene();
    break;
  }
});

pool.origin = (from,to) => {
  const member = from === board()?.boss ? to : from;
  const job = rows.find(r => r.id === member)?.run?.sub;
  const line = job && document.querySelector(`#talk .jrow[data-job="${CSS.escape(job)}"], #talk .jrow[data-id="${CSS.escape(job)}"]`);
  const bounds = line && line.getBoundingClientRect();
  const b = bounds && bounds.width && bounds.top > geo.SKY && bounds.bottom < geo.H ? bounds : $("#box").getBoundingClientRect();
  return { x: Math.round(b.right-40), y: Math.round(b.top+b.height/2) };
};
const wave = (x: number) => 6 + Math.round(busy * (3 * Math.sin(x * .018 + pool.time * 1.1) + 2 * Math.sin(x * .043 - pool.time * .8)) / 2) * 2;
let widthMotion: Animation | undefined;
let shift = 0;
function shiftPanel() {
  const dx = Math.round(poolWant - poolNow);
  if (dx === shift) return;
  shift = dx;
  // 扩展时文字不向右侵入鱼道，收窄时先遮住会露到旧卡背后的部分。
  $("#rows").style.setProperty("--pool-slide", Math.min(0,dx) + "px");
  $("#work").style.clipPath = dx < 0 ? `inset(0 ${-dx}px 0 0)` : "";
}
function setWidth(width: number, slide: boolean) {
  const style = document.documentElement.style, old = parseFloat(style.getPropertyValue?.("--pool"));
  if (old === width) return;
  const chat = $("#chat"), flow = $("#talk");
  const moving = slide && !calmly.matches && old && chat && flow && !!S.talk;
  const view = moving ? chat.getBoundingClientRect() : null;
  const pin = view && chat.scrollTop > 0 && chat.scrollTop + chat.clientHeight < chat.scrollHeight - 4
    ? scroll.visibleRows(flow, view)[0] : undefined;
  const top = pin?.getBoundingClientRect().top;
  const x = moving ? flow.getBoundingClientRect().left : 0;
  widthMotion?.cancel();
  style.setProperty("--pool", width + "px");
  if (!moving) return;
  if (pin && top !== undefined) chat.scrollTop += pin.getBoundingClientRect().top - top;
  const dx = x - flow.getBoundingClientRect().left;
  if (dx) widthMotion = flow.animate([{translate: dx + "px"}, {translate:"0px"}], {duration:280,easing:"cubic-bezier(.22,1,.36,1)"});
}

interface Ring { x: number; y: number; t: number; color: string; reach: number; /** 声呐：已经照到过谁。不带就只是水纹。 */ echo?: Set<string> }
const rings: Ring[] = [], SPREAD = 520;
/** 在水里点一下：一圈波从这里散开。发消息、接到活、浮上来都用它。sonar：波扫到的鲨鱼会亮一下。 */
export const splash = (x: number, y: number, color = ink(), reach = 420, sonar = false) => { rings.push({ x, y, t: 0, color, reach, ...(sonar ? { echo: new Set<string>() } : {}) }); if (rings.length > 6) rings.shift(); };
/** 从某条鲨鱼的头上散开一圈。 */
export const ping = (key: string, color = colorOf(key), reach = 520) => { const s = pool.get(key); if (s) splash(s.nodes[0], s.nodes[1], color, reach); };
/** 鼠标是一盏潜水灯：灯跟着鼠标走，但有分量，慢半拍；停久了自己暗下去。 */
const mouse = { x: -999, y: -999, at: -9999 }, lamp = { x: -999, y: -999, k: 0 };
addEventListener("pointermove", (e) => { mouse.x = e.clientX; mouse.y = e.clientY; mouse.at = performance.now(); if (lamp.k < 0.02) { lamp.x = mouse.x; lamp.y = mouse.y; } }, { passive: true });
addEventListener("pointerout", (e) => { if (!e.relatedTarget) mouse.at = -9999; }); // 鼠标出了窗口，灯就灭
let deep: Deep | undefined; // 第一次要画的时候再建
/** 水里有多忙：在做的越多，漏下来的光越亮。慢慢变，不跳。 */
let busy = 0;
let gaps: CanvasPattern | null = null, gapsFor = "";
/** 先铺光，再压一层格子缝：亮的是一格一格，不是一整片。 */
function drawLight(g: CanvasRenderingContext2D) {
  if (S.table) return;
  deep ??= new Deep(); if (!deep.ok) return;
  const cw = paint.cellWidth, ch = paint.cellHeight, cols = Math.ceil(geo.W / cw), rowsN = Math.ceil(geo.H / ch), d = g.getTransform().a;
  if (!cols || !rowsN) return;
  deep.size(cols, rowsN, cw, ch);
  const glows: Light[] = [];
  if (!tucked) for (const r of runs()) { const s = hot(r) && !r.hold && pool.get(r.id); if (s && visible(s) && s.length) glows.push({ x: s.nodes[0], y: s.nodes[1], r: Math.max(34, s.length * 0.42), k: r.status === "work" ? 0.62 : 0.34, c: rgb(colorOf(r.id)) }); }
  deep.draw({ t: pool.time, night: S.night, base: plain() ? (S.night ? [0.56, 0.78, 0.84] : [0.2, 0.42, 0.52]) : rgb(tint.lit).map((v) => v / 255) as [number, number, number], quiet: plain() || S.page ? [0, 0] : [geo.X0, geo.PL], busy, sky: geo.SKY - 2, lamp, rings: rings.map((r) => ({ x: r.x, y: r.y, r: r.t * SPREAD, k: 0.95 * Math.max(0, 1 - (r.t * SPREAD) / r.reach), c: rgb(r.color) })), glows });
  g.save();
  g.imageSmoothingEnabled = false; g.globalCompositeOperation = S.night ? "lighter" : "source-over";
  g.drawImage(deep.canvas, 0, 0, cols * cw, rowsN * ch);
  g.restore();
  const key = `${turn}|${d}|${cw}|${ch}`;
  if (key !== gapsFor) {
    // 125% 下每行 7.5 个设备像素，四行一起取整，格缝不会越往下越错位。
    const c = document.createElement("canvas");
    const across = Number.isInteger(cw*d) ? 1 : 4, down = Number.isInteger(ch*d) ? 1 : 4;
    c.width = Math.round(cw*d*across); c.height = Math.round(ch*d*down);
    const k = c.getContext("2d")!; k.fillStyle = plain() ? (S.night ? "rgba(8,9,11,.62)" : "rgba(248,250,252,.72)") : clear(tint.deep, S.night ? 0.42 : 0.4); const w = Math.max(1, Math.round(d));
    for (let i=0; i<across; i++) k.fillRect(Math.round(i*cw*d),0,w,c.height);
    for (let i=0; i<down; i++) k.fillRect(0,Math.round(i*ch*d),c.width,w);
    gaps = g.createPattern(c, "repeat"); gapsFor = key;
  }
  if (gaps) { g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = gaps; g.fillRect(0, Math.round((geo.SKY - 2) * d), g.canvas.width, g.canvas.height); g.restore(); }
}

/** 水的质感：一层很淡的点阵，水流从左往右带着它亮一下；鼠标和波纹经过的地方会亮。 */
function drawDots(g: CanvasRenderingContext2D) {
  const { W, H, SKY } = geo, now = pool.time, gap = 20, base = plain() ? ink() : S.night ? tint.lit : tint.accent, dim = S.night ? 1 : 0.85;
  g.fillStyle = base;
  let last = base;
  for (let y = SKY + 14; y < H; y += gap) {
    const offset = Math.sin(y * 0.013 + now * 0.16) * 1.7;
    for (let x = 10; x < W; x += gap) {
      const flow = Math.sin(x * 0.011 - now * 0.5 + offset) * 0.5 + 0.5;
      let a = 0.035 + flow * flow * flow * 0.1, c = base, dx = 0, dy = 0;
      const mx = x - lamp.x, my = y - lamp.y, md = mx * mx + my * my;
      if (md < 19600) { const k = 1 - md / 19600; a += k * k * 0.34 * lamp.k; }
      for (const r of rings) {
        const rx = x - r.x, ry = y - r.y, d = Math.sqrt(rx * rx + ry * ry) || 1, off = d - r.t * SPREAD, k = 1 - Math.abs(off) / 46;
        if (k > 0) { const f = k * Math.max(0, 1 - d / r.reach); a += f * 0.9; if (f > 0.12) c = r.color; dx += (rx / d) * f * 7; dy += (ry / d) * f * 7; }
      }
      if (a < 0.04) continue;
      g.globalAlpha = Math.min(0.95, a * dim);
      if (c !== last) g.fillStyle = last = c;
      g.fillRect(x + dx, y + dy, 2, 2);
    }
  }
  g.globalAlpha = 1;
}

/** 从一处流到另一处的一串小格子：不是线，是水流带着光点走。 */
export function stream(g: CanvasRenderingContext2D, pts: (s: number) => [number, number], len: number, from: string, to: string, t: number, strength = 1, wide = 2, tip = 0) {
  const n = Math.max(2, Math.floor(len / 4)), rest = S.night ? 0.24 : 0.4;
  for (let i = 0; i <= n; i++) {
    const s = i / n, [x, y] = pts(s), head = Math.pow(Math.max(0, Math.sin(s * len * 0.045 - t * 4.2)), 6);
    g.fillStyle = from === to ? from : blend(from, to, s);
    for (let k = -wide; k <= wide; k++) {
      const h = hash3(Math.round(x / 4) + k * 7, Math.round(y / 4), 11);
      const a = (rest * (0.5 + 0.9 * s) + (1 - rest) * head) * (1 - Math.abs(k) / (wide + 1)) * (k && h < 0.45 ? 0 : 1) * strength;
      if (a < 0.05) continue;
      g.globalAlpha = Math.min(1, a);
      g.fillRect(Math.round((x + k * 4) / 4) * 4, Math.round(y / 4) * 4, 2.6, 2.6);
    }
  }
  // 到站的地方一个小箭头：看得出是派出去还是交回来
  if (tip) {
    const [x, y] = pts(1); g.fillStyle = to; g.globalAlpha = Math.min(1, strength * 1.2);
    for (let r = 0; r < 3; r++) for (let c = -r; c <= r; c++) g.fillRect(Math.round(x) + c * 3 - 1, y - tip * r * 3 - 1, 2.2, 2.2);
  }
  g.globalAlpha = 1;
}

// 只在分工表给原来未亮的像素垫底。复用同一帧已裁好的格子，不重画鱼形。
function liftQuota(g: CanvasRenderingContext2D) {
  const flag = paint["sharkFlag"], owner = paint["sharkOwner"], along = paint["sharkAlong"];
  const cols = paint["cols"], w = paint.cellWidth, h = paint.cellHeight;
  g.fillStyle = ink();
  g.globalAlpha = S.night ? .23 : .24;
  for (let i=0; i<flag.length; i++) {
    if (!flag[i] || along[i] <= (paint.looks.get(owner[i])?.fill ?? 1)) continue;
    g.fillRect(i%cols*w+.5, Math.floor(i/cols)*h+.5, w-.5, h-.5);
  }
  g.globalAlpha = 1;
}

paint.under = (g) => {
  if (S.table) liftQuota(g);
  drawLight(g);
  drawDots(g);
  // 水域：等你的那块用琥珀色
  for (const z of zones) {
    if (z.rect.y0 > geo.H || z.rect.y1 < geo.TOP) continue;
    const { x1, y0, y1 } = z.rect, amber = z.key === "wait";
    const x0 = z.rect.x0 + Math.round(poolWant - poolNow);
    if (z.who) { g.save(); scroll.clip(g); }
    // 鲨鱼在这几块里游：夜里压暗、白天提亮，各家的颜色才跳得出来
    const flat = plain();
    g.fillStyle = amber ? AMBER() : flat ? `rgb(${rope()})` : S.night ? mix(tint.deep, tint.bg, 0.5) : tint.panel;
    g.globalAlpha = amber ? 0.07 : flat ? (z.lead || z.key === "boss" ? 0.05 : z.who || z.key === "work" ? 0.032 : 0.018) : z.lead || z.key === "boss" ? 0.74 : z.who || z.key === "work" ? 0.6 : 0.42;
    g.beginPath(); g.roundRect(x0, y0, x1 - x0, y1 - y0, 16); g.fill();
    if (!amber && !flat) g.fillStyle = S.night ? tint.lit : tint.mid;
    g.globalAlpha = amber ? 0.7 : flat ? 0.26 : 0.5;
    for (let x = x0 + 14; x < x1 - 14; x += 8) g.fillRect(x, y0, 4, 2);
    g.globalAlpha = 1;
    if (z.who) g.restore();
  }
  g.save(); scroll.clip(g);
  for (const r of rows) if (r.run?.status === "wait" && r.reserve) {
    const f = pool.get(r.id);
    if (!f || !visible(f)) continue;
    g.fillStyle = AMBER();
    const x = r.rect.x1-r.reserve + 8;
    const at = Math.round(f.nodes[1] - f.length * .13);
    const age = performance.now() - (waitAt.get(r.id)?.at ?? -Infinity);
    g.globalAlpha = calmly.matches ? .8 : .8 + .2 * Math.max(0, 1-age/280);
    for (let i=x;i<r.rect.x1-8;i+=8) g.fillRect(i,at,4,2);
    if (!calmly.matches && age < 280) {
      g.globalAlpha = 1-age/280;
      g.fillRect(x,at,r.reserve-16,2);
    }
  }
  g.restore();
};

let frameKey = "", frameAt = 0;
function corners(g: CanvasRenderingContext2D, s: Swimmer, color: string, text: string) {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (let k = 0; k < SHARK_NODES; k++) {
    x0 = Math.min(x0, s.nodes[k * 2]); x1 = Math.max(x1, s.nodes[k * 2]);
    y0 = Math.min(y0, s.nodes[k * 2 + 1]); y1 = Math.max(y1, s.nodes[k * 2 + 1]);
  }
  if (!visible(s) || !s.length) return;
  const now = performance.now();
  if (frameKey !== s.key) { frameKey = s.key; frameAt = now; }
  const gap = calmly.matches ? 0 : Math.round(8 * Math.max(0,1-(now-frameAt)/120)**3);
  const m = 4 + gap, a = 8;
  x0 = Math.round(x0); x1 = Math.round(x1);
  y0 -= Math.round(s.length * .22); y1 += Math.round(s.length * .22);
  x0 = Math.max(geo.X0 + 4, x0 - m); x1 = Math.min(geo.W - 4, x1 + m); y0 = Math.max(16, y0 - m); y1 = Math.min(geo.H - 4, y1 + m);
  g.strokeStyle = color; g.lineWidth = 2; g.beginPath();
  for (const [x, y, dx, dy] of [[x0, y0, 1, 1], [x1, y0, -1, 1], [x0, y1, 1, -1], [x1, y1, -1, -1]]) { g.moveTo(x + dx * a, y); g.lineTo(x, y); g.lineTo(x, y + dy * a); }
  g.stroke();
  if (text) chip(g, text, Math.min(x0, geo.W - 170), y1 + 24 < geo.H ? y1 + 13 : y0 - 13, color, bg());
}
const CHIP = '600 12px system-ui, "PingFang SC", sans-serif';
function chip(g: CanvasRenderingContext2D, text: string, x: number, y: number, fill: string, fg: string, width = geo.W) {
  g.font = CHIP;
  g.textAlign = "left"; g.textBaseline = "middle";
  const w = g.measureText(text).width + 14;
  x = Math.max((width === geo.W ? geo.PL : 0) + 6, Math.min(width - w - 14, x));
  g.fillStyle = fill; g.beginPath(); g.roundRect(x, y - 10, w, 20, 10); g.fill();
  g.fillStyle = fg; g.fillText(text, x + 7, y + 0.5);
}
const blend = (a: string, b: string, k: number) => { const p = rgb(a), q = rgb(b); return `rgb(${p.map((v, i) => Math.round(v + (q[i] - v) * k)).join(",")})`; };

/** 小鱼用几何形状画，头、眼睛和尾巴在浅色背景上也能认出来。 */
export function drawFishGlyph(g: CanvasRenderingContext2D, x: number, y: number, dir: 1 | -1, color: string, size = 1, alpha = 1) {
  g.save();
  g.translate(x, y);
  g.scale(dir * size, size);
  g.globalAlpha = alpha;
  g.fillStyle = color;
  g.beginPath();
  g.moveTo(-6, 0);
  g.lineTo(-2, -3.5);
  g.lineTo(3, -3);
  g.quadraticCurveTo(6, 0, 3, 3);
  g.lineTo(-2, 3.5);
  g.closePath();
  g.fill();
  g.beginPath();
  g.moveTo(-2, 0);
  g.lineTo(-8, -4.5);
  g.lineTo(-7, 0);
  g.lineTo(-8, 4.5);
  g.closePath();
  g.fill();
  g.fillStyle = bg();
  g.fillRect(2.2, -1, 1.5, 1.5);
  g.restore();
  g.globalAlpha = 1;
}

/** 一群小鱼：从派活那家的颜色，慢慢变成接活那家的颜色。 */
export function drawFish(g: CanvasRenderingContext2D, p: Pool, width: number) {
  for (const b of p.bait) drawFishGlyph(g, b.x, b.y, b.vx >= 0 ? 1 : -1, b.color, 0.9);
  const put: Rect[] = [];
  for (const s of p.schools) {
    const a = colorOf(s.from.split("#")[0]), b = colorOf(s.to.split("#")[0]), k = Math.min(1, Math.max(0, s.t));
    s.seeds.forEach((v, i) => {
      const th = (i / s.seeds.length) * Math.PI * 2 + p.time * 2.2, r = 12 + v * 20;
      const color = blend(a, b, Math.max(0, Math.min(1, k * 1.5 - v * 0.5)));
      drawFishGlyph(g, s.at.x + Math.cos(th) * r * 1.5, s.at.y + Math.sin(th) * r * 0.7, Math.cos(th) >= 0 ? 1 : -1, color, 0.72);
    });
    if (s.label && !s.origin) tag(g, s.label, s.at.x + 40, s.at.y, width, put);
  }
}
/** 小鱼带的活的名字：只放在一层里文字下面空着的那段，叠到别的名牌就不写。成员名和它正在做什么更要紧。 */
function tag(g: CanvasRenderingContext2D, text: string, x: number, y: number, width: number, put: Rect[]) {
  const row = rows.find((r) => !r.slim && y >= r.rect.y0 && y <= r.rect.y1); if (!row || row.rect.y1 - row.rect.y0 < 78) return;
  g.font = CHIP; const w = g.measureText(text).width + 14, at = Math.max(row.rect.y0 + 56, Math.min(row.rect.y1 - 20, y)), left = Math.max(row.rect.x0 + 14, Math.min(width - w - 14, x));
  const box = { x0: left - 4, x1: left + w + 4, y0: at - 13, y1: at + 13 };
  if (put.some((b) => b.x0 < box.x1 && b.x1 > box.x0 && b.y0 < box.y1 && b.y1 > box.y0)) return;
  put.push(box); chip(g, text, left, at, ink(), bg(), width);
}

let air: CanvasGradient | null = null, skyFor = -1;
const surface: number[] = [];
paint.over = (g) => {
  g.save(); scroll.clip(g);
  if (!S.table) for (const r of rows) {
    const run = r.run;
    if (!scroll.inside(r.rect.y1 - 12, 4) || !run?.n || !hot(run) || run.called || r.rect.y1 - r.rect.y0 < 80) continue;
    const most = Math.min(8,Math.floor((r.rect.x1-r.rect.x0-(r.reserve ?? 0)-48)/20));
    if (run.n <= most) for (let i = 0; i < run.n; i++)
      drawFishGlyph(g, r.rect.x0 + 44 + i * 20, r.rect.y1 - 12, 1, colorOf(r.id), .58, .88);
    else {
      g.fillStyle = ink(); g.font = CHIP;
      g.textAlign = "left"; g.textBaseline = "bottom";
      g.fillText(t("做了 {n} 步", { n: run.n }), r.rect.x0 + 36, r.rect.y1 - 8);
    }
  }
  const target = hoverKey();
  const s = target && pool.get(drag?.key ?? target), seen = !S.table && !s && sub();
  if (!s && !seen) frameKey = "";
  if (seen && pool.get(seen.who) && rows.some((r) => r.run?.sub === seen.id)) corners(g, pool.get(seen.who)!, ink(), ""); // 中间正在看谁，池子里就圈着谁
  // 旁边列着字的时候只圈出来：再贴一条名字会盖在那几行上，两层字谁也看不清
  if (s && (S.table || joined.has(s.key))) { const id = idOf(s.key), name = id.includes("~") ? ai(id).model : `${ai(id).name} · ${ai(id).model}`; corners(g, s, ink(), S.table || rows.some((r) => !r.slim) ? "" : name); }
  // 总控到每个接活的：一股往下流的光点
  const chief = rows.find((r) => r.run && !r.run.by), hands = chief ? rows.filter((r) => r.run?.by && hot(r.run) && r.rect.y0 > chief.rect.y0) : [];
  if (!S.table && chief && hands.length && geo.W > 800) {
    const x = geo.PL + 24, boss = colorOf(chief.id);
    let from = chief.rect.y0 + 26;
    for (const r of hands) {
      const y = r.rect.y0 + 4;
      if (y > geo.H) break;
      const segment = (a:number,end:number) => {
        if (end > a && end > geo.TOP) stream(g,q => [x,a+(end-a)*q],end-a,boss,colorOf(r.id),pool.time,.8,0);
      };
      for (const z of zones) if (z.who && z.rect.y0 >= from && z.rect.y0 < y) {
        segment(from,z.rect.y0); from = z.rect.y0+32;
      }
      segment(from,y); from = r.rect.y0+28;
    }
  }
  g.restore();
  if (s && !S.table && !joined.has(s.key)) corners(g, s, ink(), "");
  scroll.fade(g, geo.PL, plain() ? bg() : tint.deep);
  if (liveHere() && !S.page) drawFish(g, pool, geo.W);
  // 水面：上面是空气，下面是水
  if (S.table) return;
  const cw = paint.cellWidth, { SKY, W } = geo;
  if (skyFor !== turn || !air) {
    air = g.createLinearGradient(0, 0, 0, SKY);
    if (plain()) { air.addColorStop(0, S.night ? "#0d1014" : "#ffffff"); air.addColorStop(1, S.night ? "#0d1014" : "#ffffff"); }
    else { air.addColorStop(0, S.night ? tint.bg : tint.panel); air.addColorStop(0.6, S.night ? mix(tint.bg, tint.top, 0.75) : mix(tint.panel, tint.lit, 0.16)); air.addColorStop(1, S.night ? mix(tint.mid, tint.lit, tint.hue === "dawn" ? 0.52 : 0.16) : mix(tint.panel, tint.lit, 0.72)); }
    skyFor = turn;
  }
  g.fillStyle = air;
  // 两次绘制共用同一条波形，只变透明度，避免每格重新解析颜色。
  const stride = cw * 2;
  for (let x = 0, i = 0; x < W; x += stride, i++) {
    surface[i] = SKY - 8 + wave(x);
    g.fillRect(x, 0, stride, surface[i]);
  }
  const flat = plain(), base = flat ? (S.night ? .2 : .22) : .66;
  g.fillStyle = flat ? ink() : tint.lit;
  for (let x = 0, i = 0; x < W; x += stride, i++) {
    const glint = busy * Math.pow(Math.max(0, Math.sin(x * .006 - pool.time * .45)), 10);
    g.globalAlpha = base + glint * (flat ? .6 : .34);
    g.fillRect(x, surface[i], stride - 1, flat ? 2 : 3);
  }
  g.globalAlpha = 1;
  if (calmly.matches) return;
  const now = performance.now(), q = (now - sweep) / 560;
  if (q >= 0 && q < 1) {
    g.fillStyle = ink();
    for (let i = 0; i < 10; i++) {
      const x = (Math.round(q * W / (2*cw)) - i)*2*cw;
      g.globalAlpha = 1-i/10; g.fillRect(x, SKY - 8 + wave(x), cw*2-1, 4);
    }
  }
  for (const [id,at] of sparks) {
    const age = now-at;
    if (age > 280) { sparks.delete(id); continue; }
    const f = pool.get(id);
    if (!f || hidden.has(id)) continue;
    const x = Math.round((f.nodes[0]+f.nodes[f.nodes.length-2])/(4*cw))*cw*2;
    g.fillStyle = colorOf(id); g.globalAlpha = 1-age/280;
    g.fillRect(x, SKY - 8 + wave(x), cw*2-1, 5);
  }
  g.globalAlpha = 1;
};

function quotaFill(id: string) {
  const amount = left(id);
  if (amount !== null) return Math.max(0, Math.min(1, amount / 100));
  // 接口常常只报余额，没有百分比。它和基于它的自建成员都保留厂商色，订阅沿用灰影。
  return member(provOf(id))?.kind === "api" ? undefined : -1;
}

function looks() {
  const active = S.table ? [] : runs();
  for (const s of pool.sharks) {
    if (hidden.has(s.key) || tucked) continue;
    const id = idOf(s.key);
    const r = active.find(x => x.id === id);
    const st = r?.status ?? "idle";
    const out = !S.table && !r && !joined.has(id);
    const skin = rgb(colorOf(id));
    const look: SharkLook = paint.looks.get(s.id) ?? { alpha: 1, glow: skin, amount: 0, pulse: -1 };
    look.skin = skin;
    look.glow = S.night ? (skin.map((c) => Math.round(c + (255 - c) * 0.72)) as [number, number, number]) : skin;
    look.amount += ({ idle: 0, think: 0.1, work: 0.3, wait: 0.35, visit: 0.4, done: 0.05, missing: 0, fail: 0 }[st] - look.amount) * 0.06;
    // 没参与的压暗；这段对话里不让参加的更暗
    const want = !out || S.hover === id ? (r?.called ? 0.8 : st === "fail" ? 0.42 : 1) : S.night ? 0.72 : 0.64;
    look.alpha = want;
    // 分工表里，亮多少就是额度剩多少
    look.fill = S.table ? quotaFill(id) : undefined;
    const approval = approvals.get(s.key);
    look.pulse = approval === undefined ? pulses.get(s.key) ?? -1 : (performance.now()-approval)/440;
    paint.looks.set(s.id, look);
  }
}

/** 露出水面的背鳍，和水里的鲨鱼用同一种小格子画。 */
export function drawFin(c: HTMLCanvasElement, color: string) {
  const cw = 4, ch = 6, cols = 15, rowsN = 8;
  c.width = cols * cw * 2; c.height = rowsN * ch * 2; c.style.width = `${cols * cw}px`; c.style.height = `${rowsN * ch}px`;
  const g = c.getContext("2d")!;
  g.scale(2, 2); g.font = "700 5px ui-monospace, Menlo"; g.textAlign = "center"; g.textBaseline = "middle";
  for (let r = 0; r < rowsN; r++) {
    const k = (rowsN - r) / rowsN;
    const lead = 2.5 + 12.5 * Math.pow(1 - k, 0.62), trail = 1.2 + 2.6 * Math.sin(k * Math.PI * 0.8);
    for (let x = 0; x < cols; x++) if (x >= trail && x <= lead) {
      const edge = x > lead - 1.4 ? 1 : 0;
      g.fillStyle = edge ? blend(color, "#ffffff", 0.35) : blend(color, "#08090b", 0.12 + 0.3 * hash3(x, r, 5));
      g.fillRect(x * cw + 0.5, r * ch + 0.5, cw - 0.5, ch - 0.5);
      g.fillStyle = "rgba(8,9,11,.55)"; g.fillText("%#8;"[(x * 7 + r * 3) % 4], x * cw + 2, r * ch + 3.4);
    }
  }
}

export function stepWater(dt: number) {
  // 没有焦点时照画，快慢由 pace 降到一秒 1 到 6 帧：人常把群游放在旁边看着；停掉的话，后台打开的窗口会是一片黑。
  if (document.hidden) {
    skip = true;
    pool.finishTransitions();
    return;
  }
  const signature = [turn, S.hover, linkedJob, S.sub, calmly.matches, rev.members].join("/");
  const now = performance.now();
  const movingNow = !calmly.matches && (liveHere() && !S.table || pool.schools.length || rings.length ||
    pulses.size || approvals.size || poolWant !== poolNow || drag || frameKey && now-frameAt < 160 ||
    lastPointer !== mouse.at || now-mouse.at < 320 || now-sweep < 600);
  skip = !dirty && !movingNow && signature === lastPaint;
  // 很多鱼只在等模型、没有新输出时沿用闲速。交接、悬停和每个新步骤立即唤醒。
  if (!dirty && lastPaint === signature && activeRows >= 3 && !activity.length && rev.stream === streamAt &&
      !tucked && poolWant === poolNow && now - waitFlash >= 280 &&
      !drag && !pool.schools.length && !rings.length && !pulses.size && !approvals.size &&
      now - mouse.at > 2500 && now - frameAt > 180 && now - sweep > 600 && now - lastDraw < 90) skip = true;
  if (skip) return;
  lastDraw = now;
  lastPointer = mouse.at;
  lastPaint = signature;
  dirty = false;
  if (calmly.matches) {
    dt = 0;
    widthMotion?.cancel();
    if (poolNow !== poolWant) { poolNow = poolWant; shiftPanel(); }
    pool.finishTransitions(); pulses.clear(); approvals.clear(); rings.length = 0;
    calmFish();
  }
  if (poolNow !== poolWant) {
    const q = Math.min(1, (performance.now()-widthAt)/280);
    poolNow = poolWant + (widthFrom-poolWant)*(1-q)**3;
    shiftPanel();
  }
  const focus = S.table ? "" : hoverKey();
  for (const f of pool.sharks) f.paused = f.key === focus || hidden.has(f.key) || tucked;
  const n = Math.max(1, Math.ceil(dt * 90));
  for (let i = 0; i < n; i++) pool.step(dt / n);
  for (const r of rings) {
    r.t += dt;
    if (r.echo) for (const s of pool.sharks) if (!r.echo.has(s.key) && Math.hypot(s.nodes[0] - r.x, s.nodes[1] - r.y) <= Math.min(r.reach, r.t * SPREAD)) { r.echo.add(s.key); pulses.set(s.key, 0); }
  }
  while (rings[0] && rings[0].t * SPREAD > rings[0].reach + 60) rings.shift();
  const k = board();
  for (const [id,at] of approvals) if (now-at >= 520) approvals.delete(id);
  sampleActivity(now);
  while (activity.length && now - activity[0].at > 60000) activity.shift();
  const level = k && k.state !== "done" ? Math.min(1,.16 + (activityTalk === k.id ? activity.reduce((v,x) => v+x.amount,0)/18 : 0)) : 0;
  busy = calmly.matches ? 0 : !level ? 0 : busy + (level - busy) * Math.min(1,dt*6);
  const lit = performance.now() - mouse.at;
  lamp.x += (mouse.x - lamp.x) * Math.min(1, dt * 7); lamp.y += (mouse.y - lamp.y) * Math.min(1, dt * 7);
  lamp.k += ((lit < 2400 ? 1 : lit < 9000 ? 0.45 : 0) - lamp.k) * Math.min(1, dt * 2.6);
  for (const [k, v] of pulses) v > 1.15 ? pulses.delete(k) : pulses.set(k, v + dt * 2.25);
  looks();
}
// 渲染器把所有鲨鱼一次栅格化；固定区的鱼照画，越界的整条略去。
function visible(s: Swimmer) {
  if (hidden.has(s.key)) return false;
  if (!moving.has(s.key)) return true;
  if (s.duty.do === "hold") return scroll.inside(s.nodes[1], s.length * .26 + 3);
  for (let i = 1; i < s.nodes.length; i += 2) if (!scroll.inside(s.nodes[i], s.length * .26 + 3)) return false;
  return true;
}
/**
 * 量一遍对话里哪儿有字：字压到 0.3 倍，计时和按钮周围留空（0）。只量能看到的，在布局、消息或滚动位置变化后重算。
 * 鲨鱼的动作不改，只是游过字的时候淡下去，字不用和它抢对比度。
 */
function readVeil() {
  veilAt = performance.now();
  const out: typeof veil = [], at = box.getBoundingClientRect();
  const push = (r: DOMRect, k: number, pad: number, clip: DOMRect) => {
    if (r.width < 1 || r.bottom < clip.top || r.top > clip.bottom || r.right < clip.left || r.left > clip.right) return;
    out.push({ x0: r.left - pad - at.left, y0: Math.max(r.top, clip.top) - pad - at.top, x1: r.right + pad - at.left, y1: Math.min(r.bottom, clip.bottom) + pad - at.top, k });
  };
  const text = (root: Element, clip: DOMRect) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT), range = document.createRange();
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const p = n.parentElement;
      if (!n.nodeValue?.trim() || !p || (!p.offsetParent && getComputedStyle(p).position !== "fixed")) continue;
      range.selectNodeContents(n);
      for (const r of range.getClientRects()) push(r, 0.3, 3, clip);
    }
  };
  const chat = document.querySelector<HTMLElement>("#chat"), work = document.querySelector<HTMLElement>("#work");
  if (chat && work && chat.offsetParent) {
    const view = chat.getBoundingClientRect(), all = work.getBoundingClientRect(), talk = work.querySelector("#talk");
    const controls = "time, button, a, input, textarea, select, [role=button]";
    const measure = (e: Element) => {
      const r = e.getBoundingClientRect();
      if (r.width && (e as HTMLElement).offsetParent) push(r, 0, 6, chat.contains(e) ? view : all);
    };
    // 沿着通往正文的那条路径拆开查，避免在几千条消息里匹配选择器。
    const visit = (root: Element) => {
      if (root.matches(controls)) measure(root);
      if (root === talk) {
        for (const row of scroll.visibleRows(root, view)) { text(row, view); visit(row); }
      } else if (talk && root.contains(talk)) {
        for (const child of root.children) visit(child);
      } else root.querySelectorAll(controls).forEach(measure);
    };
    visit(work);
    for (const id of ["#crew", "#head"]) { const e = document.querySelector(id); if (e) text(e, e.getBoundingClientRect()); }
  }
  veil = out;
}
// 读布局比合成点阵更贵。静止时不测量，流式回复时合并到每秒五次。
let veilDirty = true;
const invalidateVeil = () => { if (geo.W > 800) return; dirty = true; invalidateScene(); veilDirty = true; veilAt = 0; };
const work = document.querySelector("#work")!;
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) { dirty = true; invalidateVeil(); }
});
new MutationObserver(() => {
  if (geo.W > 800) return;
  veilDirty = dirty = true;
  invalidateScene();
}).observe(work,{childList:true,subtree:true,characterData:true});
const resized = new ResizeObserver(invalidateVeil);
for (const el of work.querySelectorAll("#talk,#chat,#dock,#head,#crew")) resized.observe(el);
work.addEventListener("scroll", invalidateVeil, { passive:true, capture:true });
document.fonts?.addEventListener("loadingdone",invalidateVeil);
const calmFish = () => {
  // 开了「减弱动态效果」：不让鲨鱼满屏横穿，直接站到各自要去的位置
  for (const s of pool.sharks) {
    if (s.duty.do !== "hold" || drag?.key === s.key) continue;
    const dx = s.duty.x - s.nodes[0], dy = s.duty.y - s.nodes[1];
    if (Math.hypot(dx, dy) < 40) continue;
    for (let k = 0; k < SHARK_NODES; k++) { s.nodes[k * 2] += dx; s.nodes[k * 2 + 1] += dy; }
  }
};
export const render = (dt: number) => {
  if ((skip && !dirty && washed.startsWith(turn + "|")) || document.hidden) return;
  if (calmly.matches) dt = 0;
  const now = `${turn}|${S.table}|${geo.W}|${geo.H}`;
  if (now !== washed) { wash(paint, S.table ? 0 : geo.SKY); washed = now; }
  // 拖着一条鲨鱼走的时候放开：它要能游到别的格子上去
  paint.area = S.table && !drag ? cells : null;
  if (geo.W <= 800 && !S.table && !S.page && !tucked) {
    if (veilDirty && (!veilAt || performance.now() - veilAt > 200)) { veilDirty = false; readVeil(); }
    if (veilDirty) { dirty = true; invalidateScene(); }
    paint.veil = veil;
  } else paint.veil = null;
  if (geo.W) paint.render((tucked ? { ...pool, sharks: [] } : moving.size || hidden.size ? { ...pool, sharks: pool.sharks.filter(visible) } : pool) as unknown as World, dt);
};

// ---------- 鼠标 ----------
const at = (e: PointerEvent) => { const b = box.getBoundingClientRect(); return { x: e.clientX - b.left, y: e.clientY - b.top }; };
function hit(x: number, y: number) {
  let best = "", d = Infinity;
  for (const s of pool.sharks) if (visible(s)) for (let k = 0; k < SHARK_NODES; k += 2) {
    const q = Math.hypot(s.nodes[k * 2] - x, s.nodes[k * 2 + 1] - y) / (s.length * 0.15 + 6);
    if (q < 1 && q < d) { d = q; best = s.key; }
  }
  return best;
}
canvas.addEventListener("pointermove", (e) => {
  const p = at(e);
  if (drag) {
    drag.px = p.x; drag.py = p.y;
    if (!drag.moved && Math.hypot(p.x - drag.x, p.y - drag.y) > 5) {
      drag.moved = true;
      // 备选池里的鲨鱼不动，拖走的是它的分身，所以同一条能一直往上拖
      if (drag.zone === "tray") { const from = pool.get(drag.key)!, key = `${drag.id}|drag#`; pool.remove(key); const f = pool.add(key, from.kind, from.length, p.x, p.y); f.nodes.set(from.nodes); drag.key = key; }
    }
    if (!drag.moved) return;
    const f = pool.get(drag.key)!; f.want = 112;
    f.duty = { do: "hold", x: p.x + f.length * 0.4, y: p.y }; f.settled = 1;
    onDrag(over(p.x, p.y));
    return;
  }
  S.hover = S.page && !S.table ? "" : hit(p.x, p.y);
  canvas.style.cursor = S.hover ? (S.table ? "grab" : "pointer") : "";
});
canvas.addEventListener("pointerleave", () => { if (!drag) S.hover = ""; });
canvas.addEventListener("pointerdown", (e) => {
  if (!S.table) return;
  const p = at(e), s = slots.find((x) => x.key === hit(p.x, p.y));
  if (!s) return;
  drag = { key: s.key, id: s.id, model: s.model, lane: s.lane, zone: s.zone, ...p, px: p.x, py: p.y, moved: false };
  canvas.setPointerCapture(e.pointerId);
  canvas.style.cursor = "grabbing";
});
let onDrag = (_: { lane: Lane; zone: "team" | "spare" } | null) => {}, onTap = (_: Spot) => {}, onFull = (_: string) => {};
export const listenTable = (d: typeof onDrag, t: typeof onTap, f: typeof onFull) => { onDrag = d; onTap = t; onFull = f; };
/** 指着哪一类的哪个区。 */
function over(x: number, y: number) {
  const i = Math.floor((y - geo.TOP) / grid.h);
  if (i < 0 || i >= TABLE.length || y > grid.tray || x < geo.X0) return null;
  return { lane: TABLE[i], zone: x < grid.spare - 28 ? ("team" as const) : ("spare" as const) };
}
const drop = (e: PointerEvent) => {
  const p = at(e);
  if (!S.table) { if (e.type === "pointerup") { const id = hit(p.x, p.y); if (id) onPick(idOf(id)); } return; }
  if (!drag) return;
  const d = drag, to = e.type === "pointerup" && d.moved ? over(p.x, p.y) : null;
  drag = null; canvas.style.cursor = ""; onDrag(null);
  // 系统打断拖动（切走窗口、触控板手势）不是放手：回到原位，不能当成拖到空处、从分工里拿掉。
  if (e.type === "pointercancel") { if (d.zone === "tray" && d.moved) pool.remove(d.key); return void layout(); }
  if (!d.moved) return void onTap(slots.find((s) => s.key === d.key)!);
  const placed = move(d, to, to ? slots.filter((s) => s.lane === to.lane.id && s.zone === to.zone && s.key !== d.key && s.x - s.L * 0.5 < p.x).length : 0);
  if (d.zone === "tray") { const g = pool.get(d.key); pool.remove(d.key); const put = placed; if (g && put && to) { const key = `${put.who}|${put.model}#${to.lane.id}`; if (!pool.get(key)) { g.key = key; pool.sharks.push(g); } } }
  layout(); if (placed || !to && d.zone !== "tray") saveLanes();
};
canvas.addEventListener("pointerup", drop); canvas.addEventListener("pointercancel", drop);
/** 拿起一个成员放到别处：从原来的区拿掉，放不进去就放回原位。to 为空是放回无处，等于从分工里去掉。鲨鱼拖和窄窗口里拖条目共用。 */
export function move(d: { lane: string; zone: Spot["zone"]; id: string; model: string }, to: { lane: Lane; zone: "team" | "spare" } | null, i: number) {
  const from = TABLE.find((l) => l.id === d.lane);
  const source = from && d.zone !== "tray" ? from[d.zone] : undefined;
  const at = source?.findIndex(s => s.who === d.id && s.model === d.model) ?? -1;
  const kept = at < 0 ? undefined : source?.splice(at, 1)[0];
  if (!to) return;
  const put = add(to.lane, to.zone, d.id, d.zone === "tray" ? undefined : d.model, i);
  if (kept) {
    if (!put) source!.splice(at, 0, kept);
    else Object.assign(put, kept, { model: put.model });
  }
  return put;
}
/** 放进某一类。同一家再放一次就换它的另一个模型；满三个就放不进去。 */
export function add(l: Lane, zone: "team" | "spare", who: string, model?: string, i = l[zone].length) {
  const used = [...l.team, ...l.spare].filter((s) => s.who === who).map((s) => s.model), all = modelsOf(who), m = model !== undefined && !used.includes(model) ? model : all.length ? all.find((x) => !used.includes(x)) : used.length ? undefined : "";
  if (m === undefined) { onFull(t("{name} 的全部模型均已在「{lane}」中", { name: ai(who).name, lane: l.name })); return; }
  if (l[zone].length >= MOST) { onFull(zone === "team" ? t("「{lane}」最多配置 {n} 项，请先移除一项", { lane: l.name, n: MOST }) : t("备选最多配置 {n} 项，请先移除一项", { n: MOST })); return; }
  const put = slot(who, m || undefined);
  l[zone].splice(i, 0, put);
  return put;
}
export const amber = AMBER;

// ---------- 换水色 ----------
/**
 * 选定一种水：存下来，从点的地方漫开。已经预览着它的，颜色不再变，只从点的地方荡开一圈光；要是先退回旧的再漫一遍，看着像闪了一下。
 * 和换深浅主题（main.ts）是同一种过场。
 */
export function pickWater(water: Water, from = { x: innerWidth / 2, y: innerHeight / 3 }) {
  const already = seen(water), { x, y } = from;
  A.settings.water = water; void call("settings.set", { water }).catch(say);
  const flood = () => { peekWater(); paintWater(true); if (!S.page || S.table) render(0.016); };
  if (calmly.matches) return flood();
  const far = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
  if (already || !document.startViewTransition) {
    peekWater(); paintWater();
    const ring = document.createElement("i"); ring.className = "water-ring"; ring.style.left = `${x}px`; ring.style.top = `${y}px`; document.body.append(ring);
    void ring.animate([{ width: "0px", height: "0px", opacity: 0.9 }, { width: `${far * 2}px`, height: `${far * 2}px`, opacity: 0 }], { duration: 760, easing: "cubic-bezier(.22,1,.36,1)" }).finished.then(() => ring.remove(), () => ring.remove());
    return;
  }
  const pass = document.startViewTransition(flood);
  // 过场时窗口是一张截图，点不到东西：再按一下就收掉
  const press = () => pass.skipTransition();
  addEventListener("pointerdown", press, { once: true, capture: true });
  void pass.finished.finally(() => removeEventListener("pointerdown", press, true));
  pass.ready.then(() => document.documentElement.animate({ clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${far}px at ${x}px ${y}px)`] }, { duration: 700, easing: "cubic-bezier(.45,.05,.25,1)", pseudoElement: "::view-transition-new(root)" })).catch(() => {});
}
