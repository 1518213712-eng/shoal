// 外壳：开窗口、起后台、把口令交给自己的窗口，再管几样只有系统能给的东西（选文件、通知、截屏）。业务都在后台。
//
// 口令只走两条路：进程间消息给后台，预加载脚本给自己的窗口。不进环境变量、不进地址、不进日志。
// 窗口只加载自己起的那个后台：等它报「好了」再开，别人先占着端口装成后台也骗不到口令。
import { app, BrowserWindow, desktopCapturer, dialog, ipcMain, Menu, nativeTheme, Notification, powerMonitor, powerSaveBlocker, screen, session, shell, systemPreferences, type IpcMainEvent, type IpcMainInvokeEvent } from "electron";
import { execFile, fork, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { buildOf, leftAt, type Left } from "../../shared/hub";
import { kindOf, runs } from "../../shared/files";
import { lang, setLang, t } from "../../product/i18n";
import { hueOf, tintOf, type Water } from "../../shared/waters";
import type { Info } from "../../hub/src/disk";
import type { Settings } from "../../shared/contract";
import type { RemoteStage } from "../../shared/remote";
import { isSite } from "../../shared/web";
import { registerFar, setupFar } from "./far";
import { reportPower, Wake } from "./power";
import { glanceMenu } from "./glance";
import type { GlanceReply, ToShell, RemoteNotice, PermissionFocus } from "../../product/shell";
import { fits, keep } from "./term";
import { askWeb, closeWeb, forgetWeb, openWeb, setupWeb } from "./web";
import { CaptureLifetime } from "./capture-lifetime";
import { busyStatus, forceKillAllowed, restartAllowed, safeSend, shouldPromptForBusy, copyOut, saveName, trayFile } from "./main-reliability";

const ROOT = path.resolve(__dirname, "../.."), HOME = process.env.SHARK_HOME || path.join(os.homedir(), ".sharkpool"), OWN = path.join(ROOT, "native/own/dist/sp-own");
/** 每起一次后台换一把：后台要是被人弄死、端口被占去装成它，旧口令拿到也没用。 */
let key = "";
// 改名群游（Shoal）以后，登录过的官网、窗口位置都还在原来的「Shark Pool」目录里，接着用它
app.setName("Shoal");
registerFar();
if (!process.env.SHARK_HOME) app.setPath("userData", path.join(app.getPath("appData"), "Shark Pool"));
// 测试时窗口的记录也跟着临时目录走，不碰正式的
if (process.env.SHARK_HOME) app.setPath("userData", path.join(HOME, "shell"));
// 手机看画面要跟手：让对方收到一帧就放，不为了匀速再攒几十毫秒。停下来补的那张原画很大，攒法会被它带偏，之后每次点击都跟着慢。
// 对方那头不用改，网页和 App 都认。量法见 tools/try/crisp.mjs，加 --plain 就是不带这一条
app.commandLine.appendSwitch("force-fieldtrials", "WebRTC-ForceSendPlayoutDelay/min_ms:0,max_ms:0/");
// 装好的应用不许带调试口打开：连上调试口就能拿到窗口里的口令，替用户点「允许」
if (app.isPackaged && process.argv.some((a) => /^--(remote-debugging|inspect|js-flags)/.test(a))) app.exit(1);
/** 这一个是还在干活的后台拉起来的（hub/src/index.ts）：人打开的那一个要退掉，锁可能晚一点才放。 */
const adopted = process.env.SHARK_ADOPT === "1" && !!process.send; delete process.env.SHARK_ADOPT;
const snooze = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
let only = app.requestSingleInstanceLock(); for (let i = 0; !only && adopted && i < 30; i++) { snooze(200); only = app.requestSingleInstanceLock(); }
if (!only) app.exit(0);

let win: BrowserWindow | undefined, eye: BrowserWindow | undefined, hub: Hub | undefined, port = 0, leaving = false, quitting = false, falls = 0, restart: NodeJS.Timeout | undefined, dark = true, follow = false;
/** 后台：自己起的，或者接回来的（它一直在干活，是它把这个外壳拉起来的）。 */
interface Hub { readonly connected: boolean; send(m: object): void; kill(s?: NodeJS.Signals): void; on(e: "message", fn: (m: Said) => void): unknown; off(e: "message", fn: (m: Said) => void): unknown; gone(fn: () => void): void }
let far: ReturnType<typeof setupFar> | undefined, stopPower: (() => void) | undefined;
const widget = process.platform === "darwin" ? glanceMenu(HOME, () => { if (!leaving) menu(); }, () => {
  // 远程电脑有独立窗口。只唤起自己的窗口，不把快捷键发给当前焦点。
  if (!port || leaving) return;
  if (!win) open();
  show();
  if (win?.webContents.getURL().startsWith(origin() + "/")) win.webContents.send("glance:change");
}, () => log("shell: could not save widget preference")) : undefined;
const wake = new Wake(message => { if (hub?.connected && port && !leaving) hub.send(message); });
let heartbeat: NodeJS.Timeout | undefined;
function monitor(current: Hub) {
  clearInterval(heartbeat);
  let last = performance.now(), asking = false;
  current.on("message", () => { last = performance.now(); });
  heartbeat = setInterval(async () => {
    if (current !== hub || leaving || asking) return;
    if (performance.now() - last < 15000) {
      if (port && current.connected) current.send({ t: "ping" });
      return;
    }
    asking = true;
    const options: Electron.MessageBoxOptions = { type: "warning", message: t("后台已有 15 秒没有回应"),
      buttons: [t("重开后台"), t("继续等待")], defaultId: 1, cancelId: 1 };
    const result = await (win ? dialog.showMessageBox(win, options) : dialog.showMessageBox(options));
    if (current !== hub || leaving) return;
    asking = false;
    if (result.response || performance.now() - last < 15000) { last = performance.now(); return; }
    // 旧进程可能停在内核里，发出终止信号后就放开，迟到的 ready 和 exit 都忽略。
    hub = undefined;
    current.kill("SIGKILL");
    detach();
    watch("off");
    port = 0;
    void win?.loadURL(waiting());
    void startHub(0);
  }, 1000);
}
function connected() {
  stopPower?.();
  const current = hub;
  widget?.attach(m => { if (current === hub && current?.connected) current.send(m); }, { lang: lang(), dark });
  stopPower = reportPower(powerMonitor, message => { if (current?.connected && !leaving) current.send(message); });
  open();
}
function detach() {
  widget?.detach();
  clearInterval(heartbeat);
  stopPower?.(); stopPower = undefined;
  far?.close();
}
const origin = () => `http://127.0.0.1:${port}`;

// ---------- 日志 ----------
const logAt = path.join(HOME, "logs", "shark.log");
fs.mkdirSync(path.dirname(logAt), { recursive: true, mode: 0o700 });
const log = (s: string) => {
  try { if ((fs.statSync(logAt, { throwIfNoEntry: false })?.size ?? 0) > 5 << 20) fs.renameSync(logAt, `${logAt}.1`); fs.appendFileSync(logAt, s.endsWith("\n") ? s : `${s}\n`, { mode: 0o600 }); } catch { /* 写不了日志不该影响用 */ }
};

// ---------- 后台 ----------
/** 从访达打开时 PATH 只有系统那几个目录，装在 homebrew、nvm 里的命令行和 node 都找不到。问一次用户自己的终端。 */
const userPath = () => new Promise<string>((done) => {
  const base = [process.env.PATH, "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin", path.join(os.homedir(), ".local/bin")].filter(Boolean).join(":");
  // 也断开系统权限：终端的启动脚本谁都能改，不能让它带着应用的权限跑
  const c = execFile(OWN, [process.env.SHELL || "/bin/zsh", "-ilc", 'printf "<<%s>>" "$PATH"'], { timeout: 5000, killSignal: "SIGKILL", env: { ...process.env, TERM: "dumb" } }, (_e, out) => {
    const mine = /<<(.*?)>>/.exec(String(out))?.[1] ?? "";
    done([...new Set(`${mine}:${base}`.split(":").filter((x) => path.isAbsolute(x)))].join(":"));
  });
  c.stdin?.end();
});
/**
 * 系统只把「自己开口要过」的应用列进辅助功能、屏幕录制的名单。原来只由遥控的辅助程序开口，名单里一直没有群游
 * （2026-12-18 用户撞到的：点了「前往开启」，系统设置里找不到它）。所以主进程自己再要一次，系统才会把「群游」登记进去。
 * 只有用户在「手机」页点了按钮才会走到这里；开关仍然要用户自己在系统设置里打开。
 */
function askPerm(what: unknown) {
  try {
    if (what === "input") systemPreferences.isTrustedAccessibilityClient(true);
    else if (what === "screen") void desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: 1, height: 1 } }).catch(() => {});
  } catch (e) { log(`shell: ask ${String(what)} ${(e as Error).message}`); }
}
async function startHub(at?: number) {
  const env: NodeJS.ProcessEnv = { ...process.env, ...(process.env.SHARK_HOME ? {} : { SHARK_REAL: "1" }), PATH: await (seen ??= userPath()), ELECTRON_RUN_AS_NODE: "1", SHARK_ROOT: ROOT, SHARK_HOME: HOME, SHARK_LANG: /^zh/i.test(app.getPreferredSystemLanguages()[0] ?? "zh") ? "zh" : "en" };
  if (leaving) return;
  // 拉起 agent 时经过它，断开应用的系统权限（native/own/own.c）。开发时没编出来就不设，那时进程本来也不带权限
  if (app.isPackaged || fs.existsSync(OWN)) env.SHARK_OWN = OWN;
  // 从终端里打开时可能带着这个：关掉证书校验的开关不该传给要联网的后台
  delete env.NODE_TLS_REJECT_UNAUTHORIZED;
  if (at !== undefined) env.SHARK_PORT = String(at);
  const c = fork(path.join(ROOT, "hub/dist/hub.mjs"), [], { execPath: process.execPath, env, detached: true, stdio: ["ignore", "pipe", "pipe", "ipc"] }), born = Date.now();
  hub = mineHub(c); const me = hub; monitor(me); key = randomBytes(32).toString("hex");
  c.stdout!.on("data", (b: Buffer) => log(b.toString())); c.stderr!.on("data", (b: Buffer) => log(b.toString()));
  c.on("message", (m: Said) => {
    if (hub !== me) return;
    if (m.t === "key?" && !leaving) hub?.send({ key });
    if (m.t === "ready" && m.port && !leaving) { port = m.port; log(`shell: hub ready on ${port}`); connected(); }
    if (!leaving) hear(m);
    if (m.t === "failed" && !leaving) c.removeAllListeners("exit").on("exit", () => { if (leaving || hub !== me) return; clearInterval(heartbeat); if (m.why === "EADDRINUSE" && at !== 0) void startHub(0); else fail(); });
  });
  c.on("error", (e) => log(`shell: hub ${e.message}`));
  c.once("disconnect", () => { if (me === hub) { widget?.detach(); watch("off"); } });
  c.on("exit", (code, sig) => { if (me === hub) fell(born, `${code ?? sig}`); });
}
type Said = Partial<Omit<ToShell, "t"> & RemoteNotice> & { t?: string; port?: number; pid?: number; key?: string; why?: string; settings?: Settings; sites?: unknown; request?: string; files?: (Info | null)[]; perm?: unknown };
function hear(m: Said) {
  if (m.t === "glance") widget?.receive(m as GlanceReply);
  if (m.t === "woke" && m.n !== undefined && m.sent !== undefined) wake.reply({ t: "woke", n: m.n, sent: m.sent });
  if (m.t === "settings" && m.settings) dress(m.settings);
  if (m.t === "remote" && m.stage) watch(m.stage, m.idle, m.capture);
  if (m.t === "web?") askWeb(m.sites, m.request);
  if (m.t === "perm") askPerm(m.perm);
}
/** 后台没了：再起一个。没做完的活由新的那个自动接上。 */
function fell(born: number, how: string) {
  if (leaving) return;
  detach();
  log(`shell: hub exited ${how}`); watch("off");
  // 先离开旧地址：页面断了会自己重连，这时那个端口上是谁说不准
  const was = port; port = 0; void win?.loadURL(waiting());
  falls = Date.now() - born > 60000 ? 1 : falls + 1;
  if (falls > 3) return fail();
  clearTimeout(restart);
  restart = setTimeout(() => { restart = undefined; if (restartAllowed(leaving)) void startHub(was || undefined); }, 500 * falls);
}
const mineHub = (c: ChildProcess): Hub => ({
  get connected() { return c.connected; },
  send: (m) => {
    if (!c.connected) return;
    safeSend(c.send.bind(c) as unknown as (message: object, callback: (error?: Error | null) => void) => void, m, (e) => log(`shell: hub send ${e.message}`));
  },
  kill: (s) => { try { c.kill(s); } catch (e) { log(`shell: hub kill ${(e as Error).message}`); } },
  on: (e, fn) => c.on(e, fn as (m: unknown) => void), off: (e, fn) => c.off(e, fn as (m: unknown) => void), gone: (fn) => { if (c.exitCode !== null || c.signalCode !== null) fn(); else c.once("exit", fn); }
});
/** 被后台拉起来的：它把口令和端口当面交过来，接着用同一个后台。 */
function join() {
  const born = Date.now(); let pid = 0;
  hub = {
    get connected() { return process.connected; },
    send: (m) => {
      if (!process.connected || !process.send) return;
      safeSend((message, callback) => process.send!(message, undefined, undefined, callback), m, (e) => log(`shell: hub send ${e.message}`));
    },
    kill: (s) => { if (pid) try { process.kill(pid, s); } catch { /* 已经没了 */ } },
    on: (e, fn) => process.on(e, fn as never), off: (e, fn) => process.off(e, fn as never), gone: (fn) => { if (!process.connected) fn(); else process.once("disconnect", fn); }
  };
  const me = hub; monitor(me);
  process.on("message", (m: Said) => {
    if (hub !== me) return;
    if (!leaving && m?.t === "adopt" && m.key && m.port) { key = m.key; port = m.port; pid = m.pid ?? 0; log(`shell: back to the running hub on ${port}`); connected(); }
    if (!leaving) hear(m);
  });
  process.on("disconnect", () => { if (hub === me) fell(born, "gone"); });
  if (process.send) safeSend((message, callback) => process.send!(message, undefined, undefined, callback), { t: "hello" }, (e) => log(`shell: hello ${e.message}`));
}
/**
 * 上次窗口没了、后台还在干活：请它把窗口拉起来，自己退掉。口令只在它手里，也只能由它当面交给自己拉起来的窗口。
 * 应用更新过的不接：让旧的停下，新的起来以后把没做完的接上。
 */
type RejoinResult = "adopted" | "none" | "blocked";
async function rejoin(): Promise<RejoinResult> {
  let l: Left; try { l = JSON.parse(fs.readFileSync(leftAt(HOME), "utf8")) as Left; } catch { return "none"; }
  if (!Number.isInteger(l.port) || !Number.isInteger(l.pid) || l.pid < 2) return "none";
  const same = l.build === buildOf(path.join(ROOT, "hub/dist/hub.mjs"));
  try {
    const r = await fetch(`http://127.0.0.1:${l.port}/${same ? "wake" : "wake?look"}`, { method: "POST", signal: AbortSignal.timeout(3000) }), v = (await r.json()) as { pid?: number; build?: string };
    if (!r.ok || v.pid !== l.pid) return "none";
    if (same) return "adopted";
    log("shell: the running hub is an older build, taking over");
    try { process.kill(l.pid, "SIGTERM"); } catch { return "none"; }
    for (let i = 0; i < 40; i++) { await new Promise((ok) => setTimeout(ok, 200)); try { process.kill(l.pid, 0); } catch { return "none"; } }
    // 进程号可能已经被别的程序复用。只有旧后台再次用同一端口报出同一个 pid，才允许强杀。
    let isOurHub = false;
    try {
      const check = await fetch(`http://127.0.0.1:${l.port}/wake?look`, { method: "POST", signal: AbortSignal.timeout(1000) });
      const value = (await check.json()) as { pid?: number; build?: string };
      isOurHub = check.ok && value.pid === l.pid;
    } catch { /* 无法确认身份时不能杀进程号 */ }
    let alive = true; try { process.kill(l.pid, 0); } catch { alive = false; }
    if (forceKillAllowed(alive, isOurHub)) {
      try { process.kill(l.pid, "SIGKILL"); } catch { /* 进程刚好退出 */ }
      for (let i = 0; i < 20; i++) { await new Promise((ok) => setTimeout(ok, 200)); try { process.kill(l.pid, 0); } catch { return "none"; } }
    }
    dialog.showMessageBoxSync({ type: "warning", message: t("旧版后台还没有退出"), detail: t("为避免两个后台同时写数据，这次先不启动。请稍后再打开，仍然这样就重启电脑"), buttons: [t("退出")] });
    return "blocked";
  } catch { /* 它已经不在了 */ }
  return "none";
}
let seen: Promise<string> | undefined;
let water: Water = "tide", firstWindow = true;
const background = () => tintOf(hueOf(water), dark).bg;
const waiting = () => `data:text/html;charset=utf-8,${encodeURIComponent(`<body style="margin:0;height:100vh;display:grid;place-items:center;background:${background()};color:#8a919c;font:14px -apple-system">${t("后台服务中断，正在重启")}</body>`)}`;
function fail() {
  const n = dialog.showMessageBoxSync({ type: "warning", message: t("后台服务启动失败"), detail: t("请重试，仍失败请查看日志"), buttons: [t("重试"), t("查看日志"), t("退出")], defaultId: 0, cancelId: 2 });
  if (n === 0 && !leaving) { falls = 0; void startHub(); } else { if (n === 1) shell.showItemInFolder(logAt); leaving = true; clearTimeout(restart); restart = undefined; app.quit(); }
}
const ask = (what: string, back: string) => new Promise<{ n?: number; known: boolean }>((done) => {
  const c = hub; if (!c?.connected) return done({ known: false });
  let ended = false;
  const finish = (r: { n?: number; known: boolean }) => { if (ended) return; ended = true; c.off("message", back1); done(r); };
  const back1 = (m: { t?: string; n?: unknown }) => { if (m.t === back) { const status = busyStatus({ t: m.t, n: m.n }); finish(status.known ? { known: true, n: status.count } : { known: false }); } };
  c.on("message", back1); c.send({ t: what }); setTimeout(() => finish({ known: false }), 1500);
});

// ---------- 主窗口 ----------
const boxAt = () => path.join(app.getPath("userData"), "window.json");
function bounds(): Partial<Electron.Rectangle> {
  try {
    const b = JSON.parse(fs.readFileSync(boxAt(), "utf8")) as Electron.Rectangle, a = screen.getDisplayMatching(b).workArea;
    // 上次那块屏幕拔了，窗口会开在看不见的地方
    if ([b.x, b.y, b.width, b.height].every(Number.isFinite) && b.x < a.x + a.width - 80 && b.x + b.width > a.x + 80 && b.y >= a.y - 4 && b.y < a.y + a.height - 80) return b;
  } catch { /* 第一次打开 */ }
  const { width, height } = screen.getPrimaryDisplay().workAreaSize;
  return { width: Math.min(1480, width - 60), height: Math.min(940, height - 40) };
}
function open() {
  if (win) { if (win.webContents.getURL().startsWith(`${origin()}/`)) return; void win.loadURL(`${origin()}/`); return; }
  const w = (win = new BrowserWindow({
    ...bounds(), minWidth: 720, minHeight: 520, show: false, title: t("群游"), titleBarStyle: "hiddenInset", trafficLightPosition: { x: 27, y: 27 }, backgroundColor: background(),
    webPreferences: { preload: path.join(__dirname, "preload.cjs"), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
  }));
  fence(w);
  w.on("focus", () => {
    if (win === w && port && !leaving && hub?.connected) hub.send({ t: "permission-focus" } satisfies PermissionFocus);
  });
  w.on("query-session-end", leaveForSystem);
  // 测试时（临时目录）不抢用户的焦点
  w.once("ready-to-show", () => (process.env.SHARK_HOME ? w.showInactive() : w.show()));
  let t0: NodeJS.Timeout | undefined;
  const save = () => { clearTimeout(t0); t0 = setTimeout(() => { if (!w.isDestroyed() && !w.isFullScreen() && !w.isMinimized()) fs.writeFile(boxAt(), JSON.stringify(w.getBounds()), () => {}); }, 400); };
  w.on("resize", save).on("move", save);
  w.on("enter-full-screen", () => w.webContents.send("full", true)).on("leave-full-screen", () => w.webContents.send("full", false));
  // 点红点只是收起来：活还在做，点程序坞图标回来
  w.on("close", (e) => { if (leaving) return; e.preventDefault(); if (w.isFullScreen()) { w.once("leave-full-screen", () => w.hide()); w.setFullScreen(false); } else w.hide(); });
  w.on("closed", () => { if (win === w) win = undefined; });
  w.webContents.on("render-process-gone", (_e, d) => { log(`shell: page gone ${d.reason}`); if (!leaving && d.reason !== "clean-exit") w.reload(); });
  // 首帧早于网页收到 hello，提前给它同一套颜色和语言。重开窗口不再放开屏。
  const start = new URLSearchParams({ water, theme: dark ? "dark" : "light", lang: lang() });
  if (firstWindow) start.set("boot", "1");
  firstWindow = false;
  void w.loadURL(`${origin()}/?${start}`);
}
const show = () => { if (!win) return; if (win.isMinimized()) win.restore(); win.show(); win.focus(); };
/** 窗口只待在自己的页面上：别的网址一律交给浏览器，新窗口不开。 */
function fence(w: BrowserWindow) {
  const out = (u: string) => { if (/^https?:\/\//i.test(u) && !u.startsWith(`${origin()}/`)) void shell.openExternal(u); };
  w.webContents.on("will-navigate", (e, u) => { if (!u.startsWith(`${origin()}/`)) { e.preventDefault(); out(u); } });
  w.webContents.on("will-redirect", (e, u) => { if (!u.startsWith(`${origin()}/`)) e.preventDefault(); });
  w.webContents.on("will-attach-webview", (e) => e.preventDefault());
  w.webContents.setWindowOpenHandler(({ url }) => { out(url); return { action: "deny" }; });
}
function dress(s: Settings) { water = s.water ?? "tide"; setLang(s.lang); if (!follow) dark = s.theme !== "light"; tint(); menu(); }
/** 跟随系统时不锁颜色，网页才问得到系统真正的深浅。 */
function tint() { widget?.style({ dark, lang: lang() }); nativeTheme.themeSource = follow ? "system" : dark ? "dark" : "light"; win?.setBackgroundColor(background()); far?.look(); }

// ---------- 截屏小窗：手机要看画面的时候才开，断了就关，屏幕录制的小点跟着灭 ----------
// 电脑睡不睡归后台管（hub/src/power/awake.ts），屏幕黑不黑归输入助手管：只有它知道有没有人在看画面。
const capture = new CaptureLifetime(look, () => {
  const old = eye;
  eye = undefined;
  old?.destroy();
});
let activity: number | undefined;
function watch(stage: RemoteStage, idle = false, screenNeeded = false) {
  // 隐藏的采集页没有可见窗口。只在手机前台时阻止应用暂停，屏幕仍可熄灭。
  const active = stage === "live" && !idle;
  if (active && activity === undefined) activity = powerSaveBlocker.start("prevent-app-suspension");
  if (!active && activity !== undefined) {
    powerSaveBlocker.stop(activity);
    activity = undefined;
  }
  eye?.webContents.setBackgroundThrottling(!active);
  capture.watch(stage, idle, screenNeeded);
}
function look() {
  const w = (eye = new BrowserWindow({
    show: false, width: 320, height: 200, skipTaskbar: true, focusable: false,
    // 画面流过不了隔离层，这个窗口只能让预加载脚本和页面待在一起；它只装自己那一页，别处去不了
    webPreferences: { preload: path.join(__dirname, "eye.cjs"), contextIsolation: false, sandbox: true, nodeIntegration: false, backgroundThrottling: activity === undefined, partition: "eye" },
  }));
  fence(w);
  w.webContents.session.setPermissionRequestHandler((_w, p, done) => done(p === "display-capture" || p === "media"));
  w.webContents.session.setDisplayMediaRequestHandler((_q, done) => { void pickScreen().then((s) => done(s ? { video: s } : {}), () => done({})); });
  w.webContents.on("render-process-gone", (_e, d) => { if (eye === w) { log(`shell: capture gone ${d.reason}`); w.destroy(); } });
  w.on("closed", () => { if (eye === w) { eye = undefined; capture.lost(); } });
  void w.loadURL(`${origin()}/capture/index.html`);
}
let wanted = "";
/** 没有屏幕录制权限时不去碰：一碰系统就弹窗，该不该弹由用户在「手机」页里点。 */
const granted = () => systemPreferences.getMediaAccessStatus("screen") === "granted";
const pickScreen = async () => { if (!granted()) return; const l = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: 0, height: 0 } }); return l.find((s) => s.display_id === wanted) ?? l[0]; };
const fromEye = (e: IpcMainEvent | IpcMainInvokeEvent) => !!eye && e.sender === eye.webContents && e.senderFrame === eye.webContents.mainFrame && e.senderFrame.url.startsWith(`${origin()}/capture/`);
ipcMain.on("eye", (e) => { e.returnValue = fromEye(e) ? { url: `ws://127.0.0.1:${port}/capture`, protocols: ["shark", `key.${key}`] } : null; });
ipcMain.handle("eye:screens", (e) => {
  if (!fromEye(e)) throw new Error("no");
  if (!granted()) throw new Error("permission");
  return screen.getAllDisplays().map((d, i) => ({ id: String(d.id), name: d.label || `${i + 1}`, w: d.size.width, h: d.size.height }));
});
ipcMain.handle("eye:want", (e, id: unknown) => { if (!fromEye(e)) throw new Error("no"); wanted = String(id); });
const screens = () => eye?.webContents.send("screens");

// ---------- 窗口要的几样东西 ----------
const mine = (e: IpcMainEvent | IpcMainInvokeEvent) => !!win && e.sender === win.webContents && e.senderFrame === win.webContents.mainFrame && e.senderFrame.url.startsWith(`${origin()}/`);
const on = (name: string, fn: (...a: never[]) => unknown) => ipcMain.handle(name, (e, ...a) => { if (!mine(e)) throw new Error("no"); return fn(...(a as never[])); });
const text = (v: unknown, n: number) => (typeof v === "string" ? v.slice(0, n) : "");
// 系统对话框以外的检查和后台共用同一个卷状态，外壳不再自行查盘。
function inspect(paths: string[]) {
  return new Promise<(Info | null)[]>(resolve => {
    const current = hub;
    if (!current?.connected) return resolve([]);
    const request = randomBytes(16).toString("hex");
    const finish = (files: (Info | null)[]) => {
      clearTimeout(timer);
      current.off("message", receive);
      resolve(files);
    };
    const receive = (m: Said) => { if (m.t === "inspected" && m.request === request) finish(m.files ?? []); };
    const timer = setTimeout(() => finish([]), 6500);
    current.on("message", receive);
    current.send({ t: "inspect", request, paths });
  });
}
const folder = async (v: unknown) => {
  const p = text(v, 4096);
  return p && path.isAbsolute(p) && (await inspect([p]))[0]?.dir ? p : undefined;
};
const browserSecret = /(?:^|[-_.])(credentials?|secrets?|passwords?|tokens?|id_rsa|private[-_]?key|service[-_]?account)(?:$|[-_.])/i;
const browserSafePath = async (value: unknown, rootValue: unknown): Promise<string | undefined> => {
  const file = text(value, 4096), root = text(rootValue, 4096);
  if (!file || !root || !path.isAbsolute(file) || !path.isAbsolute(root)) return;
  try {
    const basePath = path.resolve(root), requested = path.resolve(file);
    const [dir, target] = await inspect([basePath, requested]);
    if (!dir?.dir || !target?.file) return;
    const base = dir.real;
    if (base === path.parse(base).root || base === os.homedir()) return;
    const inside = (baseDir: string, p: string) => {
      const rel = path.relative(baseDir, p);
      return !!rel && !rel.startsWith("..") && !path.isAbsolute(rel) && !rel.split(path.sep).some(part => /^\./.test(part) || browserSecret.test(part));
    };
    if (!inside(basePath, requested)) return;
    const real = target.real;
    if (!inside(base, real)) return;
    return real;
  } catch { return; }
};
ipcMain.on("glance:take", e => { e.returnValue = !leaving && port && mine(e) ? widget?.take() ?? null : null; });
ipcMain.on("key", (e) => { e.returnValue = mine(e) ? key : ""; });
on("folder", async (o: { title?: string; at?: string }) => {
  const r = await dialog.showOpenDialog(win!, { message: text(o?.title, 100), defaultPath: await folder(o?.at), properties: ["openDirectory", "createDirectory"] }), p = r.filePaths[0];
  if (r.canceled || !p) return null;
  // 项目里已经写好的说明，建项目时问要不要一起带上
  const names = ["AGENTS.md", "CLAUDE.md", "GEMINI.md", "README.md"];
  const info = await inspect(names.map(f => path.join(p, f)));
  const reads = names.filter((_, i) => info[i]?.file);
  return { path: p, name: path.basename(p), reads };
});
on("files", async (o: { title?: string; at?: string }) => (await dialog.showOpenDialog(win!, { message: text(o?.title, 100), defaultPath: await folder(o?.at), properties: ["openFile", "openDirectory", "multiSelections"] })).filePaths);
on("image", async (b: ArrayBuffer, type: string) => {
  const ext = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp" }[text(type, 40)];
  if (!ext || !(b instanceof ArrayBuffer)) throw new Error(t("不支持该图片格式"));
  if (b.byteLength > 20 << 20) throw new Error(t("图片超过 20 MB，无法附加"));
  const dir = path.join(HOME, "pasted"), at = path.join(dir, `${new Date().toISOString().slice(0, 10)}-${randomBytes(4).toString("hex")}.${ext}`);
  await fs.promises.mkdir(dir, { recursive: true, mode: 0o700 }); await fs.promises.writeFile(at, Buffer.from(b), { mode: 0o600 });
  return at;
});
// 登录官网读额度（web.ts）：站点名先验过
on("web", (site: unknown) => { if (isSite(site)) openWeb(site); });
on("web:out", (site: unknown) => { if (isSite(site)) forgetWeb(site); });
on("open", (u: string) => { if (/^https?:\/\//i.test(text(u, 4096))) void shell.openExternal(u); });
// 只响应页面明确点出的动作。网址只允许 http(s)，本地文件必须在当前项目根内。
on("browser", async (u: unknown, root: unknown) => {
  const value = text(u, 4096);
  let target: string;
  if (/^https?:\/\//i.test(value)) {
    try {
      const url = new URL(value);
      if (!url.hostname || url.username || url.password) return "bad";
      target = url.href;
    } catch { return "bad"; }
  }
  else {
    const real = await browserSafePath(value, root);
    if (!real) return "gone";
    target = pathToFileURL(real).href;
  }
  try { await shell.openExternal(target); return "ok"; } catch { return "bad"; }
});
on("file", async (p: unknown, how: unknown) => {
  if (typeof p !== "string" || p.length > 4096 || !path.isAbsolute(p)) return "gone";
  const [s] = await inspect([p]); if (!s) return "gone";
  if (how === "look") { win?.previewFile(p, path.basename(p)); return "ok"; }
  if (how === "show") { shell.showItemInFolder(p); return "ok"; }
  // 双击就会跑起来的不替人开：文件是 agent 写的，跑不跑由人在访达里决定
  if (runs(p) || (s.file && !kindOf(p) && (s.mode ?? 0) & 0o111)) { shell.showItemInFolder(p); return "held"; }
  if (await shell.openPath(p)) { shell.showItemInFolder(p); return "shown"; }
  return "ok";
});
// 中转站里的文件往外拖。别处的路径、链接一概不认，界面被人钻了空子也拖不走别的文件。
on("drag", async (p: unknown) => {
  const file = await trayFile(HOME, p); if (!file) return;
  const icon = await app.getFileIcon(file, { size: "normal" });
  if (win) win.webContents.startDrag({ file, icon });
});
// 「存到…」：用系统的存储面板复制一份。规矩和往外拖一样，页面说的名字只拿来预填。
on("saveAs", async (p: unknown, name: unknown) => {
  const file = await trayFile(HOME, p); if (!file || !win) return "gone";
  const r = await dialog.showSaveDialog(win, { defaultPath: path.join(app.getPath("downloads"), saveName(name, file)), properties: ["createDirectory", "showOverwriteConfirmation"] });
  if (r.canceled || !r.filePath) return "no";
  // 面板开着的时候可能被清掉、换掉了，再核一遍
  const now = await trayFile(HOME, p); if (!now) return "gone";
  try { await copyOut(now, r.filePath); return "ok"; }
  catch (e) { log(`shell: save ${(e as NodeJS.ErrnoException).code ?? "failed"}`); return "fail"; }
});
// 对话里的命令，人点了「在终端中运行」才到这儿
on("run", async (cmd: unknown, cwd: unknown) => {
  if (!fits(cmd)) return "bad";
  const at = await folder(cwd); if (!at) return "gone";
  return new Promise((r) => execFile("/usr/bin/open", ["-b", "com.apple.Terminal", keep(path.join(HOME, "term"), cmd, at)], (e) => { if (e) log(`shell: terminal ${e.message.split("\n")[0]}`); r(e ? "fail" : "ok"); }));
});
on("theme", (d: boolean, auto: boolean) => { dark = d === true; follow = auto === true; tint(); });
on("notify", (title: string, body: string, talk?: string) => {
  if (win?.isFocused() || !Notification.isSupported()) return;
  const n = new Notification({ title: text(title, 120), body: text(body, 300), silent: false });
  n.on("click", () => { show(); if (talk) win?.webContents.send("go", text(talk, 80)); }); n.show();
});

// ---------- 菜单 ----------
/** 快捷键由页面自己认；菜单里点的时候，替他按一下。 */
const press = (k: string) => () => { show(); win?.webContents.sendInputEvent({ type: "keyDown", keyCode: k, modifiers: ["meta"] }); win?.webContents.sendInputEvent({ type: "keyUp", keyCode: k, modifiers: ["meta"] }); };
function shortcutHelp() {
  const detail = [
    ["⌘N", t("新对话")], ["⌘K", t("搜索")], ["⌘1–9", t("按顺序打开对话")],
    ["⇧⌘[   ⇧⌘]", t("上一段或下一段对话")], ["⌃⌘S", t("收放侧栏")],
    ["⌃⌘P", t("收放池子")], ["⌘.", t("停止")], ["⌘,", t("设置")],
    ["F6   ⇧F6", t("切换区域")], ["⇧F10", t("对话操作")],
  ].map(([key, title]) => key + "    " + title).join("\n");
  void dialog.showMessageBox({ message: t("键盘快捷键"), detail, buttons: [t("完成")] });
}
function menu() {
  const item = (label: string, k: string): Electron.MenuItemConstructorOptions => ({ label, accelerator: `Cmd+${k}`, registerAccelerator: false, click: press(k) });
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: t("群游"), submenu: [{ role: "about", label: t("关于群游") }, { type: "separator" }, item(t("设置"), ","), { type: "separator" }, { role: "hide", label: t("隐藏群游") }, { role: "hideOthers", label: t("隐藏其他") }, { type: "separator" }, { role: "quit", label: t("退出群游") }] },
    { label: t("对话"), submenu: [item(t("新对话"), "N"), item(t("搜索"), "K"), { type: "separator" }, { label: t("断开"), click: () => far?.disconnect() }, { role: "close", label: t("关闭窗口") }] },
    { label: t("编辑"), submenu: [{ role: "undo", label: t("撤销") }, { role: "redo", label: t("重做") }, { type: "separator" }, { role: "cut", label: t("剪切") }, { role: "copy", label: t("复制") }, { role: "paste", label: t("粘贴") }, { role: "selectAll", label: t("全选") }] },
    { label: t("显示"), submenu: [
      ...(widget ? [{ type: "checkbox" as const, label: t("桌面小组件"), checked: widget.checked, enabled: widget.available, click: () => widget.toggle() }, { type: "separator" as const }] : []),
      { role: "reload", label: t("重新加载") }, { role: "zoomIn", label: t("放大") }, { role: "zoomOut", label: t("缩小") }, { role: "resetZoom", label: t("原始大小") }, { type: "separator" }, {
        label: t("收放侧栏"), accelerator: "Ctrl+Cmd+S", registerAccelerator: false,
        click: () => {
          show();
          for (const type of ["keyDown", "keyUp"] as const)
            win?.webContents.sendInputEvent({ type, keyCode: "S", modifiers: ["control", "meta"] });
        },
      }, { role: "togglefullscreen", label: t("全屏") }] },
    { role: "windowMenu", label: t("窗口") },
    { role: "help", label: t("帮助"), submenu: [{ label: t("键盘快捷键"), click: shortcutHelp }] },
  ]));
}

// ---------- 开和关 ----------
app.on("second-instance", show); app.on("activate", show);
app.on("window-all-closed", () => {});
app.on("web-contents-created", (_e, c) => c.on("will-attach-webview", (e) => e.preventDefault()));
app.on("before-quit", (e) => {
  if (leaving) return;
  e.preventDefault();
  if (quitting) return;
  quitting = true;
  void ask("busy?", "busy").then(async (first) => {
    if (leaving) return;
    let status = first.known ? { known: true, count: first.n } : { known: false };
    if (!status.known) {
      const second = await ask("busy?", "busy");
      if (leaving) return;
      status = second.known ? { known: true, count: second.n } : { known: false };
    }
    const n = status.count ?? 0;
    const how = shouldPromptForBusy(status) ? dialog.showMessageBoxSync({ type: "question", message: status.known ? t("仍有 {n} 段对话在执行任务", { n }) : t("无法确认是否还有任务在执行"), detail: status.known ? t("可以只关闭窗口，任务在后台继续，重新打开后回到当前进度") : t("后台没有回应。选「退出，任务继续」不会停掉正在做的事"), buttons: [t("退出，任务继续"), t("停止并退出"), t("取消")], defaultId: 0, cancelId: 2 }) : 1;
    if (how === 2) { quitting = false; return; }
    leaving = true; clearTimeout(restart); restart = undefined; watch("off"); detach(); closeWeb();
    // 后台看到外壳没了、手里还有活，会自己留下
    if (how === 0) return app.quit();
    const c = hub; if (!c) return app.quit();
    const done = () => app.quit(); c.gone(done); if (c.connected) c.send({ t: "bye" }); else c.kill();
    setTimeout(() => { c.kill("SIGKILL"); app.quit(); }, 5000);
  });
});
// 系统关机、重启或注销时不能等待后台回复，也不能弹出退出确认框。
const leaveForSystem = () => { leaving = true; quitting = true; clearTimeout(restart); restart = undefined; watch("off"); detach(); closeWeb(); };
powerMonitor.on("shutdown", leaveForSystem);
/** 贴进来的图存成了文件，对话早过去了还留着：一个月以前的清掉。 */
function tidy() {
  const dir = path.join(HOME, "pasted"), old = Date.now() - 30 * 86400000;
  fs.readdir(dir, (e, l) => { if (!e) for (const f of l) fs.stat(path.join(dir, f), (x, s) => { if (!x && s.isFile() && s.mtimeMs < old) fs.unlink(path.join(dir, f), () => {}); }); });
}
void app.whenReady().then(() => {
  tidy();
  // 页面不要摄像头、麦克风、定位这些；自带的通知走系统的，不走网页的
  session.defaultSession.setPermissionRequestHandler((_w, p, done) => done(p === "clipboard-sanitized-write"));
  session.defaultSession.setPermissionCheckHandler((_w, p) => p === "clipboard-sanitized-write");
  screen.on("display-added", screens).on("display-removed", screens).on("display-metrics-changed", (_e: unknown, _d: unknown, what: string[]) => { if (what.some((x) => x !== "workArea")) screens(); }) /* 程序坞、菜单栏一显一隐也会报 workArea 变了，点个窗口就来一次，和画面无关 */;
  far = setupFar({
    home: HOME, dir: path.join(ROOT, "phone/dist"), wake, look: () => ({ lang: lang(), water, night: dark }),
    change: list => { if (!leaving && win?.webContents.getURL().startsWith(origin() + "/")) win.webContents.send("far:change", list); },
  });
  app.once("will-quit", () => far?.dispose());
  for (const [method, fn] of Object.entries(far.api)) on("far:" + method, fn);
  setupWeb({ send: (m) => { if (hub?.connected) hub.send(m); }, log });
  menu();
  if (adopted) return join();
  void rejoin().then((result) => {
    if (result === "adopted") { leaving = true; clearTimeout(restart); app.releaseSingleInstanceLock(); app.exit(0); }
    else if (result === "blocked") { leaving = true; clearTimeout(restart); app.quit(); }
    else if (!leaving) void startHub();
  });
});
