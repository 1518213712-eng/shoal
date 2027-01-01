import { gameKeys } from "../game";
import { mountScene } from "../look/scene";
import { isWater } from "../../../shared/waters";
import { tokens } from "../gen";
import { el, float, icon, language, layer, t as word, close } from "./base";
import { prefs, save, settings } from "./settings";
import { computer } from "./computer";
import { bind, can, routeHint, run } from "./api";
import { macChanged, now, power, powerRow } from "./power";
import { forget, keep, kept, type Kept } from "./kept";
import {onPushOpen,type PushRoute} from "../push";
import {menu as choices,button,row,small,toast,type Word} from "./base";
import { pointer } from "../pointer";
import { hardware } from "./hardware";
import { pocket } from "./pocket";
import { FrameQueue } from "../frames";
import { canvasSize, Fine, isQuality, patience, REST_MS } from "../crisp";
import { Arrival } from "../arrive";
import { AskDeck } from "../asks";
import { RemoteClient, type ClientSnapshot } from "../client";
import { DemoClient, drawDemoDesktop, isDemoMode, type ClientLike } from "../demo";
import { pinPage, pressFeel } from "../feel";
import { StageController, type ControlMode } from "../gesture";
import { KeyboardController } from "../keyboard";
import { Pop } from "../pop";
import { ProgressController } from "../progress";
import { findMatchingAsk } from "../review";
import type { Quality } from "../../../product/phone";
import { statusOf, staying, type Status } from "../status";
import { TEXT, detectPhoneLang, type Lang, type TextPack } from "../text";
import { calm, paintTheme } from "../theme";
import { busyFaces, PadWater } from "../water";

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`missing element #${id}`);
  return el as T;
}
/** 状态一秒来好几次，字没变就不碰页面。 */
const say = (el: HTMLElement, text: string): void => { if (el.textContent !== text) el.textContent = text; };

const appRoot = byId("app");
const topbar = byId("topbar");
const btnMac = byId<HTMLButtonElement>("btn-mac");
const btnMore = byId<HTMLButtonElement>("btn-more");
const btnDisplay = byId<HTMLButtonElement>("btn-display");
const btnDisconnect = byId<HTMLButtonElement>("btn-disconnect");
const standalone = matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
const appleMobile = /iPhone|iPad|iPod/i.test(navigator.userAgent) || (/Macintosh/i.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
const btnHome = byId<HTMLButtonElement>("btn-home");
const displayPicker = byId("display-picker");
const askPeek = byId<HTMLButtonElement>("ask-peek");
const permNotice = byId("perm-notice");

const stageEl = byId("stage");
const surfaceEl = byId("surface");
const videoEl = byId<HTMLVideoElement>("video");
const holdCanvas = byId<HTMLCanvasElement>("hold-canvas");
const relayCanvas = byId<HTMLCanvasElement>("relay-canvas");
const fine = new Fine(byId<HTMLCanvasElement>("fine-canvas"));
const padEl = byId("pad");
const padHintEl = byId("pad-hint");
const pointerEl = byId("pointer");
const tapFxEl = byId("tap-fx");
const turnHint = byId("turn-hint");
const dragPillEl = byId("drag-pill");

const statusSteps = byId("status-steps");
const pairLayer = byId("pair-layer");
const veil = byId("veil");
const btnStatusAction = byId<HTMLButtonElement>("btn-status-action");

const bottombar = byId("bottombar");
const btnQuality = byId<HTMLButtonElement>("btn-quality");
const btnZoom = byId<HTMLButtonElement>("btn-zoom");
const btnKb = byId<HTMLButtonElement>("btn-kb");
const keybar = byId("keybar");
const imeInput = byId<HTMLTextAreaElement>("ime-input");

const TIERS: Record<Quality, [Word, Word]> = {
  auto: ["自动", "动起来先求顺，停下来补成原画"],
  smooth: ["流畅", "省流量，字会糊一点"],
  sharp: ["清晰", "一直传电脑原来的像素，更费流量"],
};
const demoMode = isDemoMode();
let page=-1, pages:ReturnType<typeof pocket>|undefined;
const far=window.shoalFar;
let look=far?.look,route:PushRoute|undefined;
let pendingAsk="";
function navigate(){
 if(!route||!pages)return;
 if(route.kind==="ask")pendingAsk=route.id;
 if("talk"in route&&route.talk)pages.route(route.talk,route.kind==="ask"?undefined:route.id);
 else if(route.kind==="battery")computer();
 syncReviews();
 route=undefined
}
if(!far)onPushOpen(p=>{route=p;navigate()});
const initialLang=detectPhoneLang();
const query = new URLSearchParams(location.search), scanned = location.hash.length > 1;
const staticDemoLang = query.get("lang")==="en"?"en":"zh";
for(const [name,value] of Object.entries({title:tokens.title,body:tokens.body,caption:tokens.caption})){
  document.documentElement.style.setProperty("--"+name,value[0]/16+"rem");
  document.documentElement.style.setProperty("--"+name+"-line",String(value[1]/value[0]));
}
for (const [name,size] of Object.entries({touch:tokens.touch,thumb:tokens.preview[0],tile:tokens.preview[1]}))
  document.documentElement.style.setProperty("--"+name,size+"px");

if (demoMode) {
  appRoot.dataset.demo="true";
  for(const id of ["chat","sidebar","shade","sample"])byId(id).hidden=false;
  surfaceEl.dataset.demo = "true";
  drawDemoDesktop(surfaceEl);
}
paintTheme();
pinPage();
pressFeel();

let lang: Lang = detectPhoneLang();
let t: TextPack = TEXT[lang];
let hasDirectFrame = false;
let hasRelayFrame = false;
let videoEpoch = 0, pendingFrame: number | undefined;
function resetVideo(): number {
  if (pendingFrame !== undefined) videoEl.cancelVideoFrameCallback?.(pendingFrame);
  pendingFrame = undefined;
  if (nextFrame !== undefined) videoEl.cancelVideoFrameCallback?.(nextFrame);
  nextFrame = undefined;
  directReady = undefined;
  return ++videoEpoch;
}
let directReady: (() => void) | undefined;
let latestSnap: ClientSnapshot;
/** 上次离开时存着的，头一次画页面用掉。 */
let last: Kept | undefined;
let status: Status | null = null;

const arrival = new Arrival(byId("status-layer"), byId<HTMLCanvasElement>("status-water"));
const pairing = new Arrival(pairLayer, byId<HTMLCanvasElement>("pair-water"));
const water = new PadWater(padEl, byId<HTMLCanvasElement>("pad-water"));

// 横着画面占满，直接点；竖着下半屏空着，正好当触控板。跟着手机的方向走，不用人选
const sideQuery = matchMedia("(orientation: landscape)");
let side = sideQuery.matches, sideWidth = innerWidth;
const currentMode = (): ControlMode => (side || innerWidth >= 900 || !!far ? "direct" : "trackpad");
function applyMode(): void {
  appRoot.dataset.mode = currentMode();
  appRoot.dataset.side = String(side);
  menu.close();
  stage.setMode(currentMode());
  render(latestSnap);
  stage.layout();
}
function turn(): void {
  // 老一点的安卓弹出键盘会把窗口压得比宽还矮：宽没变就不是转屏
  if (sideQuery.matches === side || (kb.isOpen() && innerWidth === sideWidth)) return;
  game.release();
  asks.reveal();
  side = sideQuery.matches;
  sideWidth = innerWidth;
  applyMode();
  if (latestSnap.phase === "live" && !kb.isOpen()) flash(side ? t.nowDirect : t.nowTrackpad);
}

let hintTimer = 0;
/** 画面中间闪一句话，两秒后自己走。 */
function flash(text: string): void {
  window.clearTimeout(hintTimer);
  turnHint.textContent = text;
  turnHint.dataset.on = "true";
  hintTimer = window.setTimeout(() => { turnHint.dataset.on = "false"; }, 2000);
}

function applyStaticLabels(): void {
  document.documentElement.lang = lang === "zh" ? "zh-CN" : "en";
  document.title = t.appName;
  language(lang);
  hardwareInput.labels();
  byId("preferences").textContent=word("设置");
  byId("sample").textContent=word("演示数据");
  byId("stage").setAttribute("aria-label",word("电脑屏幕"));
  byId("sidebar").setAttribute("aria-label",word("左边栏"));
  btnDisconnect.textContent = t.disconnect;
  btnHome.textContent = byId("home-heading").textContent = t.addHome;
  btnHome.prepend(icon("phone"));
  btnDisconnect.prepend(icon("leave"));
  byId("preferences").prepend(icon("gear"));
  if(!btnQuality.querySelector(".glyph")) btnQuality.prepend(icon("display"));
  byId("btn-home-close").textContent = t.closeSheet;
  byId("home-steps").hidden = !appleMobile;
  byId("home-share").textContent = t.homeShare;
  byId("home-open").textContent = word("打开以后会显示 6 位配对码，在电脑的「连接」里输进去就连上");
  byId("home-note").textContent = appleMobile ? "" : t.homeInstall;
  byId("pair-until").textContent = word("5 分钟内有效，到时候会自己换一个");
  byId("btn-pair").replaceChildren(icon("refresh"), word("换一个码"));
  padHintEl.textContent = t.padHint;
  byId("kb-label").textContent = t.keyboard;
  btnMore.setAttribute("aria-label",t.more);
  btnKb.setAttribute("aria-label",t.keyboard);
  btnDisplay.setAttribute("aria-label",t.displays);
  imeInput.setAttribute("aria-label", t.keyboard);
  keybar.querySelectorAll(".key-strip button").forEach((b, i) => b.setAttribute("aria-label", t.keyNames[i]!));
  byId("more-label").textContent = t.more;
  byId("btn-kb-hide").textContent = t.hideKeyboard;
  byId("btn-cmd-space").textContent = t.spaceKey;
  byId("mac-menu").setAttribute("aria-label", t.menuLabel);
  byId("ask-track").setAttribute("aria-label", t.askList);
  dragPillEl.textContent = t.dragActive;
  permNotice.textContent = t.permInputNotice;
  [t.stepLink, t.stepAllow, t.stepLive].forEach((x, i) => { statusSteps.children[i]!.textContent = x; });
}

function hasActiveFrame(): boolean {
  return demoMode || hasDirectFrame || hasRelayFrame;
}

/** 该显示中转那一路吗。刚切过去、新的一路还没出画面时，留着原来那一路。 */
function relayShown(link: ClientSnapshot["link"]): boolean {
  return link === "relay" ? hasRelayFrame || !hasDirectFrame : link === null && hasRelayFrame;
}

/** 中转来的图原来有多大。画布可能小一点，见 canvasSize。 */
let relayW = 0, relayH = 0;
/** 整块电脑画面现在占多少个物理像素。 */
let viewW = 0, viewH = 0;
let viewTimer = 0, nextFrame: number | undefined;
/** 收到的图比屏幕细，就按屏幕的点数重新缩一张盖上去。 */
function refine(): void {
  if (demoMode) return;
  const relay = relayShown(latestSnap.link), from = relay ? relayCanvas : videoEl, w = relay ? relayCanvas.width : videoEl.videoWidth, h = relay ? relayCanvas.height : videoEl.videoHeight;
  // 视频没有逐帧通知就跟不上，那几个老浏览器照旧直接看
  const ok = relay ? hasRelayFrame : hasDirectFrame && typeof videoEl.requestVideoFrameCallback === "function";
  if (!ok || !viewW || w <= viewW * 1.02) return fine.hide();
  fine.paint(from, w, h, viewW, viewH);
}
function followVideo(): void {
  if (nextFrame !== undefined || typeof videoEl.requestVideoFrameCallback !== "function") return;
  nextFrame = videoEl.requestVideoFrameCallback(() => { nextFrame = undefined; followVideo(); if (!relayShown(latestSnap.link)) refine(); });
}
function viewChanged(w: number, h: number): void {
  // 正在放大：缩好的那张不够细了，先看原图，停下再重新缩
  if (w > viewW * 1.02) fine.hide();
  viewW = w; viewH = h;
  client.fit(w, h);
  window.clearTimeout(viewTimer);
  viewTimer = window.setTimeout(refine, REST_MS);
}
/** 实际收到的画面多大。 */
function incoming(): string {
  const [w, h] = client.size?.() ?? (relayShown(latestSnap.link) ? [relayW, relayH] : [videoEl.videoWidth, videoEl.videoHeight]);
  return w && h ? word("正在传 {size}", { size: `${w} × ${h}` }) : "";
}
const incomingLine = el("p", "sub incoming");
function sayIncoming(): void { if (incomingLine.isConnected) say(incomingLine, incoming()); }

const HOLD_MAX_MS = 4000;
let holdTimer = 0;
/** 把眼前这一帧垫在上面，新画面来了再撤，中间不露黑底。 */
function holdFrame(): void {
  if (demoMode) return;
  // 已经垫着的不重画：这时底下可能正黑着
  if (holdCanvas.hidden) {
    if (!hasActiveFrame()) return;
    const relay = relayShown(latestSnap.link), w = relay ? relayCanvas.width : videoEl.videoWidth, h = relay ? relayCanvas.height : videoEl.videoHeight;
    if (w <= 0 || h <= 0) return;
    const scale = Math.min(1, 1440 / Math.max(w, h));
    holdCanvas.width = Math.max(1, Math.round(w * scale));
    holdCanvas.height = Math.max(1, Math.round(h * scale));
    try {
      const ctx = holdCanvas.getContext("2d");
      if (!ctx) return dropHold();
      ctx.drawImage(relay ? relayCanvas : videoEl, 0, 0, holdCanvas.width, holdCanvas.height);
      holdCanvas.hidden = false;
    } catch { return dropHold(); }
  }
  armHold();
}
/** 旧图一直留着，等太久就在上面说一声：别让人以为它是活的。没连上、没在看的时候不计时。 */
let stalled = false;
function armHold(): void {
  window.clearTimeout(holdTimer);
  stalled = false;
  if (holdCanvas.hidden || document.hidden || page !== -1 || latestSnap?.phase !== "live") return;
  holdTimer = window.setTimeout(() => {
    stalled = true;
    render(latestSnap);
  }, HOLD_MAX_MS);
}
function dropHold(): void {
  window.clearTimeout(holdTimer);
  stalled = false;
  holdCanvas.hidden = true;
  if (holdCanvas.width) holdCanvas.width = holdCanvas.height = 0;
}
/** 这一路没了：画布的内存马上还回去，几百万像素不该等系统来收。 */
function dropPicture(): void {
  hasDirectFrame = hasRelayFrame = false;
  resetVideo();
  videoEl.pause();
  videoEl.srcObject = null;
  jpeg.reset();
  relayCanvas.hidden = true;
  if (relayCanvas.width) relayCanvas.width = relayCanvas.height = 0;
  relayW = relayH = 0;
  fine.hide();
}

let wakeLock: WakeLockSentinel | null = null, locking = false;
async function syncWakeLock(): Promise<void> {
  const want = () => latestSnap.phase === "live" && !document.hidden;
  if (!want()) {
    const held = wakeLock;
    wakeLock = null;
    await held?.release().catch(() => {});
    return;
  }
  // 状态一秒来好几次，上一次还没批下来就再申请的话，多出来的那几个没人放，屏幕会一直亮着
  if (wakeLock || locking || !navigator.wakeLock?.request) return;
  locking = true;
  try {
    const got = await navigator.wakeLock.request("screen");
    if (!want()) return void got.release().catch(() => {});
    wakeLock = got;
    got.addEventListener("release", () => { if (wakeLock === got) wakeLock = null; });
  } catch {
    // 非 HTTPS 或系统省电模式拿不到就算了
  } finally { locking = false; }
}

function showTapFeedback(x: number, y: number, kind: "left" | "right" | "drag"): void {
  // 触控板上的反馈就是水里的一圈；直接点画面、不要动态效果的，还是手指底下画个环
  if (currentMode() === "trackpad" && !calm()) return water.ring(x, y, kind);
  tapFxEl.style.setProperty("--tx", `${Math.round(x)}px`);
  tapFxEl.style.setProperty("--ty", `${Math.round(y)}px`);
  tapFxEl.removeAttribute("data-show");
  void tapFxEl.offsetWidth;
  tapFxEl.dataset.show = kind;
}

const jpeg = new FrameQueue<{ bytes: Uint8Array; displayed(): void }>(async ({ bytes, displayed }, current) => {
  const blob = new Blob([bytes as Uint8Array<ArrayBuffer>], { type: "image/jpeg" });
  let img: ImageBitmap | HTMLImageElement | undefined, url: string | undefined;
  try {
    if (typeof createImageBitmap === "function") {
      try { img = await createImageBitmap(blob); } catch { /* 旧 Safari 能力不全，改用图片元素解码 */ }
    }
    if (!img && current()) {
      url = URL.createObjectURL(blob);
      img = new Image();
      const element = img;
      await new Promise<void>((ok, fail) => {
        element.onload = () => ok(); element.onerror = fail; element.src = url!;
      });
    }
    if (!img || !current()) return;
    const fullW = img.width, fullH = img.height;
    if (fullW <= 0 || fullH <= 0) return;
    // 不按手机屏幕缩：放大以后要看得见原图的每个点
    const { w, h } = canvasSize(fullW, fullH);
    if (relayCanvas.width !== w || relayCanvas.height !== h) {
      relayCanvas.width = w;
      relayCanvas.height = h;
    }
    const ctx = relayCanvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(img, 0, 0, w, h);
    relayW = fullW; relayH = fullH;
    // 稳态下只画布，不触发任务列表、批准卡和工具栏的布局。
    if (!hasRelayFrame || !holdCanvas.hidden || relayCanvas.hidden) {
      hasRelayFrame = true;
      dropHold();
      renderLayers(latestSnap);
      renderStatus(latestSnap);
      document.dispatchEvent(new Event("preview"));
    } else refine();
    displayed();
    sayIncoming();
    if (!latestSnap.screenW || !latestSnap.screenH) setScreenSize(fullW, fullH);
  } finally {
    if (img && "close" in img) img.close();
    if (url) URL.revokeObjectURL(url);
  }
}, ({ bytes }) => patience(bytes.length));

let pickerSig = "";
function renderDisplays(snap: ClientSnapshot): void {
  const { displays, display } = snap, many = displays.length > 1;
  btnDisplay.hidden = displayPicker.hidden = !many;
  if (!many) return;
  say(byId("display-label"), `${t.displays} ${Math.max(0, displays.findIndex((d) => d.id === display)) + 1}/${displays.length}`);
  const sig = JSON.stringify([displays, display]);
  if (sig === pickerSig) return;
  pickerSig = sig;
  displayPicker.replaceChildren(...displays.map((d) => {
    const row = document.createElement("button"), name = document.createElement("span"), size = document.createElement("span");
    row.type = "button"; row.className = "menu-row display-opt";
    row.dataset.active = String(d.id === display);
    row.setAttribute("aria-pressed", String(d.id === display));
    name.textContent = d.name; size.textContent = `${d.w}×${d.h}`; size.className = "menu-value";
    row.append(icon("display"),name, size);
    row.addEventListener("click", () => { menu.close(); if (d.id !== latestSnap.display) { client.selectDisplay(d.id); flash(d.name); } });
    return row;
  }));
}

/** 触控板模式下画面区正好是电脑屏幕的形状，剩下的高度都给触控板。 */
let knownW = 0, knownH = 0;
function setScreenSize(w: number, h: number): void {
  // 电脑按手机的大小缩过以后，长宽取整会差一点点：不算换了形状，免得画面跟着抖
  if (knownW && Math.abs(w / h / (knownW / knownH) - 1) < .01) return;
  knownW = w; knownH = h;
  appRoot.style.setProperty("--screen-ratio", String(w / h));
  stage.setScreenSize(w, h);
}

function renderStatus(snap: ClientSnapshot): void {
  const { screen: mac } = snap, told = !!mac && (mac.dark || mac.locked || mac.lost);
  // 黑着、锁着的时候本来就没有画面，画面页正中自己会说
  status = page!==-1&&snap.phase==="live"&&can("desk") ? null : statusOf(snap, told || (hasActiveFrame() || !holdCanvas.hidden) && !(demoMode && query.has("loading")), t, word("用配对码连接"));
  if(status&&snap.away&&snap.phase!=="live")status={title:word(gone(snap.away)),desc:snap.away==="off"?word("关机以后，要有人到电脑前按开机键"):snap.away==="sleep"&&!far?word("请在同一网络的另一台电脑上叫醒它"):"",action:word(snap.away==="sleep"&&far?"叫醒":"重新连接"),busy:false};
  else if(status&&page===-1&&snap.phase==="live"&&can("desk"))status.action=word("返回对话");
  if (!status) return arrival.hide();
  const { title, desc, busy, step, action } = status;
  say(byId("status-title"), title);
  say(byId("status-desc"), desc);
  statusSteps.hidden = !step;
  if (step) Array.from(statusSteps.children).forEach((li, i) => { (li as HTMLElement).dataset.state = i + 1 < step ? "done" : i + 1 === step ? "now" : "next"; });
  btnStatusAction.hidden = !action;
  if (action) say(btnStatusAction, action);
  arrival.show(busy);
}
const gone = (how: NonNullable<ClientSnapshot["away"]>) => how === "sleep" ? "它睡着了" : how === "off" ? "已关机" : "正在重启";

/** 没有钥匙时的整页：6 位数字，电脑上输进去就连上。 */
function renderPair({ phase, pair = {}, forgotten }: ClientSnapshot): void {
  if (phase !== "pair") {
    pairing.hide();
    // 用过的码不留在页面里
    if (byId("pair-code").dataset.code) { byId("pair-code").dataset.code = ""; byId("pair-code").replaceChildren(); byId("pair-code").removeAttribute("aria-label"); }
    return;
  }
  const { code, matched, why } = pair, box = byId("pair-code");
  const [title, how] = matched ? ["配对码对上了，正在连接", ""] as const : code ? ["在电脑上输入这个码", "打开电脑上的群游，在「连接」里输入这 6 位数字"] as const
    : why === "off" ? ["电脑上还没打开连接", "在电脑上打开群游，到「连接」里打开。打开以后，数字会自己出来"] as const
    : why === "busy" ? ["等着配对的设备太多了", "过几秒会自己再试"] as const
    : why === "net" ? ["连不上电脑", "看看网络通不通，电脑和群游开着没有。会自己再试"] as const : ["正在取配对码", ""] as const;
  say(byId("pair-title"), word(title));
  const lines = [forgotten && !matched && !why && word("电脑不认这台设备了，重新配对一次就好"), how && word(how)].filter(Boolean) as string[], says = byId("pair-how");
  // 「连接」和「6 位数字」拆成两行就不好认了。每秒都会重画，字没变就别动，省得读屏重念
  if (says.dataset.says !== lines.join()) {
    says.dataset.says = lines.join();
    says.replaceChildren(...lines.map(line => el("span", "", ...line.split(/(「[^」]+」[里]?|\d 位数字)/).map((x, i) => i % 2 ? el("b", "", x) : x))));
  }
  const shown = code ?? "";
  if (box.dataset.code !== shown) {
    box.dataset.code = shown;
    box.replaceChildren(...(shown ? [...shown] : Array<string>(6).fill("")).map(x => el("span", "", x)));
    // 一位一位念，不然会念成十二万多
    box.setAttribute("aria-label", [...shown].join(" "));
  }
  box.setAttribute("aria-hidden", String(!shown));
  box.dataset.waiting = String(!shown && !why);
  box.dataset.matched = String(!!matched);
  byId("pair-until").hidden = !shown || !!matched;
  byId("btn-pair").hidden = !shown || !!matched;
  // 电脑那边没打开、连不上时，鱼停下来
  pairing.show(!why);
}

const catching = float(el("div", "catching"));
catching.hidden = true;
catching.setAttribute("role", "status");
let lineSig = "";
/** 顶上那一行：页面不动，只说一声在干什么。 */
function renderLine(snap: ClientSnapshot): void {
  const { phase, away, slow, stale } = snap, quiet = snap.held && staying(snap);
  const wake = () => run(async () => { const { sent } = await far!.wake(); toast(word(sent ? "发出去了，还没回应" : "请检查电脑的网络连接")); client.reconnectNow(); });
  const line: { text: string; label?: string; act?: () => void } | undefined = !quiet ? undefined
    : phase === "moved" ? { text: word("已在另一台设备上打开"), label: word("重新连接"), act: () => client.reconnectNow() }
    : phase !== "live" && away ? { text: word(gone(away)), ...(away === "sleep" && far ? { label: word("叫醒"), act: wake } : {}) }
    : phase === "wait" ? { text: t.stateWaitTitle }
    : !slow ? undefined
    : stale ? { text: word("电脑可能不认这次连接了"), label: word("用配对码连接"), act: () => client.pair() }
    : { text: word("正在接上"), ...(snap.stuck && far ? { label: word("叫醒"), act: wake } : {}) };
  const sig = line ? line.text + line.label : "";
  if (sig === lineSig) return;
  lineSig = sig;
  catching.hidden = !line;
  if (!line) return;
  const { text, label, act } = line;
  catching.replaceChildren(el("i", phase === "moved" || away ? "" : "spin"), el("span", "", text), ...(label && act ? [button(label, act, "")] : []));
}

let veilSig = "";
/** 画面页正中：熄着、锁着、断了。画面还是最后那一帧，不换页。 */
function renderVeil(snap: ClientSnapshot): void {
  const { dark = false, locked = false, lost = false } = snap.screen ?? {}, cut = lost || stalled;
  const show = snap.phase === "live" && snap.perms.screen && !status && (dark || locked || cut || snap.changingDisplay), acts = show && can("unlock") ? now().filter(x => x.name === "点亮" || x.name === "解锁") : [];
  const text = dark ? "屏幕熄着" : locked ? "已锁屏" : snap.changingDisplay && !cut ? "正在接上" : "画面断了，正在接";
  const sig = show ? [lang, text, ...acts.map(x => x.name + x.busy)].join() : "";
  if (sig === veilSig) return;
  veilSig = sig;
  veil.hidden = !show;
  if (!show) return;
  // 黑着又锁着时，先点亮排在前面；想直接解锁也行，解锁会先点亮
  veil.replaceChildren(row(icon(dark ? "moon" : locked ? "lock" : "refresh"), el("b", "", word(text))), ...(acts.length ? [el("div", "veil-acts", ...acts.reverse().map(x => {
    const b = button(word(x.name), x.act, "tile", icon(x.icon), word(x.name));
    b.disabled = x.busy;
    b.setAttribute("aria-busy", String(x.busy));
    return b;
  }))] : []));
}
document.addEventListener("mac", () => { renderVeil(latestSnap); powerMenu(latestSnap); });
/** 「更多」里的那两行。 */
let powerSig = "";
function powerMenu(snap: ClientSnapshot): void {
  const group = byId("menu-power"), sig = snap.phase === "live" && can("power") ? lang : "";
  if (sig === powerSig) return;
  powerSig = sig;
  group.hidden = !sig;
  group.replaceChildren(...(sig ? [powerRow("menu-power", (name, key, act) => button(word(name), () => { menu.close(); act(); }, "menu-row", icon(key), el("span", "", word(name))))] : []));
}

function renderLayers(snap:ClientSnapshot) {
  if (demoMode) {
    relayCanvas.hidden = true;
    videoEl.hidden = true;
  } else {
    const showRelay = relayShown(snap.link);
    // 直连的画面接上了，中转那张就作废，下次切过去要等新的
    if (snap.link === "direct" && hasDirectFrame && hasRelayFrame) {
      hasRelayFrame = false;
      relayCanvas.width = relayCanvas.height = 0;
    }
    relayCanvas.hidden = !showRelay;
    videoEl.hidden = showRelay;
    refine();
  }
}

/** 水只在看得见触控板的时候动。 */
function syncWater(): void {
  water.show(page===-1 && layer().hidden && !padEl.hidden && !status && !progress.isOpen() && !menu.isOpen() && !home.isOpen() && pairLayer.hidden);
}

function render(snap: ClientSnapshot): void {
  const was = latestSnap;
  if (was.display !== snap.display || was.phase !== snap.phase || was.changingDisplay !== snap.changingDisplay ||
      was.perms.input !== snap.perms.input || was.perms.screen !== snap.perms.screen) kb.endSegment();
  if (snap.phase !== "live" || snap.link === "direct" || was.display !== snap.display) jpeg.reset();
  if (was.phase === "live" && (snap.phase !== "live" || !snap.perms.screen || !snap.perms.input)) stage.interrupt();
  latestSnap = snap;
  const up = staying(snap);
  if (!up) dropHold();
  if (snap.phase === "live" && was.phase !== "live") armHold();
  // 电脑不认了、是电脑前的人断开的：存着的也不留
  if (!demoMode && was !== snap && (snap.forgotten && !was.forgotten || ["closed", "denied", "used", "expired", "bad-secret"].includes(snap.phase) && !snap.usingDevice)) forget();
  const nextLang=prefs.lang==="en"||prefs.lang==="zh"?prefs.lang:look?.lang??(demoMode?staticDemoLang:snap.lang??initialLang);
  if (nextLang !== lang) {
    lang = nextLang;
    t = TEXT[lang];
    applyStaticLabels();
    progress.setTextPack(t);
  }
  paintTheme(isWater(prefs.water)?prefs.water:look?.water??snap.water,prefs.scheme||(demoMode&&["dark","light"].includes(query.get("theme")??"")?query.get("theme")!:look?(look.night?"dark":"light"):""));
  document.documentElement.dataset.haptics=String(prefs.haptics);
  if(!demoMode && !up)close();
 if(up&&can("desk")&&!pages){
 appRoot.dataset.demo="true";
 for(const id of ["chat","sidebar","shade"])byId(id).hidden=false;
 pages=pocket(client,showSettings,next=>{
 if(page!==next){client.releaseKeys?.();stage.interrupt();if(kb.isOpen())kb.close();}
 page=next;armHold();
 if(client instanceof RemoteClient)client.eyes(page===-1);
 asks.reveal();queueMicrotask(syncReviews);renderStatus(latestSnap);renderVeil(latestSnap);syncWater()
 },last);
 last=undefined;
 navigate()
 }else if(snap.phase==="live"&&!can("desk")&&was.phase!=="live")toast(word("请更新电脑上的群游以查看完整对话"));

  if (pages && client instanceof RemoteClient) client.eyes(page === -1);
  appRoot.dataset.live = String(snap.phase === "live");
  if (was.can !== snap.can) hardwareInput.labels();
  if (snap.phase !== "live" || !snap.perms.screen || !snap.perms.input) client.releaseKeys?.();
  const live = snap.phase === "live", lost = !live && up;
  topbar.hidden = !up;
  padEl.hidden = !up || currentMode() !== "trackpad";
  btnHome.hidden = !live || !snap.home || standalone || !!far;
  if (btnHome.hidden) home.close();
  if (!up) menu.close();
  if (!live && was.phase === "live") stage.interrupt();
  if (!live && kb.isOpen()) kb.close();
  bottombar.hidden = !up || kb.isOpen();
  game.render(live ? snap.press : undefined, kb.isOpen(), lang, snap.screen);
  keybar.hidden = !live || !kb.isOpen();
  // 断一下网面板不关：接上以后还在原来那一段
  if (!live && !lost) progress.close();

  if (up) {
    const mac = snap.mac || t.appName, link = [snap.link === "direct" ? t.linkDirect : snap.link === "relay" ? t.linkRelay : "", snap.rttMs === null ? "" : `${snap.rttMs} ms`].filter(Boolean).join(" · ");
    say(byId("mac-name"), mac); say(byId("menu-mac"), mac);
    say(byId("link-meta"), link); say(byId("menu-link"), link);
    const why = routeHint(snap);
    byId("menu-why").hidden = !why;
    if (why) say(byId("menu-why"), why);
    btnMac.setAttribute("aria-label", `${mac}, ${t.menuOpen}`);
    topbar.dataset.link = snap.link ?? "";
    btnQuality.hidden=false;
    say(byId("quality-name"), word("清晰度"));
    say(byId("quality-label"), `${word(TIERS[snap.quality][0])} ›`);
  }

  if (snap.screenW > 0 && snap.screenH > 0) setScreenSize(snap.screenW, snap.screenH);
  // 屏幕大小报的是点，视网膜屏一个点两个像素
  const shown = snap.displays.find((d) => d.id === snap.display);
  if (shown) stage.setDetail(Math.max(shown.w, shown.h) * 2);
  renderLayers(snap);
  permNotice.hidden = !(live && snap.perms.screen && !snap.perms.input && !snap.asks.length);

  byId("app").dataset.phase=snap.phase;
  syncReviews();

  progress.update(snap.talks, snap.detail, lost);
  progress.refresh();
  // 旧版电脑只有进度摘要，继续用原来的列表和详情，不生成对话内容。
  if (!demoMode&&!pages) {
    say(byId("progress-label"),word("对话"));
    byId("btn-progress").setAttribute("aria-label",word("对话")+" · "+t.progress);
  }
  renderDisplays(snap);
  renderStatus(snap);
  renderPair(snap);
  renderLine(snap);
  powerMenu(snap);
  if (was.screen !== snap.screen) macChanged();
  renderVeil(snap);
  sayIncoming();
  water.crew(busyFaces(live ? snap.talks : []));
  pages?.refresh();
  syncWater();
  void syncWakeLock();
}

const client: ClientLike = demoMode
  ? new DemoClient((snap) => {
      render(snap);
    })
  : new RemoteClient({
      onState(snap) {
        render(snap);
      },
      onSwap() {
        kb.endSegment();
        client.releaseKeys?.();
        stage.interrupt();
        holdFrame(); jpeg.reset();
        hasDirectFrame = false; hasRelayFrame = false; resetVideo();
      },
      // 切出去时只留一帧，回来先看见它
      onRest() {
        holdFrame();
        dropPicture();
      },
      onStream(stream, ready) {
        if (!stream) {
          holdFrame();
          return dropPicture();
        }
        const epoch = resetVideo();
        if (videoEl.srcObject !== stream) videoEl.srcObject = stream;
        const seen = () => { if (epoch === videoEpoch && videoEl.srcObject === stream) { pendingFrame = undefined; onVideoReady(); ready?.(); } };
        if (typeof videoEl.requestVideoFrameCallback === "function") pendingFrame = videoEl.requestVideoFrameCallback(seen);
        else directReady = seen;
        void videoEl.play().catch(() => {});
      },
      onJpeg(bytes, ack, displayed) {
        jpeg.push({ bytes, displayed }, ack);
      },
      onCursor(x, y) {
        stage.syncCursor(x, y);
      },
    });
client.prefer = isQuality(prefs.quality) ? prefs.quality : "auto";
bind(client);
latestSnap = client.snapshot();

/** 开了一层：手上正做的手势先停，键盘先收。 */
function covered(open: boolean): void {
  asks.reveal();
  if (open) {
    client.releaseKeys?.();
    stage.interrupt();
    if (kb.isOpen()) kb.close();
  }
  syncWater();
}
const menu = new Pop(byId("menu-layer"), byId("mac-menu"), byId("menu-backdrop"), (open) => {
  for (const b of [btnMac, btnMore]) b.setAttribute("aria-expanded", String(open));
  if(!open && pages)document.dispatchEvent(new Event("cover"));
  covered(open);
});
const home = new Pop(byId("home-layer"), byId("home-panel"), byId("home-backdrop"), (open) => {
  covered(open);
});
const progress = new ProgressController(t, {
  onWatch(talkId) {
    client.watchTalk(talkId);
  },
  canApprove: (talk) => latestSnap.phase === "live" && !!findMatchingAsk(latestSnap.asks, talk),
  onGoApprove(talk) {
    const matched = findMatchingAsk(latestSnap.asks, talk);
    return !!matched && asks.go(matched.id);
  },
  onOpenChange: covered,
  sideways: () => side,
});
const hint=button("",()=>{
  const target=latestSnap.asks.find(a=>a.id===hint.dataset.ask);
  if(!target?.talk)return;
  pendingAsk=target.id;
  close();reveal();pages?.route(target.talk);
  queueMicrotask(syncReviews);
},"approval-hint");
function syncReviews(){
  if(!latestSnap)return;
  const live=latestSnap.phase==="live", all=live?latestSnap.asks:[];
  const chat=byId("chat"), panel=layer().hidden?null:layer().querySelector(".panel-head");
  const talk=appRoot.dataset.page==="0" && !panel?chat.dataset.talk:"";
  const own=all.filter(a=>!!talk && a.talk===talk);
  if(live)asks.reconcile(new Set(all.map(a=>a.id)));
  asks.update(own,live,t);
  const target=own.find(a=>a.id===pendingAsk || ("notice" in a && a.notice===pendingAsk));
  if(target && asks.go(target.id)){pendingAsk="";delete byId("ask-bar").dataset.fold}
  say(askPeek,asks.count(own));
  const other=all.filter(a=>a.talk && a.talk!==talk);
  const host=panel ?? (appRoot.dataset.page==="1"?document.querySelector("#sidebar .side-top"):appRoot.dataset.page==="-1"?byId("topbar"):chat.querySelector(".crumb") ?? chat.querySelector(".chat-head"));
  if(other.length && host){
    hint.dataset.ask=other[0].id;
    say(hint,asks.count(other));
    if(hint.parentElement!==host)host.append(hint);
  }else hint.remove();
  for(const row of document.querySelectorAll<HTMLElement>("[data-approval-talk]"))
    row.toggleAttribute("data-waiting",all.some(a=>a.talk===row.dataset.approvalTalk));
}
for(const key of ["desk-loaded","approval-page","cover"])document.addEventListener(key,()=>queueMicrotask(syncReviews));
document.addEventListener("show-ask",()=>{
  const id=byId("ask-track").querySelector<HTMLElement>('[data-front=true]')?.dataset.id;
  const ask=latestSnap.asks.find(a=>a.id===id);
  if(ask?.talk) pages?.route(ask.talk);
  reveal();
  if(id) asks.go(id);
});
// 合并卡按失败原因分行，折叠换行会把下一组任务名接到上一条原因后面。
byId("ask-track").style.whiteSpace = "pre-line";
const asks = new AskDeck(byId("ask-bar"), byId("ask-track"), t, {
  answerState: id => client.answerState(id),
  answer: (id, ok, picks, keep) => client.answerAsk(id, ok, picks,keep),
  onExpand: () => stage.interrupt(),
  onGone: () => flash(t.askGone),
});

const light = (): void => { const go = now().find(x => x.name === "点亮"); if (go && !go.busy) void power("light"); };

// 手势说明看过几次就不再占地方
const HINT_KEY = "sp_pad_hint";
let hintSeen = 0;
try { hintSeen = demoMode || far ? 0 : Number(localStorage.getItem(HINT_KEY)) || 0; } catch { /* 无痕窗口不给存 */ }
padHintEl.hidden = hintSeen >= 3;

const canControl = (): boolean => !latestSnap.changingDisplay && (demoMode || !can("point") || !!pointer.epoch) && hasActiveFrame() && holdCanvas.hidden && latestSnap.perms.screen && latestSnap.perms.input;
const ready = () => page === -1 && latestSnap.phase === "live" && canControl() && layer().hidden;
const game = gameKeys(msg => client.sendInput(msg), () => ready() && !menu.isOpen() && !progress.isOpen() && !home.isOpen(), () => stage.layout());
const hardwareInput = hardware(client, ready, game.keyboard);
client.releaseKeys = () => { game.release(); hardwareInput.release(); };
const stage = new StageController(stageEl, padEl, surfaceEl, {
  onInput(msg) {
    if (msg.k === "click" || msg.k === "down") kb.endSegment();
    // 和真鼠标一样：黑着时第一下只点亮，不算点
    if (latestSnap.screen?.dark && can("unlock") && latestSnap.phase === "live") return msg.k === "click" || msg.k === "down" ? light() : undefined;
    if (msg.k !== "up" && (progress.isOpen() || !canControl())) return;
    if(msg.k==="scroll" && prefs.reverse)msg={...msg,dx:-msg.dx,dy:-msg.dy};
    if(msg.k==="move" && prefs.speed!==1)msg={...msg,dx:msg.dx*prefs.speed,dy:msg.dy*prefs.speed};
    client.sendInput(msg);
  },
  onZoomChange(zoom) {
    btnZoom.hidden = zoom <= 1.05;
    if (!btnZoom.hidden) say(btnZoom, `${t.resetZoom} ${zoom.toFixed(1)}×`);
  },
  onDragChange(dragging) {
    dragPillEl.hidden = !dragging;
  },
  onTapVisual(x, y, kind) {
    showTapFeedback(x, y, kind);
  },
  onPointer(at) {
    pointerEl.hidden = !at;
    if (at) pointerEl.style.transform = `translate3d(${at.x}px, ${at.y}px, 0)`;
  },
  onView: viewChanged,
  onActivity() {
    if (currentMode() !== "trackpad" || padHintEl.dataset.seen) return;
    padHintEl.dataset.seen = "true";
    try { if (!demoMode&&!far) localStorage.setItem(HINT_KEY, String(hintSeen + 1)); } catch { /* 同上 */ }
  },
});

const kb = new KeyboardController(imeInput, keybar, appRoot, {
  gameActive: game.active,
  onInput(msg) {
    // 没送出去的文字不能留作下次退格的依据。
    if (latestSnap.screen?.dark && can("unlock")) { kb.endSegment(); return light(); }
    if (latestSnap.phase !== "live" || !canControl()) return kb.endSegment();
    client.sendInput(msg);
  },
  onVisibilityChange(open) {
    appRoot.dataset.kb = String(open);
    if (open) { menu.close(); progress.close(); }
    render(latestSnap);
    stage.layout();
    stage.setTyping(open);
    if (!open) turn();
  },
  onViewportChange() {
    stage.layout();
  },
});

btnMac.addEventListener("click",()=>can("desk")?computer():menu.isOpen()?menu.close():menu.open());
for (const b of [btnMore]) b.addEventListener("click", () => (menu.isOpen() ? menu.close() : menu.open()));
btnDisplay.addEventListener("click", () => {
  const { displays, display } = latestSnap;
  // 两块屏点一下就换；三块以上列出来挑
  if (displays.length > 2) return menu.open();
  const next = displays.find((d) => d.id !== display);
  if (!next) return;
  client.selectDisplay(next.id);
  flash(next.name);
});
/** 菜单开着时占的那块地方。关着也量得出来，转屏以后还对得上；不算它进出时的位移。 */
function menuBox(): DOMRect {
  const box = byId("menu-layer"), panel = byId("mac-menu"), was = box.hidden;
  box.hidden = false;
  const o = box.getBoundingClientRect(), r = new DOMRect(o.left + panel.offsetLeft, o.top + panel.offsetTop, panel.offsetWidth, panel.offsetHeight);
  box.hidden = was;
  return r;
}
btnQuality.onclick = () => {
  menu.close();
  const d = choices(word("清晰度"), undefined, { box: menuBox, over: true });
  for (const q of ["auto", "smooth", "sharp"] as const) {
    if (q === "auto" && !can("point") && !can("crisp")) continue;
    const [name, why] = TIERS[q];
    const b = button(word(name), () => { prefs.quality = q; save(); far?.keepQuality(q); client.setQuality(q); close(); }, "choice", el("div", "grow", word(name), small(word(why))));
    b.setAttribute("aria-description", word(why));
    b.setAttribute("aria-pressed", String(latestSnap.quality === q));
    d.append(b);
  }
  d.append(incomingLine);
  incomingLine.textContent = incoming();
};
btnDisconnect.addEventListener("click", () => {
  menu.close();
  dropHold();
  client.disconnect();
  dropPicture();
  dropHold();
});
/** 收键盘露出卡片。苹果的浏览器点按钮不会让输入框失焦，要自己来；写到一半的字在草稿里。 */
const reveal = (): void => { kb.close(); const at = document.activeElement; if (at instanceof HTMLTextAreaElement) at.blur(); };
askPeek.addEventListener("click", ()=>{delete byId("ask-bar").dataset.fold; reveal()});
btnZoom.addEventListener("click", () => stage.resetZoom());
btnKb.addEventListener("click", () => kb.toggleFromClick());

const addHome = () => { menu.close(); home.open(); };
btnHome.addEventListener("click", addHome);
document.addEventListener("add-home", addHome);
byId("btn-home-close").addEventListener("click", () => home.close());
byId("btn-pair").addEventListener("click", () => client.pair());

btnStatusAction.addEventListener("click", () => {
  if(latestSnap.phase==="live"&&pages){pages.hide();return}
 if(latestSnap.away==="sleep"){
 if(far)run(async()=>{const {sent}=await far.wake();say(byId("status-desc"),word(sent?"发出去了，还没回应":"请检查电脑的网络连接"));client.reconnectNow()});
 else client.reconnectNow();
 return
 }
 if (status?.pair) client.pair();
  else if (latestSnap.phase === "invalid-qr" || latestSnap.phase === "disconnected" || latestSnap.phase === "closed") client.restart();
  else client.reconnectNow();
});

const onVideoReady = () => {
  if (videoEl.srcObject && videoEl.videoWidth > 0 && videoEl.videoHeight > 0) {
    hasDirectFrame = true;
    document.dispatchEvent(new Event("preview"));
    dropHold();
    followVideo();
    setScreenSize(videoEl.videoWidth, videoEl.videoHeight);
    render(latestSnap);
  }
};
videoEl.addEventListener("loadeddata", onVideoReady);
videoEl.addEventListener("playing", () => {
  const ready = directReady; directReady = undefined;
  if (ready) ready(); else onVideoReady();
});
videoEl.addEventListener("resize", onVideoReady);

document.addEventListener("visibilitychange", () => {
  if (document.hidden) { stage.interrupt(); jpeg.reset(); kb.close(); keepAll(); }
  syncReviews();
  armHold();
  void syncWakeLock();
});

window.addEventListener("pagehide", keepAll);
/** 走之前存一份：系统清掉这一页以后，再打开先画出来。 */
function keepAll(): void {
  if (demoMode || far || !pages || !staying(latestSnap)) return;
  const got = pages.keep();
  if (!got) return;
  const { can, home, mac, lang, water, displays, display, screenW, screenH, quality, perms, me, usingDevice, screen } = latestSnap;
  keep({ ...got, page, snap: { can, home, mac, lang, water, displays, display, screenW, screenH, quality, perms, me, usingDevice, screen }, frame: frame() }, usingDevice);
}
function frame(): string | undefined {
  const relay = relayShown(latestSnap.link), from = !holdCanvas.hidden ? holdCanvas : relay ? relayCanvas : videoEl, w = from instanceof HTMLCanvasElement ? from.width : from.videoWidth, h = from instanceof HTMLCanvasElement ? from.height : from.videoHeight;
  if (!w || !h) return;
  const small = document.createElement("canvas"), scale = Math.min(1, 1000 / Math.max(w, h));
  small.width = Math.round(w * scale);
  small.height = Math.round(h * scale);
  try { small.getContext("2d")?.drawImage(from, 0, 0, small.width, small.height); return small.toDataURL("image/jpeg", .6); } catch { return; }
}
function showFrame(src: string): void {
  const img = new Image();
  img.onload = () => {
    if (hasActiveFrame() || !holdCanvas.hidden) return;
    holdCanvas.width = img.width;
    holdCanvas.height = img.height;
    holdCanvas.getContext("2d")?.drawImage(img, 0, 0);
    holdCanvas.hidden = false;
    armHold();
    render(latestSnap);
    document.dispatchEvent(new Event("preview"));
  };
  img.src = src;
}

// 转屏时画面区跟着变（横屏底栏挪到右边），电脑画面要重新算放多大
new ResizeObserver(() => stage.layout()).observe(stageEl);
// 窗口挪到另一块屏，大小没变，一个点对几个像素可能变了
window.addEventListener("resize", () => stage.layout());
window.addEventListener("blur", () => stage.interrupt());
sideQuery.addEventListener("change", turn);
matchMedia("(min-width: 900px)").addEventListener("change", applyMode);

function showSettings(){
  menu.close();
  settings(()=>{
    if(client instanceof DemoClient)client.translate(prefs.lang==="en"||prefs.lang==="zh"?prefs.lang:staticDemoLang);
    render(client.snapshot());
  },latestSnap.usingDevice?latestSnap.mac:"");
}
byId("preferences").onclick=showSettings;
document.addEventListener("cover",()=>covered(!layer().hidden));
export function start(){
  mountScene();
  applyStaticLabels();
  if(client instanceof DemoClient)client.translate(prefs.lang==="en"||prefs.lang==="zh"?prefs.lang:staticDemoLang);
  // 地址里带着新口令就是要连别的，旧内容不拿出来
  if (client instanceof RemoteClient && !scanned && client.known) {
    last = kept(client.snapshot().usingDevice);
    if (last) client.restore(last.snap);
    if (last?.frame) showFrame(last.frame);
  }
  latestSnap=client.snapshot();
  applyMode();
  far?.onLook(next=>{look=next;render(client.snapshot())});
  client.start();
}
