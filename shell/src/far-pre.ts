import { contextBridge, ipcRenderer } from "electron";
import type { Copied, Far, FarLook } from "../../product/far";

const boot: Pick<Far, "id" | "name" | "base" | "device" | "secret" | "look" | "quality"> & { clip: boolean } | null = ipcRenderer.sendSync("far:init");
if (boot) {
  const send = (op: string, value?: unknown) => ipcRenderer.send("far:event", op, value);
  const { clip, ...rest } = boot;
  const api: Far = {
    ...rest,
    onLook: fn => { ipcRenderer.on("far:look", (_, look: FarLook) => fn(look)); },
    keep: (device, near) => send("keep", { device, near }),
    lost: () => send("lost"),
    nets: nets => send("nets", nets),
    wake: () => ipcRenderer.invoke("far:remote-wake"),
    stage: stage => send("stage", stage),
    full: on => send("full", on),
    keys: on => send("keys", on),
    keepQuality: quality => send("quality", quality),
    ...(clip ? { clip: {
      onCopy: (fn: (c: Copied) => void) => { ipcRenderer.on("far:clip", (_, c: Copied) => fn(c)); },
      write: (c: Copied) => ipcRenderer.invoke("far:clip-write", c),
    } } : {}),
  };
  // 普通的跨上下文属性会复制成常量。口令在网页第一次读时就清掉。
  delete api.secret;
  contextBridge.executeInMainWorld({
    args: [api, boot.secret, () => ipcRenderer.sendSync("far:base")],
    func: (methods: Far, secret: string | undefined, route: () => string) => {
      // WebRTC 的 ICE 探测不经过 webRequest。这里让网页沿用网关里的画面中继。
      for (const name of ["RTCPeerConnection", "webkitRTCPeerConnection"]) Object.defineProperty(window, name, { value: undefined, configurable: false });
      const far = Object.freeze({
        ...methods,
        get base() { return route(); },
        get secret() { const value = secret; secret = undefined; return value; },
      });
      Object.defineProperty(window, "shoalFar", { value: far });
    },
  });
  delete boot.secret;
}
