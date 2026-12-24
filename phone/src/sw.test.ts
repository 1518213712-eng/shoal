import { afterEach, beforeEach, expect, it, vi } from "vitest";

const showNotification = vi.fn(), matchAll = vi.fn(), openWindow = vi.fn();
const handlers = new Map<string, (event: object) => void>();
const route = { kind: "ask", id: "q:1", talk: "t" };

beforeEach(async () => {
  vi.resetModules();
  vi.stubGlobal("registration", { showNotification });
  vi.stubGlobal("clients", { matchAll, openWindow });
  vi.stubGlobal("location", { origin: "https://example.org" });
  vi.stubGlobal("addEventListener", (type: string, fn: (event: object) => void) => handlers.set(type, fn));
  await import("./sw");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
  handlers.clear();
});

async function fire(type: string, event: object) {
  const waitUntil = vi.fn();
  handlers.get(type)!({ ...event, waitUntil });
  expect(waitUntil).toHaveBeenCalledTimes(1);
  await waitUntil.mock.calls[0][0];
}

it("always shows visible notifications, even for missing or malformed payloads; never handles fetch", async () => {
  expect([...handlers.keys()].sort()).toEqual(["notificationclick", "push"]);
  await fire("push", { data: { json: () => ({ title: "topic", body: "message", route }) } });
  expect(showNotification).toHaveBeenCalledWith("topic", { body: "message", data: route, tag: JSON.stringify(route) });
  await fire("push", {});
  await fire("push", { data: { json() { throw Error(); } } });
  expect(showNotification).toHaveBeenCalledTimes(3);
  expect(showNotification.mock.calls[2][0]).toBe("群游");
});

it("click focuses an existing page and tells it where to go", async () => {
  const focus = vi.fn(), postMessage = vi.fn(), close = vi.fn();
  matchAll.mockResolvedValue([{ url: "https://example.org/", focus, postMessage }]);
  await fire("notificationclick", { notification: { data: route, close } });
  expect(close).toHaveBeenCalledOnce();
  expect(focus).toHaveBeenCalledOnce();
  expect(postMessage).toHaveBeenCalledWith({ type: "shoal.notify", route });
  expect(openWindow).not.toHaveBeenCalled();
});

it("opens only local routes when there is no usable window", async () => {
  matchAll.mockResolvedValue([{ url: "https://example.org/", focus: () => Promise.reject() }]);
  await fire("notificationclick", { notification: { data: route, close: vi.fn() } });
  expect(openWindow).toHaveBeenCalledWith("/#notify=ask&id=q%3A1&talk=t");
  matchAll.mockResolvedValue([]);
  await fire("notificationclick", { notification: { data: { ...route, id: "https://other.example" }, close: vi.fn() } });
  expect(openWindow).toHaveBeenLastCalledWith("/");
});
