import { S, themeMode, systemNight, saveThemeMode } from "../state";
import { shell, A, call } from "../live";
import { paint, layout, render } from "../water";
import { paintWater } from "../tint";
import { rise } from "../rise";
import { syncChrome } from "./chrome";
import { go } from "./loop";
import { redrawQuota } from "../quota";
import { redrawSettings } from "../settings";
import { redrawMemo } from "../memo";
import { redrawPair } from "../pair";
import { redrawTray } from "../tray";
import { redrawSkills } from "../skills";
import { say } from "../data";
import { drawSide } from "./sidebar";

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
/** 换主题：水位从底部升上来。 */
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
  rise(() => { paintTheme(night); render(0.016); });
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
