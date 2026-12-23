// 动作说明：每一种运动单独演一遍，写清什么时候、怎么动。和池子里用的是同一套游法。
import { AsciiRenderer, type SharkLook } from "./ascii-sharks/renderer";
import type { World } from "./ascii-sharks/world";
import { t as tr } from "../../shared/i18n";
import { ai } from "./data";
import { Pool, enterLane, type Rect } from "./pool";
import { S } from "./state";
import { tint } from "./tint";
import { colorOf, drawFin, drawFish, drawFishGlyph, soak } from "./water";

interface Scene { name: string; when: string; how: string; cast: [id: string, size: number][]; loop: number; play: (t: number, a: Act, fresh: boolean) => void }
interface Act { r: Rect; w: number; h: number; key: (id: string) => string; shark: (id: string) => NonNullable<ReturnType<Pool["get"]>>; look: (id: string, alpha: number, amount?: number) => void; once: (t: number, at: number, fn: () => void) => void; fin: (on: boolean) => void }

const LAP = (a: Act, y = 0.5) => ({ do: "lap" as const, rect: { x0: a.r.x0 + 14, x1: a.r.x1 - 14, y0: a.r.y0 + a.h * (y - 0.2), y1: a.r.y0 + a.h * (y + 0.2) }, pace: 78 });
const at = (a: Act, x: number, y: number, more = {}) => ({ do: "hold" as const, x: a.r.x0 + a.w * x, y: a.r.y0 + a.h * y, ...more });
/** 用到才算：换了语言要跟着变。 */
const scenes = (): Scene[] => [
  { name: tr("没参与"), when: tr("本轮未派发任务"), how: tr("沿池底缓游，颜色变暗"), cast: [["grok", 110], ["kimi", 96]], loop: 8,
    play: (_, a) => { a.shark("grok").duty = { ...LAP(a, 0.78), pace: 15 }; a.shark("kimi").duty = { ...LAP(a, 0.8), pace: 13 }; a.look("grok", 0.5); a.look("kimi", 0.5); } },
  { name: tr("思考中"), when: tr("总控正在阅读消息"), how: tr("在中层往返游动，不进食小鱼"), cast: [["claude", 130]], loop: 12,
    play: (_, a) => { a.shark("claude").duty = { ...LAP(a), pace: 30 }; } },
  { name: tr("派发任务"), when: tr("总控派发任务"), how: tr("总控放出鱼群并转为对方颜色；鱼群抵达后对方亮起上浮"), cast: [["claude", 120], ["codex", 100]], loop: 9,
    play: (t, a) => { a.shark("claude").duty = { ...LAP(a, 0.34), pace: 34 }; a.shark("codex").duty = t < 1 || t > 8 ? at(a, 0.6, 0.88, { still: true }) : t < 3.6 ? at(a, 0.6, 0.86, { face: -0.35 }) : LAP(a, 0.68); a.look("codex", t < 1 || t > 8 ? 0.5 : t < 3.6 ? 0.8 : 1); a.once(t, 1.2, () => a.shark("claude") && SEND(a, "claude", "codex", tr("编写卡片与接口"))); } },
  { name: tr("正在做"), when: tr("正在执行任务"), how: tr("在所在水层往返游动，每完成一步即吞食小鱼并闪亮"), cast: [["codex", 140]], loop: 2.1,
    play: (t, a) => { a.shark("codex").duty = LAP(a); a.once(t, 0.2, () => FEED(a, "codex")); } },
  { name: tr("待确认"), when: tr("等待确认或选择方案"), how: tr("上浮至水面停驻并露出背鳍；琥珀色仅用于此状态，其余照常游动"), cast: [["opencode", 136]], loop: 8,
    play: (t, a) => { const up = t > 2 && t < 7; a.shark("opencode").duty = up ? at(a, 0.72, 0.2) : LAP(a, 0.62); a.fin(t > 3.2 && t < 7); } },
  { name: tr("交回结果"), when: tr("子任务已完成"), how: tr("游向总控，将结果化作鱼群交回"), cast: [["claude", 120], ["gemini", 110]], loop: 9,
    play: (t, a) => { a.shark("claude").duty = { ...LAP(a, 0.34), pace: 30 }; a.shark("gemini").duty = t < 1.5 ? LAP(a, 0.72) : t < 5 ? at(a, 0.55, 0.56, { face: -0.5 }) : at(a, 0.92, 0.76, { still: true }); a.once(t, 3, () => SEND(a, "gemini", "claude", tr("横滑的七列最常见"))); } },
  { name: tr("已交回"), when: tr("交回结果，等待本轮结束"), how: tr("停驻在所在水层右侧；本轮全部完成后一同沉底"), cast: [["gemini", 140]], loop: 8,
    play: (t, a) => { a.shark("gemini").duty = t < 6.2 ? at(a, 0.92, 0.5, { still: true }) : at(a, 0.66, 0.88, { still: true }); a.look("gemini", t < 6.2 ? 1 : 0.5); } },
  { name: tr("已停止"), when: tr("发生错误或手动停止"), how: tr("头部朝下，颜色减半并缓缓下沉"), cast: [["qwen", 130]], loop: 8,
    play: (t, a) => { a.shark("qwen").duty = t < 2 ? LAP(a, 0.4) : at(a, 0.5, Math.min(0.84, 0.5 + (t - 2) * 0.07), { face: 1.15, still: true }); a.look("qwen", t < 2 ? 1 : 0.42, t < 2 ? 0.1 : 0); } },
  { name: tr("单独"), when: tr("仅由单个 AI 处理，不派发任务"), how: tr("体型放大并全池游动；其余隐没于池底"), cast: [["codex", 176], ["grok", 64], ["kimi", 60]], loop: 2.4,
    play: (t, a) => { a.shark("codex").duty = { ...LAP(a, 0.46), pace: 86 }; a.shark("grok").duty = at(a, 0.3, 0.92, { still: true }); a.shark("kimi").duty = at(a, 0.9, 0.92, { still: true }); a.look("grok", 0.22); a.look("kimi", 0.22); a.once(t, 0.3, () => FEED(a, "codex")); } },
];
const SEND = (a: Act, from: string, to: string, label: string) => stage?.pool.send(a.key(from), a.key(to), label);
const FEED = (a: Act, id: string) => { const st = stage; st?.pool.feed(a.key(id), colorOf(id), () => { st.pulse.set(a.key(id), 0); const k = a.key(id); st.eaten.set(k, ((st.eaten.get(k) ?? 0) % 10) + 1); }); };

interface Stage { pool: Pool; paint: AsciiRenderer; pulse: Map<string, number>; eaten: Map<string, number>; acts: Act[]; clock: number; last: number[]; staticReady: boolean }
let stage: Stage | null = null;

let SCENES: Scene[] = [];
export function openMotion(host: HTMLElement) {
  SCENES = scenes();
  host.innerHTML = `<header><h2>${tr("动作说明")}</h2><p>${tr("水面待确认，中层正在做，右侧已交回，池底没参与")}</p><button class="btn" type="button" data-act="motion">${tr("关闭")}</button></header><div class="tanks"><canvas></canvas>${SCENES.map((s, i) => `<article data-i="${i}"><div class="tank"><canvas class="fin1" hidden></canvas></div><h3>${s.name}<small>${s.when}</small></h3><p>${s.how}</p></article>`).join("")}</div>`;
  const grid = host.querySelector<HTMLElement>(".tanks")!, canvas = grid.querySelector("canvas")!;
  const pool = new Pool(), paint = new AsciiRenderer(canvas);
  soak(paint);
  paint.setFontFamily('"SF Mono", ui-monospace, Menlo, monospace');
  paint.setTheme(S.night ? "dark" : "light");
  const W = grid.clientWidth, H = grid.scrollHeight;
  canvas.style.height = `${H}px`;
  paint.resize(W, H, Math.min(2, devicePixelRatio), 4);
  const o = grid.getBoundingClientRect();
  const st: Stage = (stage = { pool, paint, pulse: new Map(), eaten: new Map(), acts: [], clock: 0, last: [], staticReady: false });
  SCENES.forEach((s, i) => {
    const el = grid.querySelector<HTMLElement>(`[data-i="${i}"] .tank`)!, b = el.getBoundingClientRect(), fin = el.querySelector<HTMLCanvasElement>(".fin1")!;
    const r = { x0: b.left - o.left, x1: b.right - o.left, y0: b.top - o.top, y1: b.bottom - o.top };
    const key = (id: string) => `${id}#${i}`;
    for (const [id, size] of s.cast) pool.add(key(id), ai(id).kind, size, r.x0 + b.width * 0.6, r.y0 + b.height * 0.7);
    drawFin(fin, colorOf("opencode"));
    st.acts.push({ r, w: b.width, h: b.height, key, shark: (id) => pool.get(key(id))!, look: (id, alpha, amount = 0) => { const k = paint.looks.get(pool.get(key(id))!.id); if (k) { k.alpha += (alpha - k.alpha) * 0.08; k.amount = amount; } }, once: (t, when, fn) => { if (st.last[i] < when && t >= when) fn(); }, fin: (on) => { fin.hidden = !on; } });
    for (const [id] of s.cast) { const c = colorOf(id), skin = [1, 3, 5].map((n) => parseInt(c.slice(n, n + 2), 16)) as [number, number, number]; paint.looks.set(pool.get(key(id))!.id, { alpha: 1, glow: skin.map((v) => v + (255 - v) * 0.7) as [number, number, number], amount: 0.15, pulse: -1, skin } satisfies SharkLook); }
  });
  paint.over = (g) => {
    drawFish(g, pool, W);
    g.font = '700 9px "SF Mono", ui-monospace, Menlo, monospace'; g.textAlign = "left"; g.textBaseline = "middle";
    for (const [k, n] of st.eaten) { const a = st.acts[Number(k.split("#")[1])]; for (let i = 0; i < n; i++) drawFishGlyph(g, a.r.x0 + 14 + i * 22, a.r.y1 - 12, 1, colorOf(k.split("#")[0]), 0.52, 0.76); }
    // 缸外面不是水：整张盖住，只挖出九个圆角的缸
    g.fillStyle = tint.bg; g.beginPath(); g.rect(-1, -1, W + 2, H + 2);
    for (const a of st.acts) g.roundRect(a.r.x0, a.r.y0, a.w, a.h, 20);
    g.fill("evenodd");
  };
}
export const closeMotion = () => { stage = null; };
export function stepMotion(dt: number, reduced = false) {
  const st = stage;
  if (!st) return;
  if (reduced) {
    // 减少动态效果时每帧重画同一个首帧，动作切换或主题变化仍能立即更新画面。
    if (!st.staticReady) {
      st.clock = 0;
      SCENES.forEach((s, i) => {
        s.play(0, st.acts[i], true);
        for (const [id] of s.cast) enterLane(st.acts[i].shark(id), true);
        st.last[i] = 0;
      });
      st.pulse.clear();
      st.staticReady = true;
    }
    st.paint.render(st.pool as unknown as World, 0);
    return;
  }
  st.staticReady = false;
  st.clock += dt;
  SCENES.forEach((s, i) => { const t = st.clock % s.loop; if (st.last[i] === undefined || t < st.last[i]) st.last[i] = -1; s.play(t, st.acts[i], false); st.last[i] = t; });
  const n = Math.max(1, Math.ceil(dt * 90));
  for (let i = 0; i < n; i++) st.pool.step(dt / n);
  for (const [k, v] of st.pulse) { const s = st.pool.get(k), l = s && st.paint.looks.get(s.id); if (l) l.pulse = v > 1.15 ? -1 : v; v > 1.15 ? st.pulse.delete(k) : st.pulse.set(k, v + dt * 1.5); }
  st.paint.render(st.pool as unknown as World, dt || 0.016);
}
