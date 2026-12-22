// 「潮水退了，还会回来」：一夜的额度画成一张潮汐图。水面多高，就是正在干活的那位还剩多少。
import { isNight, onChange } from "./prefs";
import { t } from "./i18n";
import { colorOf, vendor } from "./vendors";
import { clamp, ease, fitCanvas, hash, lerp, pin } from "./scrub";
import { Tank } from "./tank";
import { plate, TONES } from "./scene";

const HOURS = 10, START = 21;
/** 从几点到几点、谁在做、水位从多少到多少。still：没有人在做。 */
const NIGHT: { a: number; b: number; who: string; from: number; to: number; still?: "off" | "wait" }[] = [
  { a: 0, b: 2.6, who: "antigravity", from: 0.66, to: 0 },
  { a: 2.6, b: 2.85, who: "codex", from: 0, to: 0.92 },
  { a: 2.85, b: 5, who: "codex", from: 0.92, to: 0.46 },
  { a: 5, b: 5.5, who: "codex", from: 0.46, to: 0.46, still: "off" },
  { a: 5.5, b: 7.2, who: "codex", from: 0.46, to: 0 },
  { a: 7.2, b: 8, who: "codex", from: 0, to: 0, still: "wait" },
  { a: 8, b: 8.3, who: "codex", from: 0, to: 1 },
  { a: 8.3, b: HOURS, who: "codex", from: 1, to: 0.6 },
];
const TALES: { at: number; name: string; say: string }[] = [
  { at: 0, name: "开始执行", say: "按分工设置，由 Antigravity 执行。" },
  { at: 2.6, name: "额度用尽", say: "任务暂停并提示。选择改派后，由 Codex 接着完成。" },
  { at: 3.8, name: "关闭窗口", say: "选择「退出，任务继续」后，任务在后台执行。" },
  { at: 5, name: "意外断电", say: "重新打开后，尝试恢复原对话。" },
  { at: 7.2, name: "再次用尽", say: "未改派时，任务保持等待。" },
  { at: 8, name: "额度恢复", say: "由原来的 AI 继续执行。" },
  { at: 9.6, name: "执行完成", say: "结果和过程保存在对话中。" },
];
const now = (h: number) => NIGHT.find((n) => h < n.b) ?? NIGHT.at(-1)!;
const level = (h: number) => { const n = now(h), k = clamp((h - n.a) / (n.b - n.a)); return lerp(n.from, n.to, n.to > n.from ? k * k * (3 - 2 * k) : k); };
const clock = (h: number) => { const m = Math.round((START + h) * 60) % 1440; return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`; };

export function initTide() {
  const track = document.querySelector<HTMLElement>("#lanes .tide-track")!, stage = track.querySelector<HTMLElement>(".tide-stage")!, tales = track.querySelector<HTMLOListElement>("#tales")!;
  const time = track.querySelector<HTMLElement>("#tide-time")!, who = track.querySelector<HTMLElement>("#tide-who")!, tank = new Tank(track.querySelector<HTMLCanvasElement>("#tide-shark")!);
  for (const id of ["antigravity", "codex"]) tank.put(id, vendor(id).kind);
  let W = 0, H = 0, cell = 8, near = -1, drawn = 0;
  const g = fitCanvas(track.querySelector<HTMLCanvasElement>("#tide-sea")!, stage, (w, h) => { W = w; H = h; cell = w < 700 ? 5 : Math.max(7, Math.round(w / 180)); tank.resize(w, h, w < 700 ? 4 : 5); tank.theme(); });
  const text = () => { tales.replaceChildren(...TALES.map((x) => { const li = document.createElement("li"); li.innerHTML = "<h3></h3><p></p>"; li.querySelector("h3")!.textContent = t(x.name); li.querySelector("p")!.textContent = t(x.say); return li; })); near = -1; };

  const surface = (h: number, x: number, s: number) => H * 0.9 - level(h) * H * (W < 700 ? 0.4 : 0.47) + (Math.sin(x * 0.012 + s * 1.1) + Math.sin(x * 0.031 - s * 0.8) * 0.6) * cell * 0.7;

  function sea(h: number, s: number) {
    const paper = isNight() ? "#08090b" : "#f8fafc", ink = isNight() ? "#f0f3f6" : "#0d1014", d = Math.min(2, devicePixelRatio || 1), size = Math.max(4, Math.round(cell * d));
    const base = plate(ink, paper, size), hue: Record<string, HTMLCanvasElement> = { antigravity: plate(colorOf(vendor("antigravity"), isNight()), paper, size), codex: plate(colorOf(vendor("codex"), isNight()), paper, size) };
    const cols = Math.ceil(W / cell), rows = Math.ceil(H / cell), black = now(h).still === "off" ? 1 - ease(5, 5.06, h) * (1 - ease(5.42, 5.5, h)) : 1;
    g.clearRect(0, 0, W, H);
    const put = (from: HTMLCanvasElement, tone: number, i: number, j: number) => g.drawImage(from, clamp(Math.floor(tone), 0, TONES - 1) * size, ((i * 7 + j * 3) & 3) * size, size, size, i * cell, j * cell, cell, cell);
    for (let i = 0; i < cols; i++) {
      const x = (i + 0.5) * cell, at = (x / W) * HOURS, y0 = Math.round(surface(at, x, s) / cell), past = at <= h, n = now(at);
      if (!past) { // 还没到的时候只有一条虚线
        g.globalAlpha = 0.55 * black; if (i % 2 === 0) put(base, 2, i, y0); continue;
      }
      const cut = n.still === "off";
      for (let j = y0; j < rows; j++) {
        const deep = (j - y0) / Math.max(6, rows * 0.45), y = j - y0;
        const wave = Math.sin(x * 0.009 + y * 0.9 + s * 0.5 + Math.sin(x * 0.004 - s * 0.3 + y * 0.35) * 2.6) * 0.5 + 0.5, grit = hash(i * 31 + j * 17) * 0.34;
        let v = y === 0 ? 11 : 1.2 + (wave * 0.8 + grit) * 8.4 * (1 - deep * 0.55); if (cut && y > 0) v *= 0.34; if (v < 1.4) continue;
        g.globalAlpha = black * (y === 0 ? 1 : 0.92 - deep * 0.4); put(y < 2 || hash(i + j * 53) > deep * 0.8 ? hue[n.who]! : base, v, i, j);
      }
    }
    // 发生过事的那几个钟点，立一根杆子
    g.fillStyle = ink;
    TALES.forEach((x, k) => { if (!k) return; const px = Math.round(((x.at / HOURS) * W) / cell) * cell; g.globalAlpha = (h >= x.at ? 0.5 : 0.16) * black; for (let y = H * (W < 700 ? 0.46 : 0.36); y < H * 0.9; y += cell * 1.5) g.fillRect(px, y, 1.5, cell * 0.55); });
    g.globalAlpha = 1;
  }

  const scene = pin(track, 0.36, (p, s, dt) => {
    if (!W) return;
    const h = clamp((p - 0.04) / 0.9) * HOURS, n = now(h), v = level(h), x = (h / HOURS) * W, small = W < 700;
    if (s - drawn > 0.03 || s < drawn) { sea(h, s); drawn = s; }
    const len = small ? W * 0.36 : Math.min(W * 0.2, 300), head = Math.max(len * 0.9, x - 6), y = Math.min(H * 0.86, surface(h, head, s) + len * 0.24), off = n.still === "off" ? 1 - ease(5, 5.06, h) * (1 - ease(5.42, 5.5, h)) : 1;
    for (const id of ["antigravity", "codex"]) {
      const mine = id === "antigravity" ? 1 - ease(2.55, 2.62, h) : ease(2.62, 2.75, h);
      tank.pose(id, colorOf(vendor(id), isNight()), { x: id === "antigravity" ? head + ease(2.4, 2.62, h) * len : head, y, length: len, alpha: mine * off * (n.still === "wait" ? 0.75 : 1), swim: n.still === "wait" ? 0.1 : 1, glow: 0.8 }, n.still === "wait" ? s * 0.3 : s);
    }
    tank.draw(s, dt);
    time.textContent = clock(h);
    const left = n.still === "off" ? t("电脑没电") : n.still === "wait" ? t("等 {name} 恢复", { name: vendor(n.who).name }) : t("{name} 执行中，剩余 {n}%", { name: vendor(n.who).name, n: Math.round(v * 100) });
    if (who.textContent !== left) who.textContent = left;
    who.style.setProperty("--who", n.still ? "var(--faint)" : colorOf(vendor(n.who), isNight()));
    let to = 0; TALES.forEach((x, k) => { if (h >= x.at - 0.02) to = k; });
    if (to !== near) { near = to; [...tales.children].forEach((li, k) => li.classList.toggle("on", k === to)); }
  });
  text(); onChange(() => { text(); tank.theme(); drawn = 0; scene.wake(); });
}
