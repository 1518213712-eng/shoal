// 截屏小窗的预加载：告诉它连哪儿、有哪几块屏幕、怎么拿到画面。页面在 shell/capture/。
import { ipcRenderer } from "electron";
import type { Display } from "../../shared/remote";

const to = ipcRenderer.sendSync("eye") as { url: string; protocols: string[] } | null;
if (to) window.sharkCapture = {
  ...to,
  sources: () => ipcRenderer.invoke("eye:screens") as Promise<Display[]>,
  async stream(id) { await ipcRenderer.invoke("eye:want", id); return navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 60 }, audio: false }); },
  onScreens: (fn) => void ipcRenderer.on("screens", fn),
};
