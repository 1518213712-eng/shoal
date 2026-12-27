import "./opening.css";
import { setLang, t } from "../../shared/i18n";
import { isWater } from "../../shared/waters";
import { A, shell } from "./live";
import { calmly } from "./water";
import { scene } from "./opening/scene";

const params = new URLSearchParams(location.search);
const preview = params.has("opening");
const water = params.get("water");
// 外壳已收到设置，先于 main 的第一次 paintWater 和 fixed 生效。
if (shell && isWater(water)) {
  A.settings.water = water;
  A.settings.theme = params.get("theme") === "light" ? "light" : "dark";
  setLang(A.settings.lang = params.get("lang") === "en" ? "en" : "zh");
  history.replaceState(null, "", location.pathname);
}

function shouldPlay() {
  if (params.has("demo")) return preview;
  if (shell && !params.has("boot")) return false;
  try {
    if (sessionStorage.getItem("shark-opened")) return false;
    sessionStorage.setItem("shark-opened", "1");
    return localStorage.getItem("shark-opening") !== "off";
  } catch { return true; }
}

let readyAt = Infinity, started = false, pending = "";
export const opening = {
  on: false,
  start() {
    if (started) return;
    started = true;
    if (!shouldPlay() || document.hidden) return;
    opening.on = true;
    play();
  },
  ready() {
    if (!started || readyAt !== Infinity) return;
    readyAt = performance.now();
    // 项目到达前表单是隐藏的，等首份草稿恢复后再接上刚打的字。
    if (pending && document.activeElement === document.body) {
      const field = document.querySelector<HTMLTextAreaElement>("#text");
      field?.focus({ preventScroll: true });
      if (field && document.activeElement === field) {
        field.setRangeText(pending, field.value.length, field.value.length, "end");
        field.dispatchEvent(new Event("input", { bubbles: true }));
      }
    }
    pending = "";
  },
};

function play() {
  const start = performance.now(), reduced = calmly.matches;
  const canvas = document.createElement("canvas");
  canvas.id = "opening";
  canvas.setAttribute("aria-hidden", "true");
  document.body.append(canvas);
  const { draw, prepare } = scene(canvas);
  const listeners = new AbortController();
  const debug = window as Window & { openingFrame?: (ms: number) => void };
  let frame = 0, idle = 0, fading = false, font = false;
  const moves: Animation[] = [];
  const limit = setTimeout(finish, 4000);
  function finish() {
    if (!opening.on) return;
    opening.on = false;
    clearTimeout(limit);
    cancelIdleCallback(idle);
    cancelAnimationFrame(frame);
    listeners.abort();
    for (const move of moves) move.cancel();
    canvas.remove();
    canvas.width = canvas.height = 0;
    if (preview) delete debug.openingFrame;
  }
  function skip(event?: Event) {
    // 默认焦点在页面上时，让触发跳过的首个可打印字符也走浏览器原生输入。
    if (event instanceof KeyboardEvent && event.target === document.body && !event.metaKey && !event.ctrlKey && !event.altKey &&
        (event.key.length === 1 || event.isComposing || event.key === "Process")) {
      document.querySelector<HTMLElement>("#text")?.focus({ preventScroll: true });
      if (document.activeElement === document.body && readyAt === Infinity && event.key.length === 1) pending += event.key;
    }
    if (fading) return;
    fading = true;
    cancelAnimationFrame(frame);
    canvas.animate([{ opacity: 0 }], { duration: 180, fill: "forwards" }).onfinish = finish;
  }
  for (const name of ["pointerdown", "keydown", "wheel", "click"]) {
    window.addEventListener(name, skip, { signal: listeners.signal, capture: true, passive: true });
  }
  window.addEventListener("pagehide", finish, { signal: listeners.signal });
  calmly.addEventListener("change", finish, { signal: listeners.signal });
  document.addEventListener("visibilitychange", finish, { signal: listeners.signal });
  if (reduced) prepare(false);
  else {
    // 首次栅格化可能要向系统查询字体，不和首批格子的绘制挤在同一帧。
    const warm = () => { if (!fading) prepare(font); };
    idle = requestIdleCallback(warm, { timeout: 120 });
    document.fonts.load('600 48px "Shark Serif"', t("群游")).then(faces => {
      if (!faces.length || !opening.on || fading || performance.now() - start > 250) return;
      cancelIdleCallback(idle);
      idle = requestIdleCallback(() => { font = true; warm(); }, { timeout: 16 });
    }, () => {});
  }
  function render(ms: number, exit: number) {
    if (reduced) {
      canvas.style.opacity = String(Math.max(0, 1 - Math.abs(ms - 100) / 100));
    } else if (exit >= 0) {
      if (!moves.length) {
        for (const id of ["side", "head", "dock"]) {
          const move = document.getElementById(id)!.animate([{ translate: "0 -8px" }, { translate: "0 0" }],
            { duration: 460, delay: 65 + moves.length * 40, easing: "cubic-bezier(.3,0,.25,1)", fill: "backwards" });
          move.pause();
          moves.push(move);
        }
      }
      for (const move of moves) move.currentTime = exit;
    }
    draw(ms, exit, font, reduced);
  }
  function step() {
    const ms = performance.now() - start;
    const exit = ms - Math.max(1350, readyAt - start);
    if (reduced ? ms >= 200 : exit >= 650) return finish();
    if (ms >= 3820 && exit < 470) return skip();
    render(ms, exit);
    frame = requestAnimationFrame(step);
  }
  if (preview) debug.openingFrame = ms => {
    clearTimeout(limit);
    cancelAnimationFrame(frame);
    if (ms >= (reduced ? 200 : 2000)) return finish();
    if (ms >= 150) prepare(font);
    render(ms, ms - 1350);
  };
  step();
}
