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

it("选择题带着选项发出去；没选、或者题目不给选项的不发", () => {
  vi.stubGlobal("localStorage", storage()); vi.stubGlobal("sessionStorage", storage());
  vi.stubGlobal("location", { hash: "", pathname: "/", search: "" });
  vi.stubGlobal("document", { addEventListener: vi.fn() }); vi.stubGlobal("window", { addEventListener: vi.fn() });
  const client = new RemoteClient({ onState: () => {}, onStream: () => {}, onJpeg: () => {} }), sent: unknown[] = [];
  const asks = [
    { id: "q", who: "claude", title: "放哪儿", question: true, desktopOnly: true, options: [{ title: "上面" }, { title: "下面" }] },
    { id: "own", who: "claude", title: "要自己写", question: true, desktopOnly: true }, { id: "long", who: "codex", title: "太长", desktopOnly: true }, { id: "run", who: "codex", title: "npm test" },
  ];
  Object.assign(client, { snap: { ...client.snapshot(), phase: "live", asks }, connected: () => true, sendJson: (m: unknown) => sent.push(m) });
  client.answerAsk("q", true); client.answerAsk("q", true, []); client.answerAsk("own", true, ["上面"]); client.answerAsk("long", true);
  expect(sent).toEqual([]);
  client.answerAsk("q", true, ["下面"]);
  (client as unknown as { handleMacMsg(m: unknown): void }).handleMacMsg({ t: "asks", list: asks });
  client.answerAsk("q", true, ["上面"]); client.answerAsk("run", true);
  expect(sent).toEqual([{ t: "answer", id: "q", ok: true, picks: ["下面"] }, { t: "answer", id: "run", ok: true }]);
});
