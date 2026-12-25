// 鱼群：一家一条。左右拖、方向键、点图标都行。
import { KIN, t } from "./i18n";
import { asset, paintText } from "./prefs";
import { VENDORS } from "./vendors";
export function initFleet(changed: (i: number, dir: number) => void) {
  const sec = document.getElementById("fleet")!, icons = sec.querySelector<HTMLElement>(".icons")!, kin = sec.querySelector<HTMLElement>(".kin")!, swim = sec.querySelector<HTMLElement>(".swim")!, img = swim.querySelector("img")!;
  let at = 0;
  icons.innerHTML = VENDORS.map((v, i) => `<button role="radio" data-i="${i}"><img data-ai="${v.id}" src="${asset(v.icon)}" width="26" height="26" alt=""></button>`).join("");
  const paint = () => {
    const v = VENDORS[at]!, [name, latin, how] = KIN[at]!;
    kin.innerHTML = `<b></b><i lang="la"></i><br><span></span>`; kin.querySelector("b")!.textContent = `${t(v.name)} · ${t(name)}`; kin.querySelector("i")!.textContent = latin; kin.querySelector("span")!.textContent = t(how);
    icons.querySelectorAll<HTMLElement>("button").forEach((b, i) => { b.setAttribute("aria-checked", String(i === at)); b.tabIndex = i === at ? 0 : -1; b.setAttribute("aria-label", t(VENDORS[i]!.name)); b.title = t(VENDORS[i]!.name); });
    if (document.documentElement.classList.contains("calm")) img.src = asset(`img/shark-${v.id}.webp`);
    img.alt = t(name);
  };
  const go = (n: number, dir: number, focus = false) => { at = (n + VENDORS.length) % VENDORS.length; paint(); changed(at, dir); if (focus) icons.querySelectorAll<HTMLElement>("button")[at]!.focus({ preventScroll: true }); };
  icons.onclick = (e) => { const b = (e.target as HTMLElement).closest<HTMLElement>("[data-i]"); if (b) go(+b.dataset.i!, +b.dataset.i! >= at ? 1 : -1); };
  sec.addEventListener("keydown", (e) => { const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]; if (d && (e.key.length > 9 || (e.target as HTMLElement).closest(".icons"))) { e.preventDefault(); go(at + d, d, true); } });
  let x0 = 0, held = false;
  swim.onpointerdown = (e) => { held = true; x0 = e.clientX; swim.setPointerCapture(e.pointerId); };
  swim.onpointerup = (e) => { if (!held) return; held = false; const d = e.clientX - x0; if (Math.abs(d) > 36) go(at + (d < 0 ? 1 : -1), d < 0 ? 1 : -1); };
  swim.onpointercancel = () => { held = false; };
  paint(); paintText(sec);
  return { paint, get at() { return at; } };
}
