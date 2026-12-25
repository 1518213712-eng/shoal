import { S, themeMode, systemNight, saveThemeMode } from "../state";
import { shell, A, call } from "../live";
import { paint, layout, render } from "../water";
import { paintWater } from "../tint";
import { syncChrome, calm } from "./chrome";
import { go } from "./loop";
import { redrawQuota } from "../quota";
import { redrawSettings } from "../settings";
import { redrawMemo } from "../memo";
import { redrawPair } from "../pair";
import { redrawTray } from "../tray";
import { redrawSkills } from "../skills";
import { say } from "../data";
import { drawSide } from "./sidebar";
import { $ } from "../bits";

export function paintTheme(night: boolean) {
  S.night = night;
  document.documentElement.dataset.theme = night ? "black" : "white";
  shell?.theme(night, themeMode() === "auto");
  paint.setTheme(night ? "dark" : "light");
  paintWater();
  syncChrome();
  go();
  redrawPage();
}
export const redrawPage = () => {
  if (S.page === "quota") redrawQuota();
  if (S.page === "settings") redrawSettings();
  if (S.page === "memo") redrawMemo();
  if (S.page === "pair") redrawPair();
  if (S.page === "tray") redrawTray();
  if (S.page === "skills") redrawSkills();
  if (S.page === "table") layout();
};
/** 换主题：从按下的地方一圈漫开。 */
export function sea(night: boolean, from?: HTMLElement) {
  setThemeMode(night ? "dark" : "light", from);
}
export function setThemeMode(mode: "dark" | "light" | "auto", from?: HTMLElement) {
  const night = mode === "auto" ? systemNight() : mode === "dark",
    theme = night ? "dark" : "light";
  saveThemeMode(mode);
  shell?.theme(night, mode === "auto");
  // 跟随系统时也记下眼下是深是浅：下次打开，窗口先按它上底色，不会先闪一下另一种
  if (A.settings.theme !== theme) {
    A.settings.theme = theme;
    void call("settings.set", { theme }).catch(say);
  }
  if (night === S.night) {
    redrawPage();
    drawSide();
    return;
  }
  const d = document as Document & {
    startViewTransition?: (f: () => void) => { ready: Promise<void>; finished: Promise<void>; skipTransition(): void };
  };
  if (!d.startViewTransition || calm.matches) return paintTheme(night);
  const b = (from ?? $("[data-act=theme]")).getBoundingClientRect(),
    x = b.left + b.width / 2,
    y = b.top + b.height / 2;
  const pass = d.startViewTransition(() => {
    paintTheme(night);
    render(0.016);
  });
  // 过场的时候整个窗口是一张截图，点下去落不到按钮上：一按就收掉过场，这一下补给底下的东西
  const press = () => {
    pass.skipTransition();
    addEventListener(
      "click",
      (e) => {
        const el = e.target === document.documentElement ? document.elementFromPoint(e.clientX, e.clientY) : null;
        if (!el) return;
        el.closest<HTMLElement>("input, textarea")?.focus();
        el.dispatchEvent(
          new MouseEvent("click", {
            bubbles: true,
            cancelable: true,
            view: window,
            clientX: e.clientX,
            clientY: e.clientY,
          }),
        );
      },
      { once: true, capture: true },
    );
  };
  addEventListener("pointerdown", press, { once: true, capture: true });
  void pass.finished.finally(() => removeEventListener("pointerdown", press, true));
  pass.ready
    .then(() =>
      document.documentElement.animate(
        { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${Math.hypot(innerWidth, innerHeight)}px at ${x}px ${y}px)`] },
        { duration: 520, easing: "cubic-bezier(.22,1,.36,1)", pseudoElement: "::view-transition-new(root)" },
      ),
    )
    .catch(() => {});
}
export function watchTheme() {
  const scheme = matchMedia("(prefers-color-scheme: dark)");
  const followSystem = () => {
    if (themeMode() === "auto") setThemeMode("auto");
  };
  scheme.addEventListener?.("change", followSystem);
  if (themeMode() === "auto") shell?.theme(S.night, true);
  addEventListener("shoal-theme", (e) => {
    const mode = (e as CustomEvent<"dark" | "light" | "auto">).detail;
    if (mode === "dark" || mode === "light" || mode === "auto") setThemeMode(mode);
  });
}
