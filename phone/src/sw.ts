import { remote } from "./gen";
import { pushRoute } from "./push";

// 主项目用 DOM 类型，单独列出后台脚本需要的接口，避免把 WebWorker 全局类型带进页面。
interface Client {
  url: string;
  focus(): Promise<unknown>;
  postMessage(data: unknown): void;
}
interface Worker {
  registration: Pick<ServiceWorkerRegistration, "showNotification">;
  clients: {
    matchAll(options: { type: "window"; includeUncontrolled: true }): Promise<Client[]>;
    openWindow(path: string): Promise<unknown>;
  };
  addEventListener(type: "push", handle: (e: { data?: { json(): unknown }; waitUntil(p: Promise<unknown>): void }) => void): void;
  addEventListener(type: "notificationclick", handle: (e: { notification: Notification; waitUntil(p: Promise<unknown>): void }) => void): void;
}

const worker = globalThis as unknown as Worker;

async function navigate(data: unknown) {
  const route = pushRoute(data);
  const windows = await worker.clients.matchAll({ type: "window", includeUncontrolled: true });
  for (const client of windows) {
    const url = new URL(client.url);
    if (url.origin !== location.origin || !["/", "/index.html"].includes(url.pathname)) continue;
    try {
      await client.focus();
      if (route) client.postMessage({ type: "shoal.notify", route });
      return;
    } catch { /* 窗口可能刚关闭。 */ }
  }
  const hash = route ? "#notify=" + route.kind + (route.kind === "test" ? "" :
    "&id=" + encodeURIComponent(route.id) + (route.talk ? "&talk=" + encodeURIComponent(route.talk) : "")) : "";
  await worker.clients.openWindow("/" + hash);
}

worker.addEventListener("push", event => {
  let raw: unknown;
  try { raw = event.data?.json(); } catch { /* 即使载荷损坏，iOS 也必须显示通知。 */ }
  const data = (raw ?? {}) as Record<string, unknown>;
  const route = pushRoute(data.route);
  const tag = route && route.kind !== "test" ? JSON.stringify(route) : undefined;
  event.waitUntil(worker.registration.showNotification(
    typeof data.title === "string" && data.title ? data.title : remote.zh.appName,
    { body: typeof data.body === "string" ? data.body : "", data: route, tag },
  ));
});

worker.addEventListener("notificationclick", event => {
  event.notification.close();
  event.waitUntil(navigate(event.notification.data));
});

// 推送 worker 不接管页面请求。离线字体由 look/fonts.ts 只保存已经用过的同源分片。
