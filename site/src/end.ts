import { Loop, Sea } from "./sea";
import { calm, isNight, onChange, lang } from "./prefs";
import { t } from "./i18n";

const GLYPHS = "·:-=+*xo#%&@";

function drawWord(canvas: HTMLCanvasElement, dark: boolean) {
  const host = canvas.parentElement;
  if (!host) return;
  const en = lang() === "en", width = en ? 300 : 250;
  const size = width * (en ? .4 : .47);
  const height = Math.round(size * (en ? .92 : 1.04));
  const dpr = Math.min(2, devicePixelRatio || 1);
  canvas.width = Math.round(width * dpr); canvas.height = Math.round(height * dpr);
  canvas.style.width = `${width}px`; canvas.style.height = `${height}px`;
  const off = document.createElement("canvas"); off.width = Math.round(width); off.height = height;
  const og = off.getContext("2d"); const g = canvas.getContext("2d"); if (!og || !g) return;
  og.clearRect(0, 0, width, height);
  og.fillStyle = "#fff";
  og.textAlign = "left"; og.textBaseline = "middle"; og.font = `700 ${size}px "Songti SC", "STSong", serif`;
  og.fillText(en ? "Shoal" : "群游", 0, height * .54);
  const image = og.getImageData(0, 0, width, height).data;
  g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, width, height);
  g.fillStyle = dark ? "#f0f3f6" : "#0d1014";
  const cell = Math.max(3, Math.round(size / 46));
  g.font = `${cell * .94}px ui-monospace, SFMono-Regular, monospace`;
  g.textAlign = "center"; g.textBaseline = "middle";
  for (let y = cell / 2; y < height; y += cell) for (let x = cell / 2; x < width; x += cell) {
    const px = Math.min(width - 1, Math.floor(x)), py = Math.min(height - 1, Math.floor(y));
    const alpha = image[(py * width + px) * 4 + 3]! / 255;
    if (alpha < .4) continue;
    // 先铺实心格，再刻入字符，笔画在缩小截图中仍保持连续。
    g.globalAlpha = .42 + alpha * .5;
    g.fillRect(x - cell / 2, y - cell / 2, cell - 1, cell - 1);
    g.globalAlpha = .9;
    g.fillText(GLYPHS[Math.min(GLYPHS.length - 1, Math.floor(alpha * GLYPHS.length))]!, x, y);
  }
  g.globalAlpha = 1;
}

export function initEnd() {
  const foot = document.querySelector<HTMLElement>("#end");
  const seaCanvas = document.querySelector<HTMLCanvasElement>("#end-sea");
  const name = foot?.querySelector<HTMLElement>(".name");
  if (!foot || !seaCanvas || !name) return;
  const sea = new Sea(seaCanvas, 5);
  const theme = () => {
    sea.setTheme(isNight());
    sea.colorOf = () => isNight() ? "#f0f3f6" : "#0d1014";
  };
  theme();
  // 保留可读文本给无画布环境，再把可见字换成同一套字符格子。
  let word = name.querySelector<HTMLCanvasElement>(".name-grid");
  if (!word) {
    name.replaceChildren();
    word = document.createElement("canvas"); word.className = "name-grid"; word.setAttribute("role", "img");
    const alt = document.createElement("span"); alt.className = "sr"; alt.textContent = t("群游");
    name.append(word, alt);
  }
  const place = () => {
    sea.resize(foot.clientWidth, foot.clientHeight);
    drawWord(word!, isNight());
    if (calm()) sea.draw(.016);
  };
  new ResizeObserver(place).observe(name);
  new Loop(foot, (dt) => { sea.step(dt); sea.draw(dt); }, () => sea.draw(.016));
  onChange(() => { theme(); drawWord(word!, isNight()); sea.draw(.016); });
  place();
}
