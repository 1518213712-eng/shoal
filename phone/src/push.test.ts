import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { onPushOpen, preparePush, pushStatus, restorePush, subscribePush, unsubscribePush } from "./push";

const register = vi.fn(), subscribe = vi.fn(), getSubscription = vi.fn(), unsubscribe = vi.fn();
const reg = { pushManager: { subscribe, getSubscription } } as unknown as ServiceWorkerRegistration;
const worker = Object.assign(new EventTarget(), { register, ready: Promise.resolve(reg) });
const browser = { userAgent: "iPhone OS 16_4", standalone: true, serviceWorker: worker };
const subscription = {
  endpoint: "https://web.push.apple.com/x", options: { applicationServerKey: Uint8Array.of(251, 255).buffer },
  unsubscribe, getKey: (key: string) => Uint8Array.of(key === "auth" ? 1 : 2).buffer,
};
const state = { key: "-_8", way: "web" as const, on: [] };
beforeEach(() => {
  vi.stubGlobal("navigator", { ...browser });
  vi.stubGlobal("location", { protocol: "https:", pathname: "/", search: "" });
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  vi.stubGlobal("PushManager", class {});
  vi.stubGlobal("Notification", { permission: "granted" });
  vi.stubGlobal("ServiceWorkerRegistration", class { showNotification() {} });
  vi.stubGlobal("isSecureContext", true);
  subscribe.mockResolvedValue(subscription);
  getSubscription.mockResolvedValue(subscription);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it("identifies temporary addresses, older systems, home screen and denial", () => {
  expect(pushStatus(false)).toBe("temporary");
  expect(pushStatus(true)).toBe("ready");
  vi.stubGlobal("Notification", { permission: "denied" });
  expect(pushStatus(true)).toBe("denied");
  vi.stubGlobal("PushManager", undefined);
  expect(pushStatus(true)).toBe("unsupported");
  vi.stubGlobal("navigator", { ...browser, standalone: false });
  expect(pushStatus(true)).toBe("home");
  vi.stubGlobal("navigator", { ...browser, standalone: false, userAgent: "iPhone OS 16_3" });
  expect(pushStatus(true)).toBe("unsupported");
});

it("pre-registers, then subscribes directly on tap and exports base64url keys", async () => {
  const save = vi.fn();
  await expect(preparePush(false)).rejects.toThrow("temporary");
  expect(register).not.toHaveBeenCalled();
  expect(await preparePush(true)).toBe(reg);
  expect(register).toHaveBeenCalledWith("/sw.js", { scope: "/", updateViaCache: "none" });
  expect(subscribe).not.toHaveBeenCalled();
  const result = subscribePush(reg, state.key, save);
  expect(subscribe).toHaveBeenCalledWith({ userVisibleOnly: true, applicationServerKey: Uint8Array.of(251, 255) });
  await result;
  expect(save).toHaveBeenCalledWith({ endpoint: subscription.endpoint, p256dh: "Ag", auth: "AQ" });
});

it("restores rotated endpoints without requesting permission or undoing opt-out", async () => {
  const save = vi.fn();
  expect(await restorePush(reg, state, save)).toBe(true);
  expect(await restorePush(reg, { ...state, way: undefined }, save)).toBe(false);
  expect(await restorePush(reg, { ...state, key: "another" }, save)).toBe(false);
  getSubscription.mockResolvedValueOnce(null).mockResolvedValueOnce({ ...subscription, expirationTime: 1 });
  expect(await restorePush(reg, state, save)).toBe(false);
  expect(await restorePush(reg, state, save)).toBe(false);
  expect(save).toHaveBeenCalledTimes(1);
  expect(subscribe).not.toHaveBeenCalled();
});

it("cancels both ends even when offline", async () => {
  const off = vi.fn().mockRejectedValueOnce(Error("offline"));
  await expect(unsubscribePush(reg, off)).rejects.toThrow("offline");
  expect(unsubscribe).toHaveBeenCalledOnce();
  getSubscription.mockResolvedValueOnce(null);
  await unsubscribePush(reg, off);
  expect(off).toHaveBeenCalledTimes(2);
});

it("consumes notification fragments and worker messages, leaving pairing fragments alone", () => {
  const open = vi.fn(), replaceState = vi.fn();
  vi.stubGlobal("history", { replaceState });
  location.hash = "#notify=ask&id=q%3A1&talk=t";
  const stop = onPushOpen(open);
  expect(open).toHaveBeenCalledWith({ kind: "ask", id: "q:1", talk: "t" });
  expect(replaceState).toHaveBeenCalledOnce();
  const data = { type: "shoal.notify", route: { kind: "battery", id: "b" } };
  worker.dispatchEvent(new MessageEvent("message", { data }));
  expect(open).toHaveBeenLastCalledWith(data.route);
  stop();
  worker.dispatchEvent(new MessageEvent("message", { data }));
  location.hash = "#pairing";
  onPushOpen(open)();
  expect(open).toHaveBeenCalledTimes(2);
  expect(replaceState).toHaveBeenCalledOnce();
});
