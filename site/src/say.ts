// 「说一句」：一句话用格子印成大字，往下滚，字散开、沉下去、聚成几条鲨鱼，每条带走一件活。
// 鲨鱼那一头的格子是从软件的真画法里采来的，聚拢以后换成会游的那一套，看不出接缝。
import { calm, isNight, onChange } from "./prefs";
import { t } from "./i18n";
import { colorOf, logo, vendor } from "./vendors";
import { clamp, ease, fitCanvas, hash, lerp, pin } from "./scrub";
import { Tank } from "./tank";
import { plate, TONES } from "./scene";

interface Job { who: string; text: string }
const PRESETS: { say: string; jobs: Job[] }[] = [
  { say: "把首页改成能看七天的天气卡片", jobs: [
    { who: "antigravity", text: "写卡片组件和样式" }, { who: "codex", text: "接七天的数据，补测试" },
    { who: "opencode", text: "把界面文字统一一遍" }, { who: "grok", text: "挑一挑卡片的设计" } ] },
  { say: "查一下接口为什么偶尔超时", jobs: [
    { who: "claude", text: "读代码，找超时从哪来" }, { who: "antigravity", text: "查接口文档和限额" },
    { who: "codex", text: "补上重试，再跑测试" }, { who: "grok", text: "挑毛病" } ] },
  { say: "给这套壁纸做个会动的网页", jobs: [
    { who: "claude", text: "设计页面和整理文案" }, { who: "codex", text: "编写鱼群游动的动画" },
    { who: "antigravity", text: "调整手机上的留白" }, { who: "grok", text: "检查深色模式的对比度" } ] },
];
const GENERIC: Job[] = [
  { who: "claude", text: "把这句话拆成几步" }, { who: "antigravity", text: "查需要的资料" },
  { who: "codex", text: "动手改" }, { who: "grok", text: "做完挑一遍毛病" },
];
const CAST = ["claude", "codex", "antigravity", "grok", "opencode"];

/** 折行：中文按字、英文按词；先找最大的字号，再把几行匀得一样宽。 */
function wrap(g: CanvasRenderingContext2D, text: string, font: (px: number) => string, W: number, H: number, most: number) {
  const words = text.match(/[\u3000-\u9fff\uff00-\uffef][，。、！？：；）」』]*|[^\s\u3000-\u9fff\uff00-\uffef]+|\s+/g) ?? [text];
  const lay = (width: number) => {
    const lines: string[] = []; let row = "";
    for (const w of words) { if (row && g.measureText((row + w).trimEnd()).width > width) { lines.push(row.trimEnd()); row = w.trimStart(); } else row += w; }
    if (row.trim()) lines.push(row.trimEnd());
    return lines;
  };
  for (let px = most; px > 18; px -= 4) {
    g.font = font(px);
    if (words.some((w) => g.measureText(w.trim()).width > W)) continue;
    const lines = lay(W); if (lines.length * px * 1.2 > H) continue;
    let lo = W / 3, hi = W; for (let i = 0; i < 10; i++) { const mid = (lo + hi) / 2; if (lay(mid).length > lines.length || words.some((w) => g.measureText(w.trim()).width > mid)) lo = mid; else hi = mid; }
    return { px, lines: lay(hi) };
  }
  g.font = font(20); return { px: 20, lines: lay(W).slice(0, 8) };
}

export function initSay() {
  const track = document.querySelector<HTMLElement>("#try")!, stage = track.querySelector<HTMLElement>(".say-stage")!;
  const copy = track.querySelector<HTMLElement>(".say-copy")!, form = track.querySelector<HTMLFormElement>("#box")!, input = track.querySelector<HTMLInputElement>("#say")!;
  const list = track.querySelector<HTMLOListElement>("#split")!, picks = track.querySelector<HTMLElement>("#picks")!, line = track.querySelector<HTMLElement>("#said-line")!;
  const modes = [...track.querySelectorAll<HTMLButtonElement>("[data-pick]")];
  const grains = track.querySelector<HTMLCanvasElement>("#grains")!, tank = new Tank(track.querySelector<HTMLCanvasElement>("#sea")!), probe = new Tank(document.createElement("canvas"));
  for (const id of CAST) { tank.put(id, vendor(id).kind); probe.put(id, vendor(id).kind); }

  let which = 0, own = "", alone = false, W = 0, H = 0, cell = 5, count = 0;
  let ax = new Float32Array(0), ay = ax, bx = ax, by = ax, wait = ax, tone = new Uint8Array(0), to = tone, lane = tone, keep = tone;
  const text = () => own || t(PRESETS[which]!.say);
  const jobs = (): Job[] => alone ? [{ who: "codex", text: text() }] : own ? GENERIC : PRESETS[which]!.jobs;
  const hue = (id: string) => colorOf(vendor(id), isNight());

  /** 第 i 条鲨鱼最后停在哪。 */
  const seat = (i: number, n: number) => {
    const small = W < 700;
    if (n === 1) return { x: small ? W * 0.9 : W * 0.6, y: H * (small ? 0.36 : 0.46), length: small ? W * 0.78 : W * 0.44 };
    return small ? { x: W * 0.5, y: H * (0.24 + i * 0.145), length: W * 0.5 }
      : { x: W * (0.47 + [0, 0.075, 0.02, 0.095][i]!), y: H * (0.22 + i * 0.148), length: Math.min(W * 0.26, H * 0.44) };
  };

  const g = fitCanvas(grains, stage, (w, h) => { W = w; H = h; cell = w < 700 ? 3 : Math.max(4, Math.round(w / 288)); tank.resize(w, h, cell); probe.resize(w, h, cell, 1); build(); });

  function build() {
    if (!W) return;
    tank.theme(); probe.theme();
    const J = jobs(), cols = Math.ceil(W / cell), rows = Math.ceil(H / cell);
    // 起点：把字缩印到一格一个像素，墨多的格子就亮
    const off = document.createElement("canvas"); off.width = cols; off.height = rows;
    const o = off.getContext("2d", { willReadFrequently: true })!;
    o.setTransform(1 / cell, 0, 0, 1 / cell, 0, 0); o.fillStyle = "#fff"; o.textAlign = "center"; o.textBaseline = "middle";
    const font = (px: number) => `600 ${px}px ShoalSerif, "Songti SC", serif`, small = W < 700;
    const { px, lines } = wrap(o, text(), font, W * (small ? 0.88 : 0.86), H * (small ? 0.42 : 0.46), small ? 58 : Math.round(W * 0.08));
    o.font = font(px); const top = H * (small ? 0.42 : 0.5) - ((lines.length - 1) * px * 1.18) / 2;
    lines.forEach((l, i) => o.fillText(l, W / 2, top + i * px * 1.18));
    const ink = o.getImageData(0, 0, cols, rows).data, from: number[][] = J.map(() => []), order: [number, number, number][] = [];
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) { const a = ink[(j * cols + i) * 4 + 3]!; if (a > 70) order.push([Math.round((j * cell - top) / (px * 1.18)) * 1e4 + i, j * cols + i, a]); }
    order.sort((a, b) => a[0] - b[0]);
    order.forEach(([, p], n) => from[Math.min(J.length - 1, Math.floor((n / order.length) * J.length))]!.push(p));
    const heavy = new Map(order.map(([, p, a]) => [p, a]));
    // 终点：真的鲨鱼先在看不见的画布上画一遍，再一格一格采下来
    const goal: number[][] = J.map(() => []), lum = new Map<number, number>();
    CAST.forEach((id) => probe.pose(id, hue(id), { x: 0, y: 0, length: 50, alpha: 0 }, 0));
    J.forEach((j, i) => {
      CAST.forEach((id) => probe.pose(id, hue(id), { x: 0, y: 0, length: 50, alpha: 0 }, 0));
      probe.pose(j.who, hue(j.who), { ...seat(i, J.length), swim: 0.6 }, 0); probe.draw(0, 0.001);
      const s = document.createElement("canvas"); s.width = cols; s.height = rows; const sg = s.getContext("2d", { willReadFrequently: true })!;
      sg.drawImage(probe.canvas, 0, 0, cols * cell, rows * cell, 0, 0, cols, rows);
      const d = sg.getImageData(0, 0, cols, rows).data, c = seat(i, J.length), y0 = Math.max(0, Math.floor((c.y - c.length * 0.4) / cell)), y1 = Math.min(rows, Math.ceil((c.y + c.length * 0.4) / cell)), x0 = Math.max(0, Math.floor((c.x - c.length * 1.1) / cell)), x1 = Math.min(cols, Math.ceil((c.x + c.length * 0.08) / cell));
      const bg = [d[(y0 * cols + x0) * 4]!, d[(y0 * cols + x0) * 4 + 1]!, d[(y0 * cols + x0) * 4 + 2]!, d[(y0 * cols + x0) * 4 + 3]!];
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const q = (y * cols + x) * 4, k = Math.abs(d[q]! - bg[0]!) + Math.abs(d[q + 1]! - bg[1]!) + Math.abs(d[q + 2]! - bg[2]!) + Math.abs(d[q + 3]! - bg[3]!); if (k > 110) { goal[i]!.push(y * cols + x); lum.set(y * cols + x, Math.min(1, k / 620)); } }
    });
    count = J.reduce((n, _, i) => n + Math.max(from[i]!.length, goal[i]!.length), 0);
    ax = new Float32Array(count); ay = new Float32Array(count); bx = new Float32Array(count); by = new Float32Array(count); wait = new Float32Array(count); tone = new Uint8Array(count); to = new Uint8Array(count); lane = new Uint8Array(count); keep = new Uint8Array(count);
    let n = 0;
    J.forEach((_, i) => {
      const S = from[i]!, G = goal[i]!, m = Math.max(S.length, G.length), step = 7919;
      for (let k = 0; k < m; k++, n++) {
        const s = S[k % Math.max(1, S.length)] ?? 0, e = G.length ? G[(k * step) % G.length]! : s;
        ax[n] = (s % cols) * cell; ay[n] = Math.floor(s / cols) * cell; bx[n] = (e % cols) * cell; by[n] = Math.floor(e / cols) * cell;
        wait[n] = (ax[n]! / W) * 0.2 + i * 0.05 + hash(n) * 0.16;
        tone[n] = Math.min(TONES - 1, 5 + Math.floor(((heavy.get(s) ?? 120) / 255) * 6)); to[n] = Math.min(TONES - 1, 2 + Math.floor((lum.get(e) ?? 0.5) * 9.9));
        lane[n] = i; keep[n] = k < G.length ? 1 : 0;
        if (k >= S.length) tone[n] = 0; // 字不够用时补的格子，上路以后才亮
      }
    });
    rows0(J); say.wake();
  }

  const rows0 = (J: Job[]) => {
    line.textContent = t("「{say}」", { say: text() });
    list.replaceChildren(...J.map((j, i) => {
      const li = document.createElement("li"), v = vendor(j.who), c = seat(i, J.length);
      li.innerHTML = `<b>${logo(v, 18)}<span></span></b><span class="job"></span>`; li.querySelector("b span")!.textContent = t(v.name); li.querySelector(".job")!.textContent = own || alone ? (alone ? text() : t(j.text)) : t(j.text);
      li.style.left = `${W < 700 && J.length === 1 ? W * 0.12 : c.x + (W < 700 ? 14 : 34)}px`; li.style.top = `${W < 700 && J.length === 1 ? c.y + c.length * 0.32 : c.y}px`;
      li.classList.toggle("under", W < 700 && J.length === 1);
      return li;
    }));
  };

  const say = pin(track, 1, (p, time, dt) => {
    if (!W) return;
    const J = jobs(), go = clamp((p - 0.1) / 0.52), live = ease(0.63, 0.72, p), quiet = calm();
    g.clearRect(0, 0, W, H);
    if (live < 1) {
      const d = Math.min(2, devicePixelRatio || 1), size = Math.max(4, Math.round(cell * d)), paper = isNight() ? "#08090b" : "#f8fafc";
      const base = plate(isNight() ? "#f0f3f6" : "#0d1014", paper, size), tint = J.map((j) => plate(hue(j.who), paper, size));
      g.globalAlpha = 1 - live;
      for (let n = 0; n < count; n++) {
        const k = clamp((go * 1.42 - wait[n]!) / 0.95), e = k * k * (3 - 2 * k), dropped = !keep[n] && e > 0.5; if (dropped && e > 0.96) continue;
        if (!tone[n] && k < 0.06) continue;
        // 先往下沉，再被水流带到自己那一条里
        const arc = Math.sin(Math.PI * k), w = hash(n + 9) - 0.5;
        const x = lerp(ax[n]!, bx[n]!, e) + arc * (w * W * 0.16 + Math.sin(time * 1.3 + n * 0.02 + k * 5) * 16), y = lerp(ay[n]!, by[n]!, Math.pow(e, 0.82)) + arc * (H * 0.1 + w * H * 0.24);
        const still = k <= 0 || k >= 1, X = still ? x : Math.round((x * d) / 2) * 2 / d, Y = still ? y : Math.round((y * d) / 2) * 2 / d;
        const v = Math.round(lerp(tone[n]! || 3, to[n]!, e)) - (dropped ? Math.floor((e - 0.5) * 16) : 0); if (v < 0) continue;
        g.drawImage(e > 0.38 + w * 0.3 ? tint[lane[n]!]! : base, Math.min(TONES - 1, v) * size, ((n * 7) & 3) * size, size, size, X, Y, cell, cell);
      }
      g.globalAlpha = 1;
    }
    const swim = Math.max(0, p - 0.7) * 0.9, drift = quiet ? 0 : time;
    for (const id of CAST) {
      const i = J.findIndex((j) => j.who === id);
      if (i < 0 || live <= 0) { tank.pose(id, hue(id), { x: 0, y: 0, length: 50, alpha: 0 }, 0); continue; }
      const c = seat(i, J.length), calmIn = ease(0.66, 0.8, p);
      tank.pose(id, hue(id), { ...c, x: c.x + Math.sin(drift * 0.6 + i) * 7 * calmIn, y: c.y + Math.sin(drift * 0.8 + i * 2) * 4 * calmIn, alpha: live, swim: lerp(0.6, 1, calmIn) }, drift * calmIn + swim);
    }
    tank.canvas.style.opacity = String(live); tank.draw(time, dt);
    copy.style.opacity = String(1 - ease(0.06, 0.2, p)); line.style.opacity = String(ease(0.6, 0.74, p));
    [...list.children].forEach((li, i) => { const k = ease(0.68 + i * 0.04, 0.8 + i * 0.04, p); (li as HTMLElement).style.setProperty("--in", String(k)); });
  });

  // ---------- 换一句 ----------
  let play = 0;
  const halt = () => { cancelAnimationFrame(play); play = 0; };
  for (const e of ["wheel", "touchstart", "keydown"]) addEventListener(e, halt, { passive: true });
  /** 按下发送：回到大字，再自己沉一遍；手一碰滚轮就交还给人。 */
  const run = () => {
    halt(); build();
    if (calm()) return;
    say.go(0.02, false); const t0 = performance.now();
    const step = (now: number) => { const k = clamp((now - t0 - 500) / 3600); say.go(lerp(0.02, 0.9, k * k * (3 - 2 * k)), false); if (k < 1) play = requestAnimationFrame(step); };
    play = requestAnimationFrame(step);
  };
  const chips = () => {
    picks.replaceChildren(...PRESETS.map((p, i) => {
      const b = document.createElement("button"); b.type = "button"; b.textContent = t(p.say); b.setAttribute("aria-pressed", String(!own && i === which));
      b.addEventListener("click", () => { which = i; own = ""; input.value = ""; chips(); run(); }); return b;
    }));
    for (const b of modes) b.setAttribute("aria-pressed", String((b.dataset.pick === "solo") === alone));
  };
  form.addEventListener("submit", (e) => { e.preventDefault(); const v = input.value.trim().slice(0, 60); if (!v) { input.focus(); return; } own = v; input.blur(); chips(); run(); });
  for (const b of modes) b.addEventListener("click", () => { alone = b.dataset.pick === "solo"; chips(); run(); });
  chips(); onChange(() => { chips(); build(); });
  void document.fonts.load('600 40px ShoalSerif', "把首页改").then(build);
}
