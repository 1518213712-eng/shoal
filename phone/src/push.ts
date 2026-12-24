import type { NotifyCalls, Reminder } from "../../product/extras";

export type PushStatus = "temporary" | "unsupported" | "home" | "denied" | "ready";
export type PushRoute = { kind: Reminder; id: string; talk?: string } | { kind: "test" };
type Save = (data: NotifyCalls["notify.web"][0]) => Promise<unknown>;

export function pushStatus(fixed: boolean): PushStatus {
  if (!fixed || location.protocol !== "https:") return "temporary";
  const ios = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const version = ios && /(?:OS |Version\/)(\d+)[_.](\d+)/.exec(navigator.userAgent);
  if (version && (+version[1] < 16 || (+version[1] === 16 && +version[2] < 4))) return "unsupported";
  const home = (navigator as Navigator & { standalone?: boolean }).standalone || globalThis.matchMedia?.("(display-mode: standalone)").matches;
  // iOS 在普通标签页里也可能不暴露 PushManager。
  if (ios && !home) return "home";
  if (!globalThis.isSecureContext || !("serviceWorker" in navigator) || typeof PushManager === "undefined" ||
      typeof Notification === "undefined" || typeof ServiceWorkerRegistration === "undefined" ||
      !("showNotification" in ServiceWorkerRegistration.prototype)) return "unsupported";
  if (Notification.permission === "denied") return "denied";
  return home ? "ready" : "home";
}

/** 进入设置时预先完成注册。返回后才能启用按钮，点按时不能先等网络或注册。 */
export async function preparePush(fixed: boolean) {
  const status = pushStatus(fixed);
  if (status !== "ready") throw Error(status);
  await navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" });
  return navigator.serviceWorker.ready;
}

function decode(key: string) {
  const value = key.replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(value), c => c.charCodeAt(0));
}

function encode(key: ArrayBuffer | null) {
  if (!key) throw Error("missing push key");
  return btoa(String.fromCharCode(...new Uint8Array(key))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function subscription(sub: PushSubscription) {
  return { endpoint: sub.endpoint, p256dh: encode(sub.getKey("p256dh")), auth: encode(sub.getKey("auth")) };
}

/** 直接在点按处理函数中调用。已有订阅在重试时由浏览器复用。 */
export async function subscribePush(reg: ServiceWorkerRegistration, key: string, save: Save) {
  const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: decode(key) });
  await save(subscription(sub));
}

/** 仅在 notify.state 返回 web 时同步浏览器轮换后的订阅。换签名密钥须重新点按。 */
export async function restorePush(reg: ServiceWorkerRegistration, state: NotifyCalls["notify.state"][1], save: Save) {
  if (state.way !== "web" || Notification.permission !== "granted") return false;
  const sub = await reg.pushManager.getSubscription();
  if (!sub || (sub.expirationTime != null && sub.expirationTime <= Date.now())) return false;
  const key = sub.options.applicationServerKey;
  if (key && encode(key) !== state.key) return false;
  await save(subscription(sub));
  return true;
}

export async function unsubscribePush(reg: ServiceWorkerRegistration, off: () => Promise<unknown>) {
  try { await off(); }
  finally {
    const sub = await reg.pushManager.getSubscription();
    if (sub) await sub.unsubscribe();
  }
}

export function pushRoute(raw: unknown): PushRoute | undefined {
  if (!raw || typeof raw !== "object") return;
  const { kind, id, talk } = raw as Record<string, unknown>;
  if (kind === "test") return { kind };
  const valid = (s: unknown): s is string => typeof s === "string" && /^[\w.:-]{1,160}$/.test(s);
  if (kind !== "ask" && kind !== "done" && kind !== "cut" && kind !== "quota" && kind !== "battery") return;
  if (!valid(id) || (talk !== undefined && !valid(talk))) return;
  return { kind, id, ...(talk && { talk }) };
}

/** 早于扫码逻辑调用。未连上时由页面暂存目标，连上后再导航。 */
export function onPushOpen(open: (route: PushRoute) => void) {
  const worker = navigator.serviceWorker;
  const receive = (event: MessageEvent) => {
    if (event.data?.type !== "shoal.notify") return;
    const route = pushRoute(event.data.route);
    if (route) open(route);
  };
  worker?.addEventListener("message", receive);
  if (location.hash.startsWith("#notify=")) {
    const params = new URLSearchParams(location.hash.slice(1));
    const route = pushRoute({ kind: params.get("notify"), id: params.get("id"), talk: params.get("talk") ?? undefined });
    history.replaceState(history.state, "", location.pathname + location.search);
    if (route) open(route);
  }
  return () => worker?.removeEventListener("message", receive);
}
