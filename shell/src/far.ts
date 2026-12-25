import { fontCache, fontFiles, fontType, readFont } from "../../hub/src/remote/fonts";
import { app, BrowserWindow, protocol, safeStorage, screen, session } from "electron";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { FarLook, FarMac, FarShell } from "../../product/far";
import type { Board } from "../../hub/src/carry/clip";
import { FarClips } from "../../hub/src/carry/far";
import { FarBook, fromFrame, page, pairing, socket, stageName } from "./far-book";
import { Nearby, type Run } from "./near";
import type { Wake } from "./power";

const scheme = "shoal-far";
export function registerFar() {
  protocol.registerSchemesAsPrivileged([{ scheme, privileges: { standard: true, supportFetchAPI: true } }]);
}

const assets = new Map<string, string>([
  ["index.html", "text/html"], ["phone.js", "text/javascript"], ["phone.css", "text/css"],
  ["manifest.webmanifest", "application/manifest+json"], ...[180, 192, 512].map(n => [`icon-${n}.png`, "image/png"] as const),
]);
export function isolate(s: Electron.Session, dir: string, current: () => string) {
  // 地址会变，下面的 webRequest 每次只放行当前选中的一个完整 WebSocket 地址。
  const files = new Map(assets);
  for (const name of fontFiles(dir)) files.set(name, fontType);
  const local = "shoal-far://phone/";
  const csp = `default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; connect-src ws: wss:; manifest-src 'self'; img-src 'self' blob: data:; media-src blob:; frame-ancestors 'none'; form-action 'none'; base-uri 'none'`;
  s.protocol.handle(scheme, async request => {
    const name = request.url.slice(local.length), type = files.get(name);
    if (request.method === "GET" && request.url.startsWith(local) && type) {
      try {
        const data = type === fontType ? await readFont(dir, name) : await readFile(path.join(dir, name));
        return new Response(data, { headers: { "Content-Type": type, "Content-Security-Policy": csp,
          "Cache-Control": type === fontType ? fontCache : "no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff", "X-DNS-Prefetch-Control": "off" } });
      } catch { /* 缺文件也不去远处取 */ }
    }
    return new Response(null, { status: 404 });
  });
  s.setPermissionRequestHandler((_w, _p, done) => done(false));
  s.setPermissionCheckHandler(() => false);
  s.setDevicePermissionHandler(() => false);
  s.setDisplayMediaRequestHandler((_request, done) => done(null));
  s.webRequest.onBeforeRequest(({ url, resourceType }, done) => {
    const allowed = resourceType === "webSocket" ? url === socket(current()) :
      (url.startsWith(local) && files.has(url.slice(local.length))) || url.startsWith("blob:") || url.startsWith("data:");
    done({ cancel: !allowed });
  });
  s.webRequest.onBeforeSendHeaders(({ url, resourceType, requestHeaders }, done) => {
    if (resourceType === "webSocket" && url === socket(current())) {
      for (const key of Object.keys(requestHeaders)) if (key.toLowerCase() === "origin") delete requestHeaders[key];
      requestHeaders.Origin = current();
    }
    done({ requestHeaders });
  });
  return () => {
    s.protocol.unhandle(scheme);
    s.webRequest.onBeforeRequest(null);
    s.webRequest.onBeforeSendHeaders(null);
    s.setPermissionCheckHandler(null);
    s.setPermissionRequestHandler(null);
    s.setDevicePermissionHandler(null);
    s.setDisplayMediaRequestHandler(null);
    void s.closeAllConnections();
  };
}

function placement(b?: Electron.Rectangle) {
  if (b) {
    const a = screen.getDisplayMatching(b).workArea;
    if (b.x < a.x + a.width - 80 && b.x + b.width > a.x + 80 && b.y >= a.y - 4 && b.y < a.y + a.height - 80) return b;
  }
  const { width, height } = screen.getPrimaryDisplay().workAreaSize;
  return { width: Math.min(width, 1120), height: Math.min(height, 800) };
}

interface Options {
  home: string;
  dir: string;
  look(): FarLook;
  change(list: FarMac[]): void;
  wake: Wake;
  storage?: ConstructorParameters<typeof FarBook>[1];
  hidden?: boolean;
  dns?: Run;
  clip?: ConstructorParameters<typeof FarClips>[0];
}

export function setupFar(options: Options) {
  const book = new FarBook(options.home, options.storage ?? safeStorage);
  const nearby = new Nearby(() => options.change(list()), options.dns);
  const list = () => book.list(key => !!nearby.get(key));
  const watch = () => nearby.watch(book.locators());
  watch();
  const windows = new Map<string, BrowserWindow>();
  // 指定了数据目录的是在试跑，不碰人真的剪贴板。
  const board: Board = { bin: path.resolve(options.dir, "../../native/clip/dist/sp-clip"),
    ...(process.env.SHARK_HOME ? { privateName: randomUUID() } : { general: true as const }) };
  const clips = new FarClips(options.clip ?? { home: options.home, board });
  const wake = (id: string) => options.wake.request(id, [...new Set(book.get(id).nets?.map(n => n.mac))]);
  const title = (id: string) => {
    const m = book.get(id);
    return m.name + " · " + stageName(m.stage ?? "connecting");
  };
  const changed = (id: string) => {
    windows.get(id)?.setTitle(title(id));
    options.change(list());
  };

  function open(id: string, secret?: string) {
    const m = book.get(id);
    const old = windows.get(id);
    if (old) {
      if (secret && (m.stage === "lost" || m.stage === "closed" || m.stage === "away")) old.destroy();
      else {
        if (!options.hidden) { if (old.isMinimized()) old.restore(); old.show(); old.focus(); }
        return;
      }
    }
    book.stage(id, "connecting");
    const s = session.fromPartition("far-" + randomUUID(), { cache: false });
    let base = m.base, fallback = false, reloading = false;
    const release = isolate(s, options.dir, () => base);
    const w = new BrowserWindow({
      ...placement(m.bounds), show: false, title: title(id), minWidth: 400, minHeight: 340,
      webPreferences: { session: s, preload: path.join(__dirname, "far-pre.cjs"), contextIsolation: true, sandbox: true,
        nodeIntegration: false, spellcheck: false, webviewTag: false, devTools: false },
    });
    windows.set(id, w);
    const c = w.webContents;
    const mine = (e: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent) => windows.get(id) === w && fromFrame(e, c, page);
    const reset = () => { if (!c.isDestroyed()) c.setIgnoreMenuShortcuts(false); };
    // 网页每次建立 WebSocket 都重新读 base。握手未完成就断开时，下次试原地址。
    c.ipc.on("far:base", e => {
      if (!mine(e)) { e.returnValue = null; return; }
      base = (!fallback && m.device && !pairingNow && nearby.get(m.locator)) || m.base;
      fallback = base !== m.base;
      e.returnValue = base;
    });
    // 口令和钥匙都没有，就是只填了地址：网页会显示配对码。
    let pairingNow = !!secret || !m.device;
    c.ipc.on("far:init", e => {
      reloading = false;
      if (!mine(e)) { e.returnValue = null; return; }
      e.returnValue = { id, name: m.name, base: m.base, secret, device: secret ? undefined : m.device, look: options.look(), quality: book.quality, clip: clips.on };
      secret = undefined;
    });
    c.ipc.handle("far:remote-wake", e => mine(e) ? wake(id) : { sent: 0 });
    c.ipc.handle("far:clip-write", (e, value: unknown) => mine(e) && clips.write(id, value));
    c.ipc.on("far:event", (e, op, value) => {
      if (!mine(e)) return;
      if (reloading) return;
      // 附近的门可能是冒名的。握手前的 forgotten 不能让它删掉已保存的钥匙。
      if (base !== m.base && (op === "lost" || (op === "stage" && value === "lost"))) {
        reloading = true;
        fallback = true;
        c.reload();
        return;
      }
      switch (op) {
        case "keys": c.setIgnoreMenuShortcuts(value === true && w.isFocused()); return;
        case "full": if (typeof value === "boolean") w.setFullScreen(value); return;
        case "quality": book.keepQuality(value); return;
        case "keep": book.keep(id, value?.device, value?.near); pairingNow = false; watch(); break;
        case "lost": book.stage(id, "lost"); watch(); break;
        case "nets": book.nets(id, value); break;
        case "stage":
          book.stage(id, value);
          if (value === "live") fallback = false;
          if (value === "lost") watch();
          break;
        default: return;
      }
      if (m.stage === "live") clips.join(id, v => { if (!c.isDestroyed()) c.send("far:clip", v); });
      else { reset(); clips.leave(id); }
      changed(id);
    });
    const download = (e: Electron.Event, item: Electron.DownloadItem, source: Electron.WebContents) => {
      if (source !== c || !item.getURL().startsWith("blob:")) return e.preventDefault();
      const name = path.basename(item.getFilename());
      item.setSaveDialogOptions({ defaultPath: path.join(app.getPath("downloads"), !name || /^\.+$/.test(name) ? "download" : name) });
    };
    s.on("will-download", download);
    c.on("will-frame-navigate", e => e.preventDefault());
    c.on("will-redirect", e => e.preventDefault());
    c.on("will-attach-webview", e => e.preventDefault());
    c.setWindowOpenHandler(() => ({ action: "deny" }));
    c.on("console-message", e => e.preventDefault());
    c.on("page-title-updated", e => e.preventDefault());
    c.on("render-process-gone", () => { if (!w.isDestroyed()) w.destroy(); });
    w.on("blur", reset);
    c.on("did-start-loading", reset);
    const capture = () => { if (!w.isDestroyed()) m.bounds = w.getNormalBounds(); };
    w.on("move", capture).on("resize", capture).on("close", () => { reset(); capture(); });
    w.once("closed", () => {
      secret = undefined;
      s.off("will-download", download);
      release();
      options.wake.cancel(id);
      if (windows.get(id) !== w) return;
      clips.leave(id);
      windows.delete(id);
      delete m.stage;
      book.save();
      changed(id);
    });
    if (!options.hidden) w.once("ready-to-show", () => w.show());
    void w.loadURL(page).catch(() => { if (!w.isDestroyed()) w.destroy(); });
    changed(id);
  }

  const api: Omit<FarShell, "onChange"> = {
    list: async () => list(),
    add: async link => {
      const { base, secret } = pairing(link);
      const m = book.add(base);
      open(m.id, secret);
      return list().find(x => x.id === m.id)!;
    },
    open: async id => open(id),
    rename: async (id, name) => { book.rename(id, name); changed(id); },
    forget: async id => { windows.get(id)?.destroy(); options.wake.cancel(id); book.forget(id); watch(); changed(id); },
    wake,
  };
  return {
    api,
    look() { for (const [id, w] of windows) { w.setTitle(title(id)); w.webContents.send("far:look", options.look()); } },
    disconnect() { for (const w of windows.values()) if (w.isFocused()) { w.close(); break; } },
    dispose() { nearby.close(); this.close(); void clips.close(); },
    close() { for (const w of windows.values()) w.destroy(); options.wake.cancel(); },
  };
}
