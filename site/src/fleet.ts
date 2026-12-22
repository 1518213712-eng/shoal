// 「都是你认识的」：一本鱼类图谱，横着翻。每一版一条真的鲨鱼，名字压在它身后，引线指着它的特征。
import { isNight, onChange } from "./prefs";
import { t } from "./i18n";
import { colorOf, logo, VENDORS } from "./vendors";
import { clamp, pin } from "./scrub";
import { Tank } from "./tank";

/** 特征说的是这种鱼，不是这家 AI；at 是引线落在身上哪里，0 是吻端，1 是尾巴。 */
const PLATES: Record<string, { fish: string; latin: string; note: string; at: number }> = {
  claude: { fish: "大锤头鲨", latin: "Sphyrna mokarran", note: "通过 Claude Code 命令行接入", at: 0.05 },
  codex: { fish: "灰鲭鲨", latin: "Isurus oxyrinchus", note: "通过 Codex 命令行接入", at: 0.44 },
  antigravity: { fish: "长尾鲨", latin: "Alopias vulpinus", note: "通过 Antigravity 命令行接入", at: 0.86 },
  grok: { fish: "大白鲨", latin: "Carcharodon carcharias", note: "通过 Grok 命令行接入", at: 0.04 },
  opencode: { fish: "虎鲨", latin: "Galeocerdo cuvier", note: "通过 OpenCode 命令行接入", at: 0.1 },
  kimi: { fish: "豹纹鲨", latin: "Stegostoma tigrinum", note: "通过 Kimi 命令行接入", at: 0.5 },
  qwen: { fish: "鲸鲨", latin: "Rhincodon typus", note: "通过 Qwen Code 命令行接入", at: 0.4 },
  minimax: { fish: "护士鲨", latin: "Ginglymostoma cirratum", note: "通过 MiniMax Code 命令行接入", at: 0.32 },
  workbuddy: { fish: "锤头鲨", latin: "Sphyrna zygaena", note: "通过 WorkBuddy 命令行接入", at: 0.05 },
};

export function initFleet() {
  const track = document.querySelector<HTMLElement>("#fleet .fleet-track")!, stage = track.querySelector<HTMLElement>(".fleet-stage")!, strip = track.querySelector<HTMLOListElement>("#plates")!, index = track.querySelector<HTMLElement>("#plate-index")!;
  const tank = new Tank(track.querySelector<HTMLCanvasElement>("#fleet-sea")!), total = VENDORS.length + 1;
  VENDORS.forEach((v) => tank.put(v.id, v.kind)); tank.put("yours", "classic");
  const intro = track.querySelector<HTMLElement>(".fleet-copy")!;
  let W = 0, H = 0, near = -1;
  const all = [...VENDORS.map((v) => ({ id: v.id, name: v.name, ...PLATES[v.id]! })), { id: "yours", name: "API 接口", fish: "自定义端点", latin: "", note: "填写接口地址和密钥，支持 OpenAI 与 Anthropic 格式", at: 0.36 }];

  const render = () => {
    strip.replaceChildren(...all.map((p, i) => {
      const li = document.createElement("li"), name = t(p.name), own = p.id === "yours", v = VENDORS.find((x) => x.id === p.id);
      // 名字按宽度撑到最大；汉字宽，字母窄
      const em = [...name].reduce((n, c) => n + (/[\u3000-\u9fff]/.test(c) ? 1 : /[A-ZMW]/.test(c) ? 0.72 : c === " " ? 0.26 : /[il]/.test(c) ? 0.31 : 0.54), 0);
      li.style.setProperty("--em", em.toFixed(2)); li.style.setProperty("--at", String(p.at));
      li.innerHTML = `<p class="plate-no">${String(i + 1).padStart(2, "0")}</p><h3 class="plate-name${/[Qgyp]/.test(name) ? " hang" : ""}"></h3><div class="plate-fish">${v ? logo(v, 22) : ""}<b></b><i lang="la">${p.latin}</i></div><p class="plate-note${own ? " open" : ""}"><span></span></p>`;
      li.querySelector("h3")!.textContent = name; li.querySelector("b")!.textContent = t(p.fish); li.querySelector(".plate-note span")!.textContent = t(p.note); return li;
    }));
    index.replaceChildren(...all.map((p, i) => {
      const b = document.createElement("button"), v = VENDORS.find((x) => x.id === p.id); b.type = "button"; b.setAttribute("aria-label", t(p.name)); b.title = t(p.name); b.innerHTML = v ? logo(v, 20) : `<span class="slot">+</span>`;
      b.addEventListener("click", () => scene.go(i / (total - 1))); return b;
    }));
    near = -1;
  };

  const paint = (p: number, time: number, dt: number) => {
    if (!W) return;
    const small = W < 700, pos = p * (total - 1), len = small ? W * 0.86 : Math.min(W * 0.56, H * 1.02), y = H * (small ? 0.43 : 0.45);
    strip.style.transform = `translate3d(${-pos * W}px,0,0)`;
    all.forEach((v, i) => {
      const d = i - pos, seen = Math.abs(d) < 1.15, x = W * (small ? 0.93 : 0.79) + d * W * 1.32;
      const color = v.id === "yours" ? (isNight() ? "#dfe2ea" : "#4c505c") : colorOf(VENDORS[i]!, isNight());
      tank.pose(v.id, color, { x, y: y + d * d * H * 0.12, length: len * (v.id === "qwen" ? 1.1 : 1), face: d * 0.16, alpha: seen ? 1 : 0, swim: 1.05, glow: 0.35, fill: v.id === "yours" ? 0.04 : undefined }, time);
    });
    tank.draw(time, dt); if (!small) intro.style.opacity = String(clamp(1.5 - pos * 3));
    [...strip.children].forEach((li, i) => (li as HTMLElement).style.setProperty("--off", String(clamp(Math.abs(i - pos) * 1.6))));
    const to = Math.round(pos); if (to !== near) { near = to; [...index.children].forEach((b, i) => b.setAttribute("aria-current", String(i === to))); }
  };
  render();
  const scene = pin(track, 0, paint);
  new ResizeObserver(() => { W = stage.clientWidth; H = stage.clientHeight; if (!W) return; tank.theme(); tank.resize(W, H, W < 700 ? 4 : Math.max(6, Math.round(W / 190))); scene.wake(); }).observe(stage);
  onChange(() => { tank.theme(); render(); scene.wake(); });
}
