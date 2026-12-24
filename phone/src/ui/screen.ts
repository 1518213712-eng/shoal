import { mountScene } from "../look/scene";
import { isWater } from "../../../shared/waters";
import { tokens } from "../gen";
import { icon, language, layer, t as word, close } from "./base";
import { prefs, settings } from "./settings";
import { computer } from "./computer";
import {bind,can,run} from "./api";
import {onPushOpen,type PushRoute} from "../push";
import {menu as choices,button,toast} from "./base";
import { pointer } from "../pointer";
import { hardware } from "./hardware";
import { pocket } from "./pocket";
import { FrameQueue } from "../frames";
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
import { statusOf, type Status } from "../status";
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
const btnHomeCopy = byId<HTMLButtonElement>("btn-home-copy");
const homeForm = byId<HTMLFormElement>("home-form");
const homeInput = byId<HTMLInputElement>("home-code");
const homeError = byId("home-error");
let homeCode = "";
const displayPicker = byId("display-picker");
const askPeek = byId<HTMLButtonElement>("ask-peek");
const permNotice = byId("perm-notice");

const stageEl = byId("stage");
const surfaceEl = byId("surface");
const videoEl = byId<HTMLVideoElement>("video");
const holdCanvas = byId<HTMLCanvasElement>("hold-canvas");
const relayCanvas = byId<HTMLCanvasElement>("relay-canvas");
const padEl = byId("pad");
const padHintEl = byId("pad-hint");
const pointerEl = byId("pointer");
const tapFxEl = byId("tap-fx");
const turnHint = byId("turn-hint");
const dragPillEl = byId("drag-pill");

const statusSteps = byId("status-steps");
const rescanSteps = byId("rescan-steps");
const btnStatusAction = byId<HTMLButtonElement>("btn-status-action");

const bottombar = byId("bottombar");
const btnQuality = byId<HTMLButtonElement>("btn-quality");
const btnZoom = byId<HTMLButtonElement>("btn-zoom");
const btnKb = byId<HTMLButtonElement>("btn-kb");
const keybar = byId("keybar");
const imeInput = byId<HTMLTextAreaElement>("ime-input");

const demoMode = isDemoMode();
let page=-1, pages:ReturnType<typeof pocket>|undefined;
const far=window.shoalFar;
let look=far?.look,route:PushRoute|undefined;
let pendingAsk="";
function navigate(){
 if(!route||!pages)return;
 if(route.kind==="ask")pendingAsk=route.id;
 if("talk"in route&&route.talk)pages.route(route.talk,route.id);
 else if(route.kind==="battery")computer();
 if(pendingAsk&&asks.go(pendingAsk))pendingAsk="";
 route=undefined
}
if(!far)onPushOpen(p=>{route=p;navigate()});
const initialLang=detectPhoneLang();
const query = new URLSearchParams(location.search);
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
  directReady = undefined;
  return ++videoEpoch;
}
let directReady: (() => void) | undefined;
let latestSnap: ClientSnapshot;
let status: Status | null = null;

const arrival = new Arrival(byId("status-layer"), byId<HTMLCanvasElement>("status-water"));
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
  byId("home-open").textContent = t.homeOpen;
  byId("home-note").textContent = appleMobile ? t.homeValidity : t.homeInstall;
  homeInput.placeholder = t.homePaste;
  homeInput.setAttribute("aria-label", t.homePaste);
  byId("btn-home-connect").textContent = t.homeConnect;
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
  [t.rescan1, t.rescan2, t.rescan3].forEach((x, i) => { rescanSteps.children[i]!.textContent = x; });
}

function hasActiveFrame(): boolean {
  return demoMode || hasDirectFrame || hasRelayFrame;
}

/** 该显示中转那一路吗。刚切过去、新的一路还没出画面时，留着原来那一路。 */
function relayShown(link: ClientSnapshot["link"]): boolean {
  return link === "relay" ? hasRelayFrame || !hasDirectFrame : hasRelayFrame && !(link === "direct" && hasDirectFrame);
}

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
/** 等太久了就撤：别让人对着一张不动的旧图操作。在后台时不计时，回来再等。 */
function armHold(): void {
  window.clearTimeout(holdTimer);
  if (holdCanvas.hidden || document.hidden) return;
  holdTimer = window.setTimeout(() => {
    dropHold();
    hasDirectFrame = hasRelayFrame = false;
    render(latestSnap);
  }, HOLD_MAX_MS);
}
function dropHold(): void {
  window.clearTimeout(holdTimer);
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

const jpeg = new FrameQueue<Uint8Array>(async (bytes, current) => {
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
    // 比手机屏幕的真实像素还大就白占内存
    const most = Math.max(screen.width, screen.height) * (devicePixelRatio || 1), scale = Math.min(1, most / Math.max(fullW, fullH));
    const w = Math.round(fullW * scale), h = Math.round(fullH * scale);
    if (relayCanvas.width !== w || relayCanvas.height !== h) {
      relayCanvas.width = w;
      relayCanvas.height = h;
    }
    const ctx = relayCanvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(img, 0, 0, w, h);
    // 稳态下只画布，不触发任务列表、批准卡和工具栏的布局。
    if (!hasRelayFrame || !holdCanvas.hidden || relayCanvas.hidden) {
      hasRelayFrame = true;
      dropHold();
      renderLayers(latestSnap);
      renderStatus(latestSnap);
      document.dispatchEvent(new Event("preview"));
    }
    if (!latestSnap.screenW || !latestSnap.screenH) setScreenSize(fullW, fullH);
  } finally {
    if (img && "close" in img) img.close();
    if (url) URL.revokeObjectURL(url);
  }
});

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
  if (w === knownW && h === knownH) return;
  knownW = w; knownH = h;
  appRoot.style.setProperty("--screen-ratio", String(w / h));
  stage.setScreenSize(w, h);
}

/** 刚断的这一小会儿先不换屏：多数断线一两秒就接上了，盖一下又掀开反而晃眼。 */
const BLINK_MS = 1200;
let lostAt = -Infinity;
const blinking = (snap: ClientSnapshot): boolean => snap.phase === "reconnecting" && !holdCanvas.hidden && performance.now() - lostAt < BLINK_MS;

function renderStatus(snap: ClientSnapshot): void {
  const was = status;
  status = blinking(snap)||page!==-1&&snap.phase==="live"&&can("desk") ? null : statusOf(snap, (hasActiveFrame() || !holdCanvas.hidden) && !(demoMode && query.has("loading")), standalone || (demoMode && query.has("pair")), t);
  if(snap.phase==="moved")status={title:word("已在另一台设备上打开"),desc:"",busy:false};
  else if(snap.away&&snap.phase!=="live")status={title:word(snap.away==="sleep"?"它睡着了":snap.away==="off"?"已关机":"正在重启"),desc:snap.away==="off"?word("关机后网络无法叫醒电脑。"):snap.away==="sleep"&&!far?word("请在同一网络的另一台电脑上叫醒它"):"",action:word(snap.away==="sleep"?"叫醒":"重新连接"),busy:false};
  else if(status&&page===-1&&snap.phase==="live"&&can("desk"))status.action=word("返回对话");
  if (!status) return arrival.hide();
  const { title, desc, busy, step, action, pairing, rescan } = status;
  say(byId("status-title"), title);
  say(byId("status-desc"), desc);
  statusSteps.hidden = !step;
  if (step) Array.from(statusSteps.children).forEach((li, i) => { (li as HTMLElement).dataset.state = i + 1 < step ? "done" : i + 1 === step ? "now" : "next"; });
  if (!rescan || was?.title !== title) rescanSteps.hidden = true;
  btnStatusAction.hidden = !action || !rescanSteps.hidden;
  if (action) say(btnStatusAction, action);
  homeForm.hidden = !pairing;
  if (pairing && !was?.pairing) {
    homeError.hidden = snap.phase !== "forgotten";
    homeError.textContent = snap.codeExpired ? t.homeExpired : t.stateForgottenTitle;
  }
  arrival.show(busy);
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
  }
}

/** 水只在看得见触控板的时候动。 */
function syncWater(): void {
  water.show(page===-1 && layer().hidden && !padEl.hidden && !status && !progress.isOpen() && !menu.isOpen() && !home.isOpen());
}

function render(snap: ClientSnapshot): void {
  const was = latestSnap;
  if (snap.phase !== "live" || snap.link === "direct" || was.display !== snap.display || was.quality !== snap.quality) jpeg.reset();
  if (was.phase === "live" && (snap.phase !== "live" || !snap.perms.screen || !snap.perms.input)) stage.interrupt();
  if (was.phase === "live" && snap.phase === "reconnecting") {
    lostAt = performance.now();
    if (!holdCanvas.hidden) flash(t.stateReconnectingTitle);
    window.setTimeout(() => render(latestSnap), BLINK_MS + 20);
  }
  latestSnap = snap;
  if (snap.phase !== "live" && snap.phase !== "reconnecting") dropHold();
  const nextLang=prefs.lang==="en"||prefs.lang==="zh"?prefs.lang:look?.lang??(demoMode?staticDemoLang:snap.lang??initialLang);
  if (nextLang !== lang) {
    lang = nextLang;
    t = TEXT[lang];
    applyStaticLabels();
    progress.setTextPack(t);
  }
  paintTheme(isWater(prefs.water)?prefs.water:look?.water??snap.water,prefs.scheme||(demoMode&&["dark","light"].includes(query.get("theme")??"")?query.get("theme")!:look?(look.night?"dark":"light"):""));
  document.documentElement.dataset.haptics=String(prefs.haptics);
  if(!demoMode && snap.phase!=="live")close();
 if(snap.phase==="live"&&can("desk")&&!pages){
 appRoot.dataset.demo="true";
 for(const id of ["chat","sidebar","shade"])byId(id).hidden=false;
 pages=pocket(client,showSettings,next=>{
 page=next;hardwareInput.release();stage.interrupt();if(kb.isOpen())kb.close();
 if(client instanceof RemoteClient)client.eyes(page===-1);
 asks.reveal();renderStatus(latestSnap);syncWater()
 });
 navigate()
 }else if(snap.phase==="live"&&!can("desk")&&was.phase!=="live")toast(word("请更新电脑上的群游以查看完整对话"));

  if (pages && client instanceof RemoteClient) client.eyes(page === -1);
  appRoot.dataset.live = String(snap.phase === "live");
  if (was.can !== snap.can) hardwareInput.labels();
  if (snap.phase !== "live" || !snap.perms.screen || !snap.perms.input) hardwareInput.release();
  if (snap.phase !== "live" && appRoot.dataset.layout === "full") pages?.go(0);
  const live = snap.phase === "live", up = live || blinking(snap), lost = snap.phase === "reconnecting" || snap.phase === "away";
  topbar.hidden = !up;
  padEl.hidden = !up || currentMode() !== "trackpad";
  btnHome.hidden = !live || !snap.home || standalone || !!far;
  if (btnHome.hidden) home.close();
  if (!up) menu.close();
  if (!live && was.phase === "live") stage.interrupt();
  if (!live && kb.isOpen()) kb.close();
  bottombar.hidden = !up || kb.isOpen();
  keybar.hidden = !live || !kb.isOpen();
  // 断一下网面板不关：接上以后还在原来那一段
  if (!live && !lost) progress.close();

  if (live) {
    const mac = snap.mac || t.appName, link = [snap.link === "direct" ? t.linkDirect : snap.link === "relay" ? t.linkRelay : "", snap.rttMs === null ? "" : `${snap.rttMs} ms`].filter(Boolean).join(" · ");
    say(byId("mac-name"), mac); say(byId("menu-mac"), mac);
    say(byId("link-meta"), link); say(byId("menu-link"), link);
    btnMac.setAttribute("aria-label", `${mac}, ${t.menuOpen}`);
    topbar.dataset.link = snap.link ?? "";
    btnQuality.hidden=false;
    const sharp = snap.quality === "sharp";
    say(byId("quality-name"), `${t.quality} · ${snap.quality==="auto"?word("自动"):sharp ? t.qualitySharp : t.qualitySmooth}`);
    say(byId("quality-label"), "›");
  }

  if (snap.screenW > 0 && snap.screenH > 0) setScreenSize(snap.screenW, snap.screenH);
  renderLayers(snap);
  permNotice.hidden = !(live && snap.perms.screen && !snap.perms.input && !snap.asks.length);
  asks.update(snap.asks, live, t);
  byId("app").dataset.phase=snap.phase;
  if(pendingAsk&&asks.go(pendingAsk))pendingAsk="";
  say(askPeek, t.askPeek.replace("{n}", String(snap.asks.length)));
  progress.update(snap.talks, snap.detail, lost);
  progress.refresh();
  // 旧版电脑只有进度摘要，继续用原来的列表和详情，不生成对话内容。
  if (!demoMode&&!pages) {
    say(byId("progress-label"),word("对话"));
    byId("btn-progress").setAttribute("aria-label",word("对话")+" · "+t.progress);
  }
  renderDisplays(snap);
  renderStatus(snap);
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
      onHomeCode(code) {
        if (!home.isOpen() || !appleMobile) return;
        homeCode = code;
        btnHomeCopy.disabled = false;
        btnHomeCopy.textContent = t.homeCopy;
      },
      onState(snap) {
        render(snap);
      },
      onSwap() {
        hardwareInput.release();
        stage.interrupt();
        holdFrame(); jpeg.reset();
        hasDirectFrame = false; hasRelayFrame = false; resetVideo();
      },
      // 快速切出去时只留一帧，页面隐藏后立即释放。
      onRest() {
        if (document.hidden) dropHold();
        else holdFrame();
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
      onJpeg(bytes, ack) {
        jpeg.push(bytes, ack);
      },
      onCursor(x, y) {
        stage.syncCursor(x, y);
      },
    });
bind(client);
latestSnap = client.snapshot();

/** 开了一层：手上正做的手势先停，键盘先收。 */
function covered(open: boolean): void {
  asks.reveal();
  if (open) {
    hardwareInput.release();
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
  if (!open) homeCode = "";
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
document.addEventListener("desk-loaded",()=>asks.update(latestSnap.asks,latestSnap.phase==="live",t));
document.addEventListener("show-ask",()=>{
  const id=byId("ask-track").querySelector<HTMLElement>('[data-front=true]')?.dataset.id;
  const ask=latestSnap.asks.find(a=>a.id===id);
  if(ask?.talk) pages?.route(ask.talk);
  if(id) asks.go(id);
});
const asks = new AskDeck(byId("ask-bar"), byId("ask-track"), t, {
  answer: (id, ok, picks) => client.answerAsk(id, ok, picks),
  onExpand: () => stage.interrupt(),
  onGone: () => flash(t.askGone),
});

// 手势说明看过几次就不再占地方
const HINT_KEY = "sp_pad_hint";
let hintSeen = 0;
try { hintSeen = demoMode || far ? 0 : Number(localStorage.getItem(HINT_KEY)) || 0; } catch { /* 无痕窗口不给存 */ }
padHintEl.hidden = hintSeen >= 3;

const canControl = (): boolean => (demoMode || !can("point") || !!pointer.epoch) && hasActiveFrame() && holdCanvas.hidden && latestSnap.perms.screen && latestSnap.perms.input;
const hardwareInput = hardware(client, () => page === -1 && latestSnap.phase === "live" && canControl() && layer().hidden);
const stage = new StageController(stageEl, padEl, surfaceEl, {
  onInput(msg) {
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
  onActivity() {
    if (currentMode() !== "trackpad" || padHintEl.dataset.seen) return;
    padHintEl.dataset.seen = "true";
    try { if (!demoMode&&!far) localStorage.setItem(HINT_KEY, String(hintSeen + 1)); } catch { /* 同上 */ }
  },
});

const kb = new KeyboardController(imeInput, keybar, appRoot, {
  onInput(msg) {
    if (canControl()) client.sendInput(msg);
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
btnQuality.onclick=()=>{
 menu.close();const d=choices(word("画质"));
 for(const q of ["auto","smooth","sharp"] as const){
 if(q==="auto"&&!can("point"))continue;
 const b=button(word(q==="auto"?"自动":q==="smooth"?"流畅":"清晰"),()=>{client.setQuality(q);close()},"choice");
 b.setAttribute("aria-pressed",String(latestSnap.quality===q));d.append(b)
 }
};
btnDisconnect.addEventListener("click", () => {
  menu.close();
  dropHold();
  client.disconnect();
  dropPicture();
  dropHold();
});
askPeek.addEventListener("click", () => kb.close());
btnZoom.addEventListener("click", () => stage.resetZoom());
btnKb.addEventListener("click", () => kb.toggleFromClick());

btnHome.addEventListener("click", () => {
  if (btnHome.hidden || !(client instanceof RemoteClient)) return;
  menu.close();
  home.open();
  if (appleMobile) {
    btnHomeCopy.textContent = t.homePreparing;
    btnHomeCopy.disabled = true;
    client.requestHome();
  }
});
byId("btn-home-close").addEventListener("click", () => home.close());
btnHomeCopy.addEventListener("click", async () => {
  const code = homeCode;
  if (!code) return;
  try {
    // Safari 要求写剪贴板发生在点击中，不能在这里等网关回码。
    await navigator.clipboard.writeText(code);
    if (code === homeCode) btnHomeCopy.textContent = t.homeCopied;
  } catch {
    if (code === homeCode) btnHomeCopy.textContent = t.homeCopyRetry;
  }
});

homeInput.addEventListener("input", () => {
  homeInput.value = homeInput.value.trim();
  homeError.hidden = true;
});
homeForm.addEventListener("submit", (event) => {
  event.preventDefault();
  if (homeForm.hidden) return;
  if (client instanceof DemoClient) {
    homeInput.value="";
    client.restart();
    return;
  }
  if (!(client instanceof RemoteClient) || !client.pairHome(homeInput.value)) {
    homeError.textContent = t.homeInvalid;
    homeError.hidden = false;
    return;
  }
  homeInput.value = "";
  homeInput.blur();
});

btnStatusAction.addEventListener("click", () => {
  if(latestSnap.phase==="live"&&pages){pages.hide();return}
 if(latestSnap.away==="sleep"){
 if(far)run(async()=>{const {sent}=await far.wake();say(byId("status-desc"),word(sent?"发出去了，还没回应":"请检查电脑的网络连接"));client.reconnectNow()});
 else client.reconnectNow();
 return
 }
 if (status?.rescan) {
    rescanSteps.hidden = false;
    btnStatusAction.hidden = true;
    byId("status-inner").scrollTop = 1e4;
  } else if (latestSnap.phase === "invalid-qr" || latestSnap.phase === "disconnected" || latestSnap.phase === "closed") client.restart();
  else client.reconnectNow();
});

const onVideoReady = () => {
  if (videoEl.srcObject && videoEl.videoWidth > 0 && videoEl.videoHeight > 0) {
    hasDirectFrame = true;
    document.dispatchEvent(new Event("preview"));
    dropHold();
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
  if (document.hidden) { stage.interrupt(); jpeg.reset(); dropHold(); kb.close(); }
  asks.update(latestSnap.asks, latestSnap.phase === "live", t);
  armHold();
  void syncWakeLock();
});

// 转屏时画面区跟着变（横屏底栏挪到右边），电脑画面要重新算放多大
new ResizeObserver(() => stage.layout()).observe(stageEl);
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
  latestSnap=client.snapshot();
  applyMode();
  far?.onLook(next=>{look=next;render(client.snapshot())});
  client.start();
}
