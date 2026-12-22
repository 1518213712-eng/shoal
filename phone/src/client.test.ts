import { afterEach, expect, it, vi } from "vitest";
import { b64 } from "../../shared/secure";
import { decodeScanHash, RemoteClient } from "./client";

function storage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  };
}

afterEach(() => vi.unstubAllGlobals());

it("非空二维码口令解不出 16 字节时标记为无效，不应回退记住的设备", () => {
  expect(decodeScanHash("not-a-pairing-code")).toEqual({ present: true, secret: null });
});

it("空地址没有扫码口令，仍允许随后读取记住的设备", () => {
  expect(decodeScanHash("   ")).toEqual({ present: false, secret: null });
});

it("坏二维码存在时不连接 localStorage 里的旧设备", () => {
  const local = storage();
  local.setItem("sp_remote_device", JSON.stringify({ id: "remembered", key: b64(new Uint8Array(32)) }));
  const session = storage();
  const state: string[] = [];
  vi.stubGlobal("localStorage", local);
  vi.stubGlobal("sessionStorage", session);
  vi.stubGlobal("location", { hash: "#bad", pathname: "/", search: "" });
  vi.stubGlobal("history", { replaceState: vi.fn() });
  vi.stubGlobal("document", { addEventListener: vi.fn() });
  vi.stubGlobal("window", { addEventListener: vi.fn() });
  const webSocket = vi.fn(() => { throw new Error("二维码无效时不应建连接"); });
  vi.stubGlobal("WebSocket", webSocket);

  const client = new RemoteClient({
    onState: (snap) => state.push(snap.phase),
    onStream: () => {},
    onJpeg: () => {},
  });
  client.start();

  expect(state.at(-1)).toBe("invalid-qr");
  expect(client.snapshot().usingDevice).toBe(true);
  expect(webSocket).not.toHaveBeenCalled();
  expect(local.getItem("sp_remote_device")).not.toBeNull();
});

it("没有二维码口令时仍按记住的设备发起连接", () => {
  const local = storage();
  local.setItem("sp_remote_device", JSON.stringify({ id: "remembered", key: b64(new Uint8Array(32)) }));
  const session = storage();
  const webSocket = vi.fn(() => ({ readyState: 1, close: vi.fn() }));
  vi.stubGlobal("localStorage", local);
  vi.stubGlobal("sessionStorage", session);
  vi.stubGlobal("location", { hash: "", pathname: "/", search: "" });
  vi.stubGlobal("history", { replaceState: vi.fn() });
  vi.stubGlobal("document", { addEventListener: vi.fn() });
  vi.stubGlobal("window", {
    addEventListener: vi.fn(),
    setTimeout,
    clearTimeout,
  });
  vi.stubGlobal("WebSocket", webSocket);

  const client = new RemoteClient({
    onState: () => {},
    onStream: () => {},
    onJpeg: () => {},
  });
  expect(client.snapshot().usingDevice).toBe(true);
  client.start();
  expect(webSocket).toHaveBeenCalledTimes(1);
  client.disconnect();
});
