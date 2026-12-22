import type { MobileReview as PhoneAsk } from "../../product/phone";
import { findMatchingAsk } from "./review";
import { FrameQueue } from "./frames";
import { RemoteClient, type ClientSnapshot } from "./client";
import { DemoClient, drawDemoDesktop, isDemoMode, type ClientLike } from "./demo";
import { StageController, type ControlMode } from "./gesture";
import { KeyboardController } from "./keyboard";
import { ProgressController } from "./progress";
import { TEXT, detectPhoneLang, type Lang, type TextPack } from "./text";

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`missing element #${id}`);
  return el as T;
}

const appRoot = byId<HTMLDivElement>("app");
const topbar = byId<HTMLElement>("topbar");
const macNameEl = byId<HTMLSpanElement>("mac-name");
const linkMetaEl = byId<HTMLSpanElement>("link-meta");
const btnDisplay = byId<HTMLButtonElement>("btn-display");
const displayLabelEl = byId<HTMLSpanElement>("display-label");
const btnDisconnect = byId<HTMLButtonElement>("btn-disconnect");
const standalone = matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
const appleMobile = /iPhone|iPad|iPod/i.test(navigator.userAgent) || (/Macintosh/i.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
const btnHome = byId<HTMLButtonElement>("btn-home");
const homeLayer = byId<HTMLElement>("home-layer");
const btnHomeCopy = byId<HTMLButtonElement>("btn-home-copy");
const btnHomeClose = byId<HTMLButtonElement>("btn-home-close");
const homeForm = byId<HTMLFormElement>("home-form");
const homeInput = byId<HTMLInputElement>("home-code");
const homeError = byId<HTMLElement>("home-error");
let homeCode = "";
const displayPicker = byId<HTMLDivElement>("display-picker");

const askBar = byId<HTMLElement>("ask-bar");
const askTagEl = byId<HTMLSpanElement>("ask-tag");
const askWhoEl = byId<HTMLSpanElement>("ask-who");
const askCountEl = byId<HTMLButtonElement>("ask-count");
const askProject = byId<HTMLSpanElement>("ask-project");
const askWhy = byId<HTMLDivElement>("ask-why");
const askFold = byId<HTMLButtonElement>("ask-fold");
const askTitleEl = byId<HTMLDivElement>("ask-title");
const askDetailEl = byId<HTMLDivElement>("ask-detail");
const btnAskAllow = byId<HTMLButtonElement>("btn-ask-allow");
const btnAskDeny = byId<HTMLButtonElement>("btn-ask-deny");

const permNotice = byId<HTMLDivElement>("perm-notice");

const stageEl = byId<HTMLElement>("stage");
const surfaceEl = byId<HTMLDivElement>("surface");
const videoEl = byId<HTMLVideoElement>("video");
const holdCanvas = byId<HTMLCanvasElement>("hold-canvas");
const relayCanvas = byId<HTMLCanvasElement>("relay-canvas");
const relayCtx = relayCanvas.getContext("2d")!;
const padEl = byId<HTMLElement>("pad");
const padHintEl = byId<HTMLElement>("pad-hint");
const pointerEl = byId<HTMLDivElement>("pointer");
const tapFxEl = byId<HTMLDivElement>("tap-fx");
const turnHint = byId<HTMLDivElement>("turn-hint");
const dragPillEl = byId<HTMLDivElement>("drag-pill");

const statusLayer = byId<HTMLElement>("status-layer");
const statusLineEl = byId<HTMLDivElement>("status-line");
const statusTitleEl = byId<HTMLHeadingElement>("status-title");
const statusDescEl = byId<HTMLParagraphElement>("status-desc");
const btnStatusAction = byId<HTMLButtonElement>("btn-status-action");

const bottombar = byId<HTMLElement>("bottombar");
const btnQuality = byId<HTMLButtonElement>("btn-quality");
const btnZoom = byId<HTMLButtonElement>("btn-zoom");
const btnKb = byId<HTMLButtonElement>("btn-kb");
const kbLabelEl = byId<HTMLSpanElement>("kb-label");

const keybar = byId<HTMLDivElement>("keybar");
const btnKbHide = byId<HTMLButtonElement>("btn-kb-hide");
const btnCmdSpace = byId<HTMLButtonElement>("btn-cmd-space");
const imeInput = byId<HTMLTextAreaElement>("ime-input");

const demoMode = isDemoMode();
if (demoMode) {
  surfaceEl.dataset.demo = "true";
  drawDemoDesktop(surfaceEl);
}

let lang: Lang = detectPhoneLang();
let t: TextPack = TEXT[lang];
let hasDirectFrame = false;
let hasRelayFrame = false;
let everHadFrame = false;
let pickerOpen = false;
let wakeLock: WakeLockSentinel | null = null;
let currentAskId: string | null = null;
let pinnedAskId: string | null = null;
let videoEpoch = 0;
let directReady: (() => void) | undefined;
let latestSnap: ClientSnapshot;

// 横着画面占满，直接点；竖着下半屏空着，正好当触控板。跟着手机的方向走，不用人选
const sideways = matchMedia("(orientation: landscape)");
const topActions = byId("topbar-actions");
const railTop = byId("rail-top");
const currentMode = (): ControlMode => (sideways.matches ? "direct" : "trackpad");
function applyMode(): void {
  const mode = currentMode();
  appRoot.dataset.mode = mode;
  // 横屏没有顶栏：切屏和断开挪到右边那列，不压着电脑画面
  if (sideways.matches) railTop.prepend(btnDisconnect, btnDisplay);
  else { topActions.prepend(btnDisplay); topActions.append(btnDisconnect); }
  closePicker();
  stage.setMode(mode);
  render(latestSnap);
  stage.layout();
}

function closePicker(): void {
  pickerOpen = false;
  displayPicker.hidden = true;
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
  btnDisconnect.textContent = t.disconnect;
  btnHome.textContent = byId("home-heading").textContent = t.addHome;
  btnHomeClose.textContent = t.closeSheet;
  byId("home-steps").hidden = !appleMobile;
  byId("home-share").textContent = t.homeShare;
  byId("home-open").textContent = t.homeOpen;
  byId("home-note").textContent = appleMobile ? t.homeValidity : t.homeInstall;
  homeInput.placeholder = t.homePaste;
  homeInput.setAttribute("aria-label", t.homePaste);
  byId("btn-home-connect").textContent = t.homeConnect;
  padHintEl.textContent = t.padHint;
  kbLabelEl.textContent = t.keyboard;
  btnKbHide.textContent = t.hideKeyboard;
  btnCmdSpace.textContent = t.spaceKey;
  askTagEl.textContent = t.askLabel;
  btnAskAllow.textContent = t.askAllowOnce;
  btnAskDeny.textContent = t.askDeny;
  dragPillEl.textContent = t.dragActive;
  permNotice.textContent = t.permInputNotice;
}

function hasActiveFrame(): boolean {
  return demoMode || hasDirectFrame || hasRelayFrame;
}

/** 该显示中转那一路吗。刚切过去、新的一路还没出画面时，留着原来那一路。 */
function relayShown(link: ClientSnapshot["link"]): boolean {
  return link === "relay" ? hasRelayFrame || !hasDirectFrame : hasRelayFrame && !(link === "direct" && hasDirectFrame);
}

const HOLD_MAX_MS = 4000;
let holdTimer: number | null = null;
/** 把眼前这一帧垫在上面，新画面来了再撤，中间不露黑底。 */
function holdFrame(): void {
  if (!hasActiveFrame() || demoMode) return;
  const relay = relayShown(latestSnap.link);
  const w = relay ? relayCanvas.width : videoEl.videoWidth;
  const h = relay ? relayCanvas.height : videoEl.videoHeight;
  // 已经垫着的不重画：这时底下可能正黑着
  if (holdCanvas.hidden) {
    if (w <= 0 || h <= 0) return;
    const scale = Math.min(1, 1440 / Math.max(w,h));
    holdCanvas.width = Math.max(1, Math.round(w*scale));
    holdCanvas.height = Math.max(1, Math.round(h*scale));
    try {
      holdCanvas.getContext("2d")?.drawImage(relay ? relayCanvas : videoEl, 0, 0, holdCanvas.width, holdCanvas.height);
      holdCanvas.hidden = false;
    } catch { return; }
  }
  if (holdTimer !== null) window.clearTimeout(holdTimer);
  holdTimer = window.setTimeout(() => {
    // 等太久了：别让人对着一张不动的旧图操作
    dropHold();
    hasDirectFrame = false;
    hasRelayFrame = false;
    render(latestSnap);
  }, HOLD_MAX_MS);
}
function dropHold(): void {
  if (holdTimer !== null) window.clearTimeout(holdTimer);
  holdTimer = null;
  holdCanvas.hidden = true;
  if (holdCanvas.width) holdCanvas.width = holdCanvas.height = 0;
}

async function syncWakeLock(): Promise<void> {
  const want = latestSnap.phase === "live" && document.visibilityState === "visible";
  if (!want) {
    if (wakeLock) {
      try {
        await wakeLock.release();
      } catch {}
      wakeLock = null;
    }
    return;
  }
  if (wakeLock || !("wakeLock" in navigator) || !navigator.wakeLock?.request) return;
  try {
    wakeLock = await navigator.wakeLock.request("screen");
    wakeLock.addEventListener("release", () => {
      wakeLock = null;
    });
  } catch {
    // 非 HTTPS 或系统省电模式拿不到就算了
  }
}

function showTapFeedback(x: number, y: number, kind: "left" | "right" | "drag"): void {
  tapFxEl.style.setProperty("--tx", `${Math.round(x)}px`);
  tapFxEl.style.setProperty("--ty", `${Math.round(y)}px`);
  tapFxEl.removeAttribute("data-show");
  void tapFxEl.offsetWidth;
  tapFxEl.dataset.show = kind;
}

const jpeg = new FrameQueue<Uint8Array>(async (bytes, current) => {
  const blob = new Blob([new Uint8Array(bytes)], { type: "image/jpeg" });
  let img: ImageBitmap | HTMLImageElement | undefined, url: string | undefined;
  try {
    if (typeof createImageBitmap === "function") img = await createImageBitmap(blob);
    else {
      url = URL.createObjectURL(blob);
      img = new Image();
      const element = img;
      await new Promise<void>((ok, fail) => {
        element.onload = () => ok(); element.onerror = fail; element.src = url!;
      });
    }
    if (!current()) return;
    const w = img.width, h = img.height;
    if (w <= 0 || h <= 0) return;
    if (relayCanvas.width !== w || relayCanvas.height !== h) {
      relayCanvas.width = w;
      relayCanvas.height = h;
    }
    relayCtx.drawImage(img, 0, 0);
    // 稳态下只画布，不触发任务列表、批准卡和工具栏的布局。
    if (!hasRelayFrame || !holdCanvas.hidden || relayCanvas.hidden) {
      hasRelayFrame = everHadFrame = true;
      dropHold();
      renderLayers(latestSnap);
      renderStatus(latestSnap);
    }
    if (!latestSnap.screenW || !latestSnap.screenH) setScreenSize(w, h);
  } finally {
    if (img && "close" in img) img.close();
    if (url) URL.revokeObjectURL(url);
  }
});

function renderDisplayPicker(snap: ClientSnapshot): void {
  if (snap.displays.length <= 1) {
    btnDisplay.hidden = true;
    pickerOpen = false;
    displayPicker.hidden = true;
    return;
  }
  btnDisplay.hidden = false;
  const idx = Math.max(0, snap.displays.findIndex((d) => d.id === snap.display));
  displayLabelEl.textContent = `${idx + 1}/${snap.displays.length}`;
  displayPicker.hidden = !pickerOpen;
  if (!pickerOpen) return;

  displayPicker.textContent = "";
  for (const d of snap.displays) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "display-opt";
    btn.dataset.active = d.id === snap.display ? "true" : "false";

    const nameSpan = document.createElement("span");
    nameSpan.textContent = d.name;
    const resSpan = document.createElement("span");
    resSpan.className = "display-res";
    resSpan.textContent = `${d.w}×${d.h}`;
    btn.append(nameSpan, resSpan);

    btn.addEventListener("click", () => {
      pickerOpen = false;
      displayPicker.hidden = true;
      client.selectDisplay(d.id);
    });
    displayPicker.append(btn);
  }
}

function orderedAsks(list: PhoneAsk[]): PhoneAsk[] {
  if (!pinnedAskId || list.length <= 1) return list;
  const idx = list.findIndex((a) => a.id === pinnedAskId);
  if (idx <= 0) {
    if (idx === -1) pinnedAskId = null;
    return list;
  }
  const target = list[idx]!;
  return [target, ...list.slice(0, idx), ...list.slice(idx + 1)];
}

let expanded = false;
let displayed: PhoneAsk | undefined;
let lastAnswer = -Infinity;
let lastReview = -Infinity;
let lastPress: string | null = null;
let askCount = 0;
let askLanguage:Lang|undefined;

function needsReview() {
  if (expanded) return false;
  return [askTitleEl,askDetailEl,askWhy,askProject,askWhoEl].some(el=>!el.hidden &&
    (!el.clientHeight || el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1));
}
function measureReview() {
  if (askBar.hidden || !displayed) return;
  const label = displayed.desktopOnly ? t.askOnMac : needsReview() ? t.askReview : t.askAllowOnce;
  if (label !== btnAskAllow.textContent) btnAskAllow.textContent = label;
  btnAskAllow.disabled = !!displayed.desktopOnly;
}
function expandReview(next:boolean) {
  expanded = next;
  askBar.dataset.expanded = String(next);
  askFold.setAttribute("aria-expanded", String(next));
  askFold.textContent = next ? t.askFold : t.askMore;
  askBar.querySelector(".ask-body")!.scrollTop = 0;
  if (next) { lastReview = performance.now(); stage.interrupt(); }
  measureReview();
}
function renderAsks(snap: ClientSnapshot): void {
  const asks = orderedAsks(snap.asks);
  const first = asks[0];
  if (snap.phase !== "live" || !first) {
    currentAskId = pinnedAskId = null;
    displayed = undefined;
    askBar.hidden = true;
    return;
  }
  if (first === displayed && askCount === asks.length && askLanguage === lang) return;
  const keep = expanded && first.id === currentAskId && displayed?.title === first.title && displayed?.detail === first.detail;
  currentAskId = first.id;
  displayed = first;
  askCount = asks.length;
  askLanguage = lang;
  askBar.hidden = false;
  askWhoEl.textContent = first.who;
    askWhoEl.title = first.who;
  askProject.hidden = !first.project;
  askProject.textContent = first.project ?? "";
    askProject.title = first.project ?? "";
  askTitleEl.textContent = first.title;
    askTitleEl.title = first.title;
  askDetailEl.hidden = !first.detail && !first.desktopOnly;
  askDetailEl.textContent = first.desktopOnly ? t.askDesktop : first.detail ?? "";
    askDetailEl.title = first.desktopOnly ? t.askDesktop : first.detail ?? "";
  askWhy.hidden = !first.why;
  askWhy.textContent = first.why ?? "";
    askWhy.title = first.why ?? "";
  askCountEl.hidden = asks.length < 2;
  askCountEl.textContent = t.askNext + "  " + (snap.asks.indexOf(first)+1) + "/" + asks.length;
  askFold.hidden = false;
  expandReview(keep);
}

askFold.onclick = () => expandReview(!expanded);
askCountEl.onclick = () => {
  const list = latestSnap.asks;
  if (list.length<2) return;
  pinnedAskId = list[(list.findIndex(a=>a.id===currentAskId)+1)%list.length]!.id;
  renderAsks(latestSnap);
};
new ResizeObserver(measureReview).observe(askBar);

function answerReview(event: MouseEvent, ok:boolean) {
  const id = currentAskId;
  // 按下到抬起之间请求可能已撤回，防止第二次点击落到下一条。
  const stale = event.detail > 0 && lastPress !== id;
  lastPress = null;
  if (stale || !id || !displayed || performance.now() - lastAnswer < 460) return;
  if (ok && (displayed.desktopOnly || performance.now()-lastReview < 280)) return;
  if (ok && needsReview()) { expandReview(true); return; }
  lastAnswer = performance.now();
  if (pinnedAskId === id) pinnedAskId = null;
  client.answerAsk(id,ok);
}

/** 触控板模式下画面区正好是电脑屏幕的形状，剩下的高度都给触控板。 */
let knownW=0, knownH=0;
function setScreenSize(w: number, h: number): void {
  if (w===knownW && h===knownH) return;
  knownW=w; knownH=h;
  appRoot.style.setProperty("--screen-ratio", String(w / h));
  stage.setScreenSize(w, h);
}

function renderStatus(snap: ClientSnapshot): void {
  const live = snap.phase === "live";
  const missingScreen = live && !snap.perms.screen;
  const waitingFirstFrame = live && snap.perms.screen && !hasActiveFrame() && holdCanvas.hidden;

  if (live && !missingScreen && !waitingFirstFrame) {
    statusLayer.hidden = true;
    return;
  }

  let title = "";
  let desc = "";
  let busy = false;
  let actionLabel: string | null = null;
  let translucent = false;

  const pairing = standalone && (snap.phase === "no-secret" || snap.phase === "forgotten");
  homeForm.hidden = !pairing;
  if (pairing) {
    title = t.homeTitle;
    desc = t.homeHint;
    homeError.hidden = snap.phase !== "forgotten";
    homeError.textContent = snap.codeExpired ? t.homeExpired : t.stateForgottenTitle;
  } else if (missingScreen) {
    if (!snap.perms.input) {
      title = t.permBothTitle;
      desc = t.permBothDesc;
    } else {
      title = t.permScreenTitle;
      desc = t.permScreenDesc;
    }
  } else if (waitingFirstFrame) {
    title = t.stateLoadingVideoTitle;
    desc = t.stateLoadingVideoDesc;
    busy = true;
  } else {
    switch (snap.phase) {
      case "no-secret":
        title = t.stateNoSecretTitle;
        desc = t.stateNoSecretDesc;
        break;
      case "invalid-qr":
        title = t.stateInvalidQrTitle;
        desc = t.stateInvalidQrDesc;
        actionLabel = snap.usingDevice ? t.connectRemembered : null;
        break;
      case "bad-secret":
        title = t.stateBadSecretTitle;
        desc = t.stateBadSecretDesc;
        break;
      case "connecting":
        title = t.stateConnectingTitle;
        desc = t.stateConnectingDesc;
        busy = true;
        break;
      case "unsupported":
        title = t.stateUnsupportedTitle;
        desc = t.stateUnsupportedDesc;
        break;
      case "wait":
        title = t.stateWaitTitle;
        desc = t.stateWaitDesc;
        busy = true;
        break;
      case "reconnecting":
        title = t.stateReconnectingTitle;
        desc = t.stateReconnectingDesc;
        busy = true;
        actionLabel = t.reconnectNow;
        translucent = everHadFrame;
        break;
      case "away":
        title = t.stateAwayTitle;
        desc = t.stateAwayDesc;
        busy = true;
        actionLabel = t.reconnectNow;
        translucent = everHadFrame;
        break;
      case "forgotten":
        title = t.stateForgottenTitle;
        desc = t.stateForgottenDesc;
        break;
      case "denied":
        title = t.stateDeniedTitle;
        desc = t.stateDeniedDesc;
        break;
      case "used":
        title = t.stateUsedTitle;
        desc = t.stateUsedDesc;
        break;
      case "expired":
        title = t.stateExpiredTitle;
        desc = t.stateExpiredDesc;
        break;
      case "busy":
        title = t.stateBusyTitle;
        desc = t.stateBusyDesc;
        actionLabel = t.retry;
        break;
      case "closed":
        title = t.stateClosedTitle;
        // 记住的手机：电脑那边只是结束了这一次，随时能再连
        desc = snap.usingDevice ? t.stateDisconnectedDeviceDesc : t.stateClosedDesc;
        actionLabel = snap.usingDevice ? t.retry : null;
        break;
      case "disconnected":
        title = t.stateDisconnectedTitle;
        desc = snap.usingDevice ? t.stateDisconnectedDeviceDesc : t.stateDisconnectedDesc;
        actionLabel = snap.usingDevice ? t.retry : null;
        break;
      case "live":
        break;
    }
  }

  statusLayer.hidden = false;
  statusLayer.dataset.translucent = translucent ? "true" : "false";
  statusLineEl.dataset.busy = busy ? "true" : "false";
  statusTitleEl.textContent = title;
  statusDescEl.textContent = desc;
  if (actionLabel) {
    btnStatusAction.hidden = false;
    btnStatusAction.textContent = actionLabel;
  } else {
    btnStatusAction.hidden = true;
  }
}

function renderLayers(snap:ClientSnapshot) {
  if (demoMode) {
    relayCanvas.hidden = true;
    videoEl.hidden = true;
  } else {
    const showRelay = relayShown(snap.link);
    // 直连的画面接上了，中转那张就作废，下次切过去要等新的
    if (snap.link === "direct" && hasDirectFrame) hasRelayFrame = false;
    relayCanvas.hidden = !showRelay;
    videoEl.hidden = showRelay;
  }
}

function render(snap: ClientSnapshot): void {
  if (snap.phase !== "live" || snap.link === "direct" || (latestSnap && (latestSnap.display !== snap.display || latestSnap.quality !== snap.quality))) jpeg.reset();
  if (latestSnap && latestSnap.phase === "live" && (snap.phase !== "live" || !snap.perms.screen || !snap.perms.input)) stage.interrupt();
  latestSnap = snap;
  if (snap.lang && snap.lang !== lang) {
    lang = snap.lang;
    t = TEXT[lang];
    applyStaticLabels();
    progress.setTextPack(t);
  }

  const live = snap.phase === "live";
  topbar.hidden = !live;
  padEl.hidden = !live || currentMode() !== "trackpad";
  btnHome.hidden = !live || !snap.home || standalone;
  if (btnHome.hidden && !homeLayer.hidden) closeHome();
  bottombar.hidden = !live || kb.isOpen();
  keybar.hidden = !live || !kb.isOpen();
  if (!live && kb.isOpen()) {
    kb.close();
  }
  if (!live && progress.isOpen()) {
    progress.close();
  }

  if (live) {
    macNameEl.textContent = snap.mac || t.appName;
    macNameEl.title = snap.mac || t.appName;
    const parts: string[] = [];
    if (snap.link === "direct") parts.push(t.linkDirect);
    else if (snap.link === "relay") parts.push(t.linkRelay);
    if (snap.rttMs !== null) parts.push(`${snap.rttMs} ms`);
    linkMetaEl.textContent = parts.join(" · ");
    linkMetaEl.title = linkMetaEl.textContent;
    const sharp = snap.quality === "sharp";
    byId("quality-label").textContent = sharp ? t.qualitySharp : t.qualitySmooth;
    btnQuality.setAttribute("aria-label",lang === "zh" ? (sharp ? "切换到流畅画质" : "切换到清晰画质") : (sharp ? "Switch to smooth" : "Switch to sharp"));
    topbar.dataset.link = snap.link ?? "";
  }

  if (snap.screenW > 0 && snap.screenH > 0) {
    setScreenSize(snap.screenW, snap.screenH);
  }

  renderLayers(snap);

  permNotice.hidden = !(live && snap.perms.screen && !snap.perms.input && snap.asks.length === 0);

  if (snap.asks.length > 0 && pickerOpen) {
    pickerOpen = false;
    displayPicker.hidden = true;
  }
  progress.update(snap.talks, snap.detail);
  renderDisplayPicker(snap);
  renderAsks(snap);
  renderStatus(snap);
  void syncWakeLock();
}

const client: ClientLike = demoMode
  ? new DemoClient((snap) => {
      render(snap);
    })
  : new RemoteClient({
      onHomeCode(code) {
        if (homeLayer.hidden || !appleMobile) return;
        homeCode = code;
        btnHomeCopy.disabled = false;
        btnHomeCopy.textContent = t.homeCopy;
      },
      onState(snap) {
        render(snap);
      },
      onSwap() {
        stage.interrupt();
        holdFrame(); jpeg.reset();
        hasDirectFrame = false; hasRelayFrame = false; directReady = undefined; videoEpoch++;
      },
      onStream(stream, ready) {
        const epoch = ++videoEpoch;
        directReady = undefined;
        if (!stream) {
          dropHold();
          hasDirectFrame = false;
          hasRelayFrame = false;
          videoEl.srcObject = null;
          return;
        }
        if (videoEl.srcObject !== stream) videoEl.srcObject = stream;
        const seen = () => { if (epoch === videoEpoch && videoEl.srcObject === stream) { onVideoReady(); ready?.(); } };
        if (typeof videoEl.requestVideoFrameCallback === "function") videoEl.requestVideoFrameCallback(seen);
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

const progress = new ProgressController(t, {
  onWatch(talkId) {
    client.watchTalk(talkId);
  },
  onGoApprove(talk) {
    const matched = findMatchingAsk(latestSnap.asks, talk);
    if (!matched) return false;
    pinnedAskId = matched.id;
    renderAsks(latestSnap);
    return true;
  },
  onOpenChange(open) {
    if (open) {
      stage.interrupt();
      if (kb.isOpen()) kb.close();
      if (pickerOpen) {
        pickerOpen = false;
        displayPicker.hidden = true;
      }
    }
  },
});

latestSnap = client.snapshot();

const stage = new StageController(stageEl, padEl, surfaceEl, {
  onInput(msg) {
    if (msg.k !== "up" && (progress.isOpen() || !hasActiveFrame() || !holdCanvas.hidden || !latestSnap.perms.screen || !latestSnap.perms.input)) return;
    client.sendInput(msg);
  },
  onZoomChange(zoom) {
    if (zoom > 1.05) {
      btnZoom.hidden = false;
      btnZoom.textContent = `${zoom.toFixed(1)}×`;
    } else {
      btnZoom.hidden = true;
    }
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
    if (currentMode() === "trackpad") padHintEl.dataset.seen = "true";
    if (pickerOpen) {
      pickerOpen = false;
      displayPicker.hidden = true;
    }
  },
});

const kb = new KeyboardController(imeInput, keybar, appRoot, {
  onInput(msg) {
    if (!hasActiveFrame() || !holdCanvas.hidden || !latestSnap.perms.screen || !latestSnap.perms.input) return;
    client.sendInput(msg);
  },
  onVisibilityChange(open) {
    appRoot.dataset.kb = open ? "true" : "false";
    if (open) {
      pickerOpen = false;
      displayPicker.hidden = true;
      if (progress.isOpen()) {
        progress.close();
      }
    }
    render(latestSnap);
    stage.layout();
  },
  onViewportChange() {
    stage.layout();
  },
});

btnDisplay.addEventListener("click", () => {
  const { displays, display } = latestSnap;
  // 竖着又有三块以上才列单子；其余点一下就换到下一块，不在画面上展开东西
  if (!sideways.matches && displays.length > 2) {
    pickerOpen = !pickerOpen;
    renderDisplayPicker(latestSnap);
    return;
  }
  const next = displays[(displays.findIndex((d) => d.id === display) + 1) % displays.length];
  if (!next) return;
  client.selectDisplay(next.id);
  flash(next.name);
});

function closeHome(): void {
  homeCode = "";
  homeLayer.hidden = true;
  if (!btnHome.hidden) btnHome.focus();
}

btnHome.addEventListener("click", () => {
  if (btnHome.hidden || !(client instanceof RemoteClient)) return;
  if (kb.isOpen()) kb.close();
  pickerOpen = false;
  displayPicker.hidden = true;
  homeLayer.hidden = false;
  btnHomeClose.focus();
  if (appleMobile) {
    btnHomeCopy.textContent = t.homePreparing;
    btnHomeCopy.disabled = true;
    client.requestHome();
  }
});
btnHomeClose.addEventListener("click", closeHome);
byId("home-backdrop").addEventListener("click", closeHome);
homeLayer.addEventListener("keydown", (event) => {
  if (event.key === "Escape") closeHome();
});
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
  if (homeForm.hidden || !(client instanceof RemoteClient)) return;
  if (!client.pairHome(homeInput.value)) {
    homeError.textContent = t.homeInvalid;
    homeError.hidden = false;
    return;
  }
  homeInput.value = "";
  homeInput.blur();
});

btnDisconnect.addEventListener("click", () => {
  hasDirectFrame = false;
  hasRelayFrame = false;
  everHadFrame = false;
  dropHold();
  client.disconnect();
});

for (const btn of [btnAskAllow,btnAskDeny]) btn.addEventListener("pointerdown",()=>{lastPress=currentAskId;});
btnAskAllow.addEventListener("click",e=>answerReview(e,true));
btnAskDeny.addEventListener("click",e=>answerReview(e,false));

btnStatusAction.addEventListener("click", () => {
  if (latestSnap.phase === "invalid-qr" || latestSnap.phase === "disconnected" || latestSnap.phase === "closed") {
    client.restart();
  } else {
    client.reconnectNow();
  }
});

btnQuality.addEventListener("click", () => {
  const next = latestSnap.quality === "sharp" ? "smooth" : "sharp";
  client.setQuality(next);
});

btnZoom.addEventListener("click", () => {
  stage.resetZoom();
});

btnKb.addEventListener("click", () => {
  kb.toggleFromClick();
});

const onVideoReady = () => {
  if (videoEl.videoWidth > 0 && videoEl.videoHeight > 0) {
    hasDirectFrame = true;
    everHadFrame = true;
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
  if (document.hidden) { stage.interrupt(); jpeg.reset(); }
  void syncWakeLock();
});

// 转屏时画面区跟着变（横屏底栏挪到右边），电脑画面要重新算放多大
new ResizeObserver(() => stage.layout()).observe(stageEl);

sideways.addEventListener("change", () => {
  applyMode();
  if (latestSnap.phase === "live" && !kb.isOpen()) flash(sideways.matches ? t.nowDirect : t.nowTrackpad);
});

applyStaticLabels();
applyMode();
client.start();
