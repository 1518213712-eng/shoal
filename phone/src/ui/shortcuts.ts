import type { DeskPush } from "../../../product/desk";
import type { LocalInput } from "../pointer";
import { close, el, option, panel, t, tile, toast, button, icon, small, type Glyph, type Word } from "./base";
import { power } from "./computer";
import { call, can, client, run, toggle } from "./api";
import { prefs, save } from "./settings";
let current: number | undefined;
export function view(p: Extract<DeskPush, {
  t: "view";
}>) {
  document.dispatchEvent(new Event("viewchange"));
  current = p.window?.id;
  document.querySelector('[data-name=window]')?.setAttribute("aria-pressed", String(!!current));
  if (p.gone)
    toast(t("窗口已不可用，已回到整块屏幕"));
}
export function shortcuts() {
  const d = panel(t("快捷动作")), grid = el("div", "shortcuts");
  const actions: [
    Word,
    Glyph,
    LocalInput
  ][] = [
    ["聚焦搜索", "search", { k: "key", key: "Space", mods: ["cmd"] }],
    ["调度中心", "window", { k: "key", key: "ArrowUp", mods: ["ctrl"] }],
    ["切换应用", "side", { k: "key", key: "Tab", mods: ["cmd"] }],
    ["截图", "camera", { k: "key", key: "3", mods: ["cmd", "shift"] }]
  ];
  if (can("desk")) actions.push(
    ["减小音量", "quiet", { k: "media", key: "quieter" }],
    ["增大音量", "loud", { k: "media", key: "louder" }],
    ["静音", "mute", { k: "media", key: "mute" }],
    ["播放或暂停", "play", { k: "media", key: "play" }],
    ["上一首", "prev", { k: "media", key: "prev" }],
    ["下一首", "next", { k: "media", key: "next" }]
  );
  for (const [label, key, msg] of actions)
    grid.append(tile(label, key, () => { close(); client.sendInput(msg); }));
  if (can("power"))
    grid.append(tile("锁屏", "lock", () => { close(); run(() => power("lock")); }));
  d.append(grid);
}
export function windows() {
  const d = panel(t("窗口")), grid = el("div", "windows");
  const fit = toggle("排成竖屏", prefs.fit, async (on) => { prefs.fit = on; save(); });
  fit.classList.add("fit");
  d.previousElementSibling!.querySelector(".tool")!.before(fit);
  if (current)
    d.append(option("回整块屏幕", "mac", () => run(async () => { await call("windows.back", {}); if (d.isConnected)
      close(); })));
  d.append(grid);
  run(async () => {
    const { list } = await call("windows.list", {});
    if (!list.length)
      d.append(small(t("没有可看的窗口")));
    const thumbs = list.map(win => {
      const img = el("div", "thumb", icon("window"));
      const b = button(win.app + " " + win.title, () => run(async () => {
        if (prefs.fit) {
          const size = await call("windows.fit", { id: win.id, w: Math.min(innerWidth, innerHeight), h: Math.max(innerWidth, innerHeight) });
          if (d.isConnected) {
            close();
            toast(size.w + " × " + size.h);
          }
        }
        else {
          await call("windows.focus", { id: win.id });
          if (d.isConnected)
            close();
        }
      }), "windowCard", img, el("b", "", win.app), small(win.title));
      if (win.id === current) {
        b.setAttribute("aria-current", "true");
        img.append(small(t("正在看")));
      }
      grid.append(b);
      return img;
    });
    for (const [i, win] of list.entries()) {
      if (!d.isConnected)
        return;
      const { image } = await call("windows.thumb", { id: win.id }).catch(() => ({ image: undefined }));
      if (image) {
        const picture = el("img");
        picture.src = "data:image/jpeg;base64," + image;
        thumbs[i].firstChild!.replaceWith(picture);
      }
      await new Promise(resolve => setTimeout(resolve, 85));
    }
  });
}
