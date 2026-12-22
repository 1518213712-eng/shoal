import "./base.css";
import "./below.css";
import { initScene } from "./scene";
import { initTour } from "./tour";
import { initPrefs } from "./prefs";
import { initSay } from "./say";
import { initFilm } from "./film";
import { initFleet } from "./fleet";
import { initTide } from "./tide";
import { initNod } from "./nod";
import { initEnd } from "./end";
import { initFloor } from "./floor";
import { colorOf, vendor } from "./vendors";
import { onChange, theme } from "./prefs";
import { t } from "./i18n";

declare global { interface Window { RELEASE?: { version?: string; url?: string; size?: string; minOS?: string; arch?: string } } }

function initRelease() {
  const data = window.RELEASE ?? {};
  document.querySelectorAll<HTMLElement>("[data-release-version]").forEach((el) => { el.textContent = data.version ? `v${data.version}` : ""; });
  document.querySelectorAll<HTMLElement>("[data-release-size]").forEach((el) => { el.textContent = data.size ?? ""; });
  const english = document.documentElement.lang.startsWith("en"), arch = data.arch === "Apple 芯片" ? (english ? "Apple silicon" : data.arch) : (data.arch ?? "");
  const system = english ? `macOS ${data.minOS ?? "13"} or later${arch ? `, ${arch}` : ""}` : `macOS ${data.minOS ?? "13"} 或更高版本${arch ? `，${arch}` : ""}`;
  document.querySelectorAll<HTMLElement>("[data-release-system]").forEach((el) => { el.textContent = system; });
  const url = data.url?.trim();
  if (!url) return;
  document.querySelectorAll<HTMLAnchorElement>("[data-release-link]").forEach((el) => {
    el.href = url;
    el.textContent = t("下载 macOS 版");
  });
  document.querySelectorAll<HTMLElement>("[data-package-label]").forEach((el) => {
    el.textContent = t(el.dataset.packageLabel!);
  });
  document.querySelectorAll<HTMLElement>("[data-release-source]").forEach((el) => { el.hidden = false; });
}

const motion = matchMedia("(prefers-reduced-motion: reduce)");
const staticByUrl = document.documentElement.classList.contains("static");
const syncMotion = () => document.documentElement.classList.toggle("static", staticByUrl || motion.matches);
syncMotion();
motion.addEventListener("change", syncMotion);

initPrefs();
initRelease();
onChange(initRelease);
const scene = document.querySelector<HTMLCanvasElement>("#scene");
if (scene) initScene(scene, (w, h) => ({
  theme: theme(),
  waterline: h * (w < 600 ? 0.76 : 0.78),
  moonX: w * (w < 600 ? 0.52 : w < 1200 ? 0.785 : 0.75),
  moonY: h * (w < 600 ? 0.84 : 0.55),
  moonSize: Math.min(h * (w < 600 ? 0.42 : 0.32), w * (w < 600 ? 0.42 : 0.46), w < 600 ? 1e9 : w < 1200 ? w * 0.195 : w * 0.24),
  school: w < 600 ? 8 : 13,
  gather: 1,
  hues: ["claude", "codex", "antigravity"].map((id) => colorOf(vendor(id), theme() === "black")),
}));
initTour(); initSay(); initFilm(); initFleet(); initTide(); initNod(); initFloor(); initEnd();
