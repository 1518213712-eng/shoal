// 「动手之前，先问你」：一条线拦在前面，鲨鱼游到这里就停，确认后才继续。
import { calm, isNight, lang, onChange, theme } from "./prefs";
import { t } from "./i18n";
import { colorOf, logo, vendor } from "./vendors";
import { shell } from "../../app/src/shell-phone";
import { clamp, ease, fitCanvas } from "./scrub";
import { Tank } from "./tank";

type Choice = "once" | "always" | "deny";
const CHOICES: { id: Choice; name: string; hint: string }[] = [
  { id: "once", name: "允许一次", hint: "下次仍会询问" },
  { id: "always", name: "本项目始终允许", hint: "可在设置中收回" },
  { id: "deny", name: "拒绝", hint: "将尝试其他方式继续" },
];

export function initNod() {
  const stage = document.querySelector<HTMLElement>("#nod .nod-stage")!, card = stage.querySelector<HTMLElement>("#askbox")!, hand = stage.querySelector<HTMLElement>("#nod-phone")!, said = stage.querySelector<HTMLElement>("#ask-said")!;
  const codex = vendor("codex"), tank = new Tank(stage.querySelector<HTMLCanvasElement>("#nod-sea")!);
  tank.put("codex", codex.kind);
  let W = 0, H = 0, choice: Choice | null = null, since = 0, clock = 0, came = -1, seen = false, raf = 0, last = 0;
  const amber = () => (isNight() ? "#ffc24b" : "#a86a00");

  const render = () => {
    const off = choice ? " disabled" : "";
    card.innerHTML = `<p class="by">${logo(codex, 16)}<span>Codex</span><em>${choice ? t("已记下") : t("待确认")}</em></p><h3>${t("请求运行此命令")}</h3><p class="why">${t("算星期几要用，项目里还没有日期库")}</p><code>npm install date-fns --save</code>
      <div class="opts">${CHOICES.map((c) => `<button type="button" class="opt${choice === c.id ? " picked" : ""}" data-choice="${c.id}"${off}><b>${t(c.name)}</b><small>${t(c.hint)}</small></button>`).join("")}</div>`;
    hand.innerHTML = shell(`<div class="hs-page"><div class="hs-bar"><b>${t("这台电脑")}</b><span class="on">${t("已连接")}</span></div><div class="hs-desk"><img src="media/shots/ask-${lang()}-${theme()}.webp" alt=""></div>
      <div class="hs-ask${choice ? " done" : ""}"><p><b>${choice ? t("已记下") : t("待确认")}</b>Codex</p><code>npm install date-fns --save</code><div><button type="button" class="${choice && choice !== "deny" ? "picked" : ""}" data-choice="once"${off}>${t("允许一次")}</button><button type="button" class="${choice === "deny" ? "picked" : ""}" data-choice="deny"${off}>${t("拒绝")}</button></div></div><div class="hs-pad"></div></div>`, "live", "23:47");
    hand.querySelector(".hs")!.removeAttribute("aria-hidden");
    said.innerHTML = choice ? `<span>${t("两边都记下了：{choice}", { choice: t(CHOICES.find((c) => c.id === choice)!.name) })}</span><button type="button" data-again>${t("再问一次")}</button>` : "";
  };
  stage.addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-choice],[data-again]"); if (!b) return;
    if ("again" in b.dataset) { choice = null; came = clock; } else { choice = b.dataset.choice as Choice; since = clock; }
    render(); said.querySelector<HTMLElement>("[data-again]")?.focus({ preventScroll: true }); wake();
  });

  const line = fitCanvas(stage.querySelector<HTMLCanvasElement>("#nod-line")!, stage, (w, h) => { W = w; H = h; tank.resize(w, h, w < 700 ? 4 : 6); tank.theme(); wake(); });
  function frame(dt: number) {
    if (!W) return;
    const small = W < 900, edge = W * (small ? 0.8 : 0.6), y = small ? stage.querySelector<HTMLElement>(".nod-gap")!.offsetTop + 90 : H * 0.44, len = small ? W * 0.6 : Math.min(W * 0.36, 560);
    const since2 = clock - since, passed = choice && choice !== "deny" ? since2 : 0, back = choice === "deny" ? since2 : 0;
    const arrive = calm() ? 1 : ease(0, 2.2, clock - came), bob = Math.sin(clock * 0.9) * 5;
    const go = calm() && passed ? 1 : ease(0.15, 2.8, passed), x = edge - 20 + bob * (1 - go) - (1 - arrive) * (edge + 40) + go * (W * 1.1 + len - edge);
    const turn = calm() ? (back ? 1 : 0) : ease(0, 1.3, back);
    tank.pose("codex", colorOf(codex, isNight()), back ? { x: x - turn * len * 0.5 - ease(0.9, 3.4, back) * W, y: y + Math.sin(turn * Math.PI) * len * 0.16, length: len, face: turn * Math.PI, swim: 1.2, glow: 0.3 } : { x, y: y + bob * 0.6, length: len, swim: choice ? 1.15 : lerpSwim(arrive), glow: 0.4 }, clock);
    tank.draw(clock, dt);
    line.clearRect(0, 0, W, H);
    // 线是一格一格的。放行时从鲨鱼面前往两边让开，涟漪沿着线传出去
    const step = small ? 9 : 12, open = choice && choice !== "deny" ? (calm() ? 1 : ease(0, 0.9, since2)) : 0, top = small ? y - 110 : 0, bottom = small ? y + 110 : H;
    for (let v = top + step / 2; v < bottom; v += step) {
      const d = v - y, a = Math.abs(d), room = open * len * 0.24, shift = a < room * 2.2 ? Math.sign(d || 1) * room * (1 - a / (room * 2.2 || 1)) : 0;
      const ring = choice ? Math.exp(-(((a - since2 * 620) / 46) ** 2)) : 0, near = Math.exp(-((a / (len * 0.2)) ** 2)) * (choice ? 0 : arrive), fade = small ? 1 - a / 116 : Math.min(1, Math.min(v, H - v) / 150);
      line.globalAlpha = clamp((0.3 + near * (0.55 + Math.sin(clock * 3) * 0.15) + ring) * fade); line.fillStyle = choice === "deny" ? (isNight() ? "#f0f3f6" : "#0d1014") : choice ? colorOf(codex, isNight()) : amber();
      const s = step * (0.42 + ring * 0.4 + near * 0.12); line.fillRect(edge - s / 2 + ring * 10, v + shift - s / 2, s, s);
    }
    line.globalAlpha = 1;
  }
  const lerpSwim = (k: number) => 1.1 - k * 0.55;
  const tick = (now: number) => { raf = 0; const dt = Math.min(0.05, (now - last) / 1000); last = now; clock += dt; if (came < 0 && seen) came = clock; frame(dt); if (seen && !document.hidden && !calm()) raf = requestAnimationFrame(tick); };
  const wake = () => { if (!raf) { last = performance.now(); raf = requestAnimationFrame(tick); } };
  new IntersectionObserver(([e]) => { seen = !!e?.isIntersecting; if (seen) wake(); }, { threshold: 0.25 }).observe(stage);
  document.addEventListener("visibilitychange", wake);
  render(); onChange(() => { tank.theme(); render(); wake(); });
}
