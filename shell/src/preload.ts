// 给界面的几样东西（app/src/live.ts 的 Shell）。只搬话，不做判断：能不能做由外壳看是谁在问。
import { contextBridge, ipcRenderer, webUtils } from "electron";
import type { Shell } from "../../app/src/live";

const call = (name: string, ...a: unknown[]) => ipcRenderer.invoke(name, ...a);
// Electron 会在异常前加上 IPC 方法名。这里只把外壳给人的那句话交给界面。
const farCall = async (name: string, ...args: unknown[]) => {
  try { return await call("far:" + name, ...args); }
  catch (e) {
    if (e instanceof Error) throw new Error(e.message.replace(/^Error invoking remote method 'far:\w+': Error: /, ""));
    throw e;
  }
};
const api: Shell = {
  far: {
    list: () => farCall("list"), add: link => farCall("add", link), open: id => farCall("open", id),
    rename: (id, name) => farCall("rename", id, name), forget: id => farCall("forget", id), wake: id => farCall("wake", id),
    onChange: fn => { ipcRenderer.on("far:change", (_, list) => fn(list)); },
  },
  key: ipcRenderer.sendSync("key") as string,
  pickFolder: (o) => call("folder", o) as ReturnType<Shell["pickFolder"]>, pickFiles: (o) => call("files", o) as Promise<string[]>,
  pathOf: (f) => webUtils.getPathForFile(f), keepImage: (b, type) => call("image", b, type) as Promise<string>,
  open: (u) => void call("open", u), openBrowser: (u, root) => call("browser", u, root) as ReturnType<NonNullable<Shell["openBrowser"]>>, file: (p, how) => call("file", p, how) as ReturnType<NonNullable<Shell["file"]>>, theme: (d, auto) => void call("theme", d, auto), notify: (title, body, talk) => void call("notify", title, body, talk),
  drag: (path) => void call("drag", path), saveAs: (path, name) => call("saveAs", path, name) as ReturnType<NonNullable<Shell["saveAs"]>>,
  run: (cmd, cwd) => call("run", cmd, cwd) as ReturnType<NonNullable<Shell["run"]>>,
  web: (site) => void call("web", site), webOut: (site) => void call("web:out", site),
  onGlance: fn => { ipcRenderer.on("glance:change", () => fn()); },
  takeGlance: () => ipcRenderer.sendSync("glance:take"),
  onGo: (fn) => void ipcRenderer.on("go", (_e, id: string) => fn(id)),
};
contextBridge.exposeInMainWorld("shark", api);
// 红绿灯压在侧栏上，页面要给它让出位置；全屏时没有红绿灯
addEventListener("DOMContentLoaded", () => document.documentElement.classList.add("mac"));
ipcRenderer.on("full", (_e, yes: boolean) => document.documentElement.classList.toggle("full", yes));
