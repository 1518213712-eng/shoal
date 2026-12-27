import { expect, it, vi } from "vitest";
import { chatView, drawTalk, earlier } from "./parts/chat";

const page = vi.hoisted(() => {
  const list = Array.from({ length: 600 }, (_, i) => ({ id: "i" + i }));
  const events = new Map<string, () => void>();
  const listen = (key: string, fn: () => void) => events.set(key, fn);
  const chat = { scrollTop: 0, clientHeight: 240, scrollHeight: 0, addEventListener: listen, getBoundingClientRect: () => ({ top: 0 }) };
  type Row = { dataset: { k: string }; isConnected: boolean; getBoundingClientRect(): { top: number } };
  const box = { dataset: {}, children: [] as Row[], contains: (row: Row) => box.children.includes(row) };
  const state = { sub: true, range: null as { startContainer: Row; endContainer: Row } | null };
  const selection = () => state.range ? { rangeCount: 1, isCollapsed: false, getRangeAt: () => state.range } : null;
  vi.stubGlobal("document", { body: { dataset: {} }, addEventListener: listen, getSelection: selection });
  vi.stubGlobal("getSelection", selection);
  vi.stubGlobal("requestAnimationFrame", () => 0);
  const pieces = (_: unknown, limit: number, end: number) => list.slice(-limit, end).map(x => ({ k: x.id, h: "" }));
  function patch(_: unknown, next: { k: string }[]) {
    const old = new Map(box.children.map(x => [x.dataset.k, x]));
    box.children = next.map(({ k }) => old.get(k) ?? {
      dataset: { k }, parentElement: box, classList: { add() {} }, style: {},
      get isConnected() { return box.children.includes(this); },
      getBoundingClientRect() { return { top: box.children.indexOf(this) * 24 - chat.scrollTop }; },
    });
    chat.scrollHeight = box.children.length * 24;
  }
  return { box, chat, list, events, state, pieces, patch, noop: () => {}, row: (id: number) => box.children.find(x => x.dataset.k === "i" + id)! };
});
vi.mock("./bits", () => ({ patch: page.patch, ic: page.noop, $: (q: string) => q === "#talk" ? page.box : q === "#chat" ? page.chat : { setAttribute: page.noop } }));
vi.mock("./state", () => ({ S: { talk: "t" }, talk: () => ({ id: "t" }), sub: () => page.state.sub ? { sid: "s" } : undefined, liveHere: page.noop, project: page.noop }));
vi.mock("./thread", () => ({ talkPieces: page.pieces, subPieces: (t: unknown, _: unknown, limit: number, end: number) => [{ k: "ext-note", h: "" }, ...page.pieces(t, limit, end)] }));
vi.mock("./live", () => ({ threads: new Map([["s", page.list], ["t", page.list]]), releaseThreads: page.noop, partial: page.noop }));
vi.mock("./water-scroll", () => ({ visibleRows: () => page.box.children.slice(0, 10) }));
vi.mock("./outline", () => ({ wireOutline: page.noop, placeOutline: page.noop, drawOutline: page.noop }));
vi.mock("./water", () => ({ geo: {}, zones: [] }));
vi.mock("./tracks", () => ({ seeTracks: page.noop }));
vi.mock("./home", () => ({ leaveHome: page.noop }));
vi.mock("./files", () => ({ releaseFiles: page.noop, watchPlayers: page.noop }));
vi.mock("./parts/workers", () => ({ decorateWorkerRoom: page.noop }));
vi.mock("./parts/composer", () => ({ editor: {} }));
vi.mock("./parts/draft", () => ({ draftFiles: page.noop }));
vi.mock("./parts/chrome", () => ({ put: page.noop }));
vi.mock("./rank", () => ({ clearLight: page.noop }));
vi.mock("./act", () => ({ asking: page.noop }));
vi.mock("./data", () => ({}));

it("外部子对话接页时只锚定正文", () => {
  page.state.sub = true;
  chatView.stick = true;
  drawTalk();
  page.chat.scrollTop = 0;
  const row = page.row(482), y = row.getBoundingClientRect().top;
  earlier();
  expect(Math.abs(row.getBoundingClientRect().top - y)).toBeLessThanOrEqual(1);
});

it("向上接页保留跨页选区，取消选择后释放屏外节点", () => {
  page.state.sub = false;
  chatView.stick = true;
  drawTalk();
  earlier();
  page.state.range = { startContainer: page.row(365), endContainer: page.row(596) };
  earlier();
  expect(page.row(596)).toBe(page.state.range.endContainer);
  expect(page.row(485)).toBeDefined();
  const endpoint = page.row(596);
  for (const i of [242, 122]) {
    page.state.range.startContainer = page.row(i);
    earlier();
    expect(page.row(596)).toBe(endpoint);
    expect(page.box.children.length).toBeLessThanOrEqual(480);
  }
  page.state.range = null;
  page.events.get("selectionchange")?.();
  expect(page.row(596)).toBeUndefined();
});
