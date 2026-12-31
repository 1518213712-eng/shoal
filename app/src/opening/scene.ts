import { t } from "../../../shared/i18n";
import { enterLane } from "../pool";
import { S } from "../state";
import { tint } from "../tint";
import { colorOf, geo, narrow, paint, pool } from "../water";
import { inside } from "../water-scroll";

const clamp = (n: number) => Math.max(0, Math.min(1, n));
function smooth(n: number) {
  const u = clamp(n);
  return u * u * (3 - 2 * u);
}

// 离屏一像素对应一格，直接用字体栅格化的覆盖率，保留衬线细笔画。
function sample(word: string, font: boolean) {
  const w = 176, h = 64;
  const mask = new OffscreenCanvas(w, h);
  const g = mask.getContext("2d", { willReadFrequently: true })!;
  const size = word === "Shoal" && !font ? 44 : 37;
  g.font = `600 ${size}px ${font ? '"Shark Serif", ' : ''}"Songti SC", Georgia, serif`;
  g.textRendering = "geometricPrecision";
  g.fillText(word, 4, 50);
  const data = g.getImageData(0, 0, w, h).data;
  let left = w, right = 0, top = h, bottom = 0;
  let seed = 29;
  const rand = () => ((seed = Math.imul(seed, 16807) >>> 0) / 4294967296);
  const points = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (data[(y * w + x) * 4 + 3] < 90) continue;
    left = Math.min(left, x); right = Math.max(right, x);
    top = Math.min(top, y); bottom = Math.max(bottom, y);
    const group = Math.floor(rand() * 3);
    points.push({ x, y, group, r: rand(), spread: rand() - .5, phase: rand() * 6.28 });
  }
  mask.width = mask.height = 0;
  const cell = 1 / (bottom - top + 1);
  for (const p of points) {
    p.x = (p.x - left + .5) * cell;
    p.y = (p.y - top + .5) * cell;
  }
  return { points, ratio: (right - left + 1) * cell, cell, word, font };
}

function targets() {
  if (narrow() || !S.pool || geo.PL >= geo.W) return [];
  // 首批任务可能晚于池子布局到达。趁界面还没露出来，让仍在池底的鱼进入自己的泳道。
  for (const s of pool.sharks) {
    if (s.duty.do === "hold" && Math.hypot(s.nodes[0] - s.duty.x, s.nodes[1] - s.duty.y) > s.length) enterLane(s, false);
  }
  // 固定分配，保留活的脊椎坐标，避免游动中途整群改道。
  return pool.sharks.filter(s => s.duty.do === "drift" || inside(s.nodes[1], s.length * .17))
    .sort((a, b) => a.nodes[1] - b.nodes[1])
    .map(s => ({ nodes: s.nodes, color: colorOf(s.key) }));
}

export function scene(canvas: HTMLCanvasElement) {
  const g = canvas.getContext("2d")!;
  let glyph: ReturnType<typeof sample> | undefined;
  let fishes: ReturnType<typeof targets> | undefined;
  let water: CanvasGradient, last = "";
  function prepare(font: boolean) {
    const word = t("群游");
    if (glyph?.word !== word || glyph.font !== font) glyph = sample(word, font);
    return glyph;
  }
  function draw(ms: number, exit: number, font: boolean, short: boolean) {
    const w = innerWidth, h = innerHeight;
    const key = w + "/" + h + tint.bg;
    if (last !== key) {
      last = key;
      fishes = undefined;
      canvas.width = w;
      canvas.height = h;
      water = g.createLinearGradient(0, h * .4, 0, h);
      water.addColorStop(0, tint.mid + "45");
      water.addColorStop(.38, tint.deep);
      water.addColorStop(1, tint.bg);
    }
    const cw = paint.cellWidth, ch = paint.cellHeight;
    const rise = 1 - clamp(1 - ms / 250) ** 3;
    const edge = (smooth(exit / (short ? 460 : 535)) * 1.12 - .06) * h;
    const time = ms * .001;
    g.fillStyle = tint.bg;
    g.fillRect(0, 0, w, h);
    {
      if (ms === 0) return;
      const level = Math.round(h * (1 - .6 * rise));
      // 同一高度的格子连成一段，渐变和裁切都只画一次。
      let left = 0, y = 0, cut = 0;
      for (let end = 0; end < w + cw; end += cw) {
        const wave = 10 * Math.sin(end * .012 + time * 2) + 5 * Math.sin(end * .029 - time * 3);
        const nextY = Math.round((level + wave * rise) / ch) * ch;
        const nextCut = Math.max(0, Math.round((edge + wave * 1.5) / ch) * ch);
        if (end < w && nextY === y && nextCut === cut) continue;
        const line = Math.max(cut, y);
        if (cut > 0) g.clearRect(left, 0, end - left, cut);
        if (line < h) {
          g.fillStyle = water;
          g.fillRect(left, line, end - left, h - line);
          g.fillStyle = tint.lit;
          for (let x = left; x < end; x += cw) {
            g.globalAlpha = (.68 + .29 * Math.sin(x * .064 + time * 4)) * rise;
            g.fillRect(x, line, cw - 1, 3);
            if (cut > 0 && cut < y) g.fillRect(x, cut, cw - 1, 3);
            const glint = .5 + .5 * Math.sin(x * .047 + 3 * Math.sin(.013 * x) - time * 2.5);
            g.globalAlpha *= .48 * glint;
            g.fillRect(x, line + ch * (1 + Math.floor(3 * glint)), cw - 1, 2);
            g.globalAlpha *= .6;
            g.fillRect(x, line + ch * (9 + Math.floor(7 * Math.sin(x * 17.13))), cw - 1, 2);
          }
          g.globalAlpha = 1;
        }
        left = end; y = nextY; cut = nextCut;
      }
      if (ms < 150) return;
    }
    if (!glyph) return;
    // 前 100 毫秒还在同一条队形里，字体这时到达也不会让格子改道。
    const title = prepare(font);
    const size = Math.min(h * .33, w * .77 / title.ratio);
    const pitch = size * title.cell;
    if (exit >= 0) fishes ??= targets();
    let i = 0;
    for (const p of title.points) {
      const { group, r, spread, phase } = p;
      let x = w * .11 + size * p.x, y = h * .18 + size * p.y;
      const u = clamp((ms - 150 - group * 64 - r * 215) / 457);
      if (u === 0) continue;
      let alpha = 1, side = pitch * .83;
      if (u < 1) {
        // 三股有宽度的水流。游近字面时再从队形里各自散开。
        const a = 1 - (1 - u) ** 1.55;
        const split = smooth((a - .4) / .6);
        const bend = Math.sin(a * Math.PI);
        const sx = group === 1 ? 1.06 - .65 * a : group === 0 ? -.06 + .42 * a : .68 - .37 * a;
        const sy = group === 1 ? .66 - .28 * a : group === 0 ? .32 + .08 * a : 1.06 - .7 * a;
        x = x * split + w * (sx + (group === 2 ? -.21 : .05) * bend + spread * .1) * (1 - split);
        y = y * split + h * (sy + .13 * Math.sin(a * 6 + group * 2) * bend + spread * .105 +
          .025 * Math.sin(phase + a * 11)) * (1 - split);
        alpha = .56 + .4 * r + .44 * split;
        side *= .55 + .45 * split;
      }
      y += 2.6 * Math.sin(x * .014 - time * 3);
      const light = smooth((ms - 915 - p.x / title.ratio * 290 + spread * 65) / 145);
      let color = S.night ? tint.mid : tint.accent;
      if (light > r) color = tint.lit;
      else if (r > .72) color = S.night ? tint.accent : tint.mid;
      if (exit >= 0) {
        // 按字面的高度分流，右边先出发，尾部跟着同一条弧线收拢。
        const delay = 95 * r + 85 * (1 - p.x / title.ratio) + 52 * p.y;
        const v = clamp((exit - delay * (short ? .34 : 1)) / 418);
        const a = smooth(v), arc = Math.sin(a * Math.PI);
        const fish = fishes?.[Math.floor(i++ * fishes.length / title.points.length)];
        const node = 2 * Math.floor((.12 + .68 * r) * ((fish?.nodes.length ?? 0) / 2));
        const tx = fish ? fish.nodes[node] : x + (.25 + spread * .65) * w;
        const ty = fish ? fish.nodes[node + 1] : h * (.78 + r * .35);
        x += (tx - x) * a + arc * spread * w * .09;
        const bend = fish ? .13 * Math.sin(ty * .023 + 1.9 * a) : (group - 1) * .16;
        y += (ty - y) * a + arc * h * (bend + .06 * spread + .02 * Math.sin(phase + 9 * v));
        if (fish && a > .17 + r * .38) color = fish.color;
        side += (cw - 1 - side) * a;
        alpha = 1 - smooth(fish ? (v - .76) / .24 : (v - .22) / .78);
      }
      g.globalAlpha = Math.min(1, alpha);
      g.fillStyle = color;
      g.fillRect(Math.round(x - side / 2), Math.round(y - side / 2), Math.round(side), Math.round(side));
    }
    g.globalAlpha = 1;
  }
  return { prepare, draw };
}
