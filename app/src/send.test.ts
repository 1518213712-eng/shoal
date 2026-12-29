import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { makeDraftStorage } from "./drafts";
import { openDraft, restoreDraft, saveDraft, syncDraft, forgetConversationDrafts } from "./parts/draft";
import { submit } from "./parts/send";

const ui = vi.hoisted(() => {
  const map = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => map.set(k, v),
    removeItem: (k: string) => map.delete(k),
    get length() { return map.size; }, key: (i: number) => [...map.keys()][i] ?? null,
  });
  const warning = { hidden: true, textContent: "", style: {}, setAttribute() {} };
  vi.stubGlobal("document", { addEventListener() {}, createElement: () => warning });
  const listeners = new Map<string, () => void>();
  vi.stubGlobal("addEventListener", (event: string, fn: () => void) => listeners.set(event, fn));
  vi.stubGlobal("window", globalThis);
  return {
    boss: "boss", destination: "a",
    S: { who:"split", files: [] as string[], talk: "a", draft: null }, send: vi.fn(),
    warning, listeners, field: { before() {}, value: "", focus() {}, setSelectionRange() {}, addEventListener() {}, getBoundingClientRect: () => ({}) },
  };
});
vi.mock("./state", () => ({ S: ui.S, project: () => ({ id: "p" }) }));
vi.mock("./live", () => ({ link: { on: true }, A: { asks: [], projects: [{ id: "p" }], talks: [{ id: "a" }, { id: "b" }] } }));
vi.mock("./act", () => ({ send: ui.send, target: () => ({ kind: "same", of: { id: ui.destination } }), asking: () => null }));
vi.mock("./bits", () => ({ $: () => ui.field }));
vi.mock("./parts/composer", () => ({ editor: {}, who: () => ui.boss, grow() {}, drawBox() {} }));
vi.mock("./parts/chrome", () => ({ calm: { matches: true } }));
vi.mock("./parts/chat", () => ({ chatView: {} }));
vi.mock("./parts/loop", () => ({ go: vi.fn() }));
vi.mock("./parts/notice", () => ({}));
vi.mock("./parts/questions", () => ({}));
vi.mock("./data", () => ({ member: () => ({}) }));
vi.mock("./files", () => ({ forgetLocalImage: vi.fn() }));
vi.mock("./water", () => ({ colorOf: String, splash() {} }));
vi.mock("./home", () => ({}));
vi.mock("./atoms", () => ({}));

function switchTo(talk: string) {
  ui.S.talk = talk;
  openDraft("p/" + talk);
}
function type(text: string, files: string[] = []) {
  ui.field.value = text;
  ui.S.files = files;
  saveDraft("p/a", text, files);
}
beforeEach(() => {
  ui.boss = "boss";
  ui.destination = "a";
  switchTo("a");
  type("first", ["one"]);
  ui.send.mockReset().mockResolvedValueOnce(true);
});
it.each(["next", "first"])("发送后切回保留新版 %s", async text => {
  submit();
  type(text, ["two"]);
  switchTo("b");
  await Promise.resolve();
  switchTo("a");
  expect(ui.field.value).toBe(text);
  expect(ui.S.files).toEqual(["two"]);
});
it("发送失败合并原文和附件", async () => {
  ui.send.mockReset().mockResolvedValueOnce(false);
  type("  first  ", ["one"]);
  submit();
  type("next", ["two"]);
  switchTo("b");
  await Promise.resolve();
  switchTo("a");
  expect(ui.field.value).toBe("  first  \nnext");
  expect(ui.S.files).toEqual(["one", "two"]);
});
it("确认删除后切换不写回", () => {
  forgetConversationDrafts("p", "a");
  switchTo("b");
  expect(makeDraftStorage().get("p/a")).toBeUndefined();
});
it("跨窗更新不换正在写的内容，切回才读新版", () => {
  const other = makeDraftStorage();
  other.set("p/a", { text: "remote", files: [] });
  syncDraft();
  expect(ui.field.value).toBe("first");
  switchTo("b");
  switchTo("a");
  expect(ui.field.value).toBe("remote");
});

it("回执保留同文同附件的新版", async () => {
  submit();
  type("first", ["one"]);
  switchTo("b");
  await Promise.resolve();
  switchTo("a");
  expect(ui.field.value).toBe("first");
  expect(ui.S.files).toEqual(["one"]);
});
it("回执只清本窗口发出的版本", async () => {
  submit();
  const other = makeDraftStorage();
  other.set("p/a", { text: "new", files: ["two"] });
  await Promise.resolve();
  switchTo("b");
  switchTo("a");
  expect(ui.field.value).toBe("new");
  expect(ui.S.files).toEqual(["two"]);
});
it("等待回执来回切换不重显旧稿", async () => {
  submit();
  switchTo("b");
  switchTo("a");
  expect(ui.field.value).toBe("");
  await Promise.resolve();
  expect(makeDraftStorage().get("p/a")).toBeUndefined();
});
it("发送失败不覆盖另一窗口在等待期间保存的下一句", async () => {
  ui.send.mockReset().mockResolvedValueOnce(false);
  submit();
  makeDraftStorage().set("p/a", { text: "new", files: ["two"] });
  await Promise.resolve();
  expect(ui.field.value).toBe("first\nnew");
  expect(ui.S.files).toEqual(["one", "two"]);
});
it("内存草稿的回执不会删掉空间恢复后另一窗口写的新稿", async () => {
  const other = makeDraftStorage();
  vi.spyOn(Date, "now").mockReturnValue(Date.now() + 1000);
  try {
    vi.spyOn(localStorage, "setItem").mockImplementationOnce(() => { throw Error("quota"); });
    type("local");
    submit();
    other.set("p/a", { text: "next", files: [] });
    await Promise.resolve();
    expect(makeDraftStorage().get("p/a")?.text).toBe("next");
    switchTo("b");
    switchTo("a");
    expect(ui.field.value).toBe("next");
  } finally {
    vi.restoreAllMocks();
  }
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});
function fillStorage() {
  vi.useFakeTimers();
  type("x");
  const write = vi.spyOn(localStorage, "setItem").mockImplementation(() => { throw Error("quota"); });
  type("x".repeat(250), ["two"]);
  return () => write.mockRestore();
}
function fire(name: string) {
  ui.listeners.get(name)!();
}

it.each(["focus", "blur", "pagehide", "beforeunload", "timer", "switch"])("空间恢复后不打字也重存草稿 %s", reason => {
  const free = fillStorage();
  vi.advanceTimersByTime(60_000);
  const warned = !ui.warning.hidden && !!ui.warning.textContent;
  free();
  if (reason === "timer") vi.advanceTimersByTime(60_000);
  else if (reason === "switch") switchTo("b");
  else fire(reason);
  expect(makeDraftStorage().get("p/a")?.text.length).toBe(250);
  expect(makeDraftStorage().get("p/a")?.files).toEqual(["two"]);
  expect(warned).toBe(true);
  expect(ui.warning.hidden).toBe(true);
  expect(vi.getTimerCount()).toBe(0);
});
it.each(["edit", "delete", "forget", "send", "receipt"])("重试不覆盖跨窗更新、不恢复已删除或发出的草稿 %s", async reason => {
  const free = fillStorage();
  if (reason === "forget") forgetConversationDrafts("p", "a");
  if (reason === "send" || reason === "receipt") submit();
  if (reason === "send") await Promise.resolve();
  free();
  const other = makeDraftStorage();
  if (reason === "edit") other.set("p/a", { text: "new", files: [] });
  if (reason === "delete") other.delete("p/a");
  fire("focus");
  await Promise.resolve();
  vi.advanceTimersByTime(60_000);
  if (reason === "edit" || reason === "delete") {
    expect(ui.warning.hidden).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  }
  switchTo("b");
  expect(makeDraftStorage().get("p/a")?.text).toBe(reason === "edit" ? "new" : undefined);
  expect(ui.warning.hidden).toBe(true);
});

it("等待回执前已存编号，失败重开沿用，收到回执后同文重发换号", async () => {
  ui.send.mockReset().mockResolvedValueOnce(false).mockResolvedValue(true);
  submit();
  const sid = ui.send.mock.calls[0][3];
  expect(sid).toMatch(/^[A-Za-z0-9_-]{16,64}$/);
  expect(makeDraftStorage().get("p/a")?.retry?.sid).toBe(sid);
  await Promise.resolve();
  switchTo("b");
  switchTo("a");
  expect(makeDraftStorage().get("p/a")?.retry?.sid).toBe(sid);
  submit();
  expect(ui.send.mock.calls[1][3]).toBe(sid);
  await Promise.resolve();
  expect(makeDraftStorage().get("p/a")?.retry).toBeUndefined();
  type("first", ["one"]);
  submit();
  expect(ui.send.mock.calls[2][3]).not.toBe(sid);
  await Promise.resolve();
});

it("发布回归 旧草稿中带模式的重试编号也可跨模式复用", async () => {
  const sid = "old_client_123456";
  saveDraft("p/a", ui.field.value, ui.S.files, undefined, { sid, recipient: JSON.stringify(["p", "a", "split", ui.boss]) });
  ui.S.who = "solo";
  submit(); await Promise.resolve();
  expect(ui.send.mock.calls[0][3]).toBe(sid);
});

it("发布回归 已有对话切换模式重发同一条沿用编号", async () => {
  ui.send.mockReset().mockResolvedValueOnce(false).mockResolvedValue(true);
  ui.S.who = "split";
  submit(); await Promise.resolve();
  ui.S.who = "solo";
  submit(); await Promise.resolve();
  expect(ui.send.mock.calls[1][3]).toBe(ui.send.mock.calls[0][3]);
});

it.each(["text", "files", "boss", "talk"])("改动 %s 后发送换号", async change => {
  ui.send.mockReset().mockResolvedValueOnce(false).mockResolvedValue(true);
  submit();
  await Promise.resolve();
  if (change === "text") type("edited", ["one"]);
  if (change === "files") type("first", ["two"]);
  if (change === "boss") ui.boss = "other";
  if (change === "talk") ui.destination = "b";
  submit();
  expect(ui.send.mock.calls[1][3]).not.toBe(ui.send.mock.calls[0][3]);
  await Promise.resolve();
});

it("撤回到同附件的草稿也要换号", async () => {
  type("", ["one"]);
  ui.send.mockReset().mockResolvedValueOnce(false).mockResolvedValue(true);
  submit();
  await Promise.resolve();
  restoreDraft("p/a", "", ["one"]);
  submit();
  expect(ui.send.mock.calls[1][3]).not.toBe(ui.send.mock.calls[0][3]);
  await Promise.resolve();
});

it("恢复新对话草稿只接受当前项目和当前入口的分工", async () => {
  const { draftTarget } = await import("./parts/draft");
  const route = draftTarget();
  for (const key of ["q/b", "p/a", "new", "p/b"]) {
    saveDraft("p/b", "", [], { ...route, to: "new", draft: { key, boss: "codex" } });
    switchTo("b");
    expect(ui.S.draft).toEqual(key === "p/b" ? { key, boss: "codex" } : null);
    switchTo("a");
    expect(ui.S.draft).toBeNull();
  }
});
