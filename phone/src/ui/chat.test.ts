import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import type { Item, Push } from "../../../product/contract";
import { PAGE, type DeskCalls, type DeskItem, type DeskPush } from "../../../product/desk";
import { DeskSession, type DeskOptions } from "../../../hub/src/remote/desk";
import { Store } from "../../../hub/src/pool/store";

let merge: typeof import("./chat").merge, patch: typeof import("./chat").patch, home: string;
beforeAll(async () => {
  vi.stubGlobal("document", { getElementById: () => null, addEventListener() {}, createElement: () => ({ style: {} }), documentElement: { style: { setProperty() {} } } });
  vi.stubGlobal("window", globalThis);
  vi.stubGlobal("location", { search: "" });
  vi.stubGlobal("addEventListener", () => {});
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {} }));
  ({ merge, patch } = await import("./chat"));
  home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "chat-")));
}, 60_000);
afterAll(() => { vi.unstubAllGlobals(); fs.rmSync(home, { recursive: true, force: true }); });

const say = (id: string, text = id) => ({ t: "say", id, at: 1, text }) as DeskItem;
it("合页按编号去重，位置照取来的那页", () => {
  const ids = (list: DeskItem[]) => list.map(i => i.id + ("text" in i && i.text !== i.id ? "*" : "")).join("");
  const have = [..."cdef"].map(x => say(x));
  expect(ids(merge(have, [say("a"), say("b"), say("d", "新")], true))).toBe("abd*cef");
  expect(ids(merge(have, [say("e"), say("f"), say("c", "新"), say("g")]))).toBe("defc*g");
  expect(ids(merge(have, [say("x"), say("y")]))).toBe("xy");
  patch(have, { t: "item", thread: "a", item: say("z"), old: true });
  expect(ids(have)).toBe("cdef");
});

/** 0.3.1 的 App：认识的编号原地换，不认识的接到末尾，翻页时只补手里没有的。翻页的起点是上一页的头一条，那条删了也不换。 */
const old = {
  sticky: true,
  merge: (items: DeskItem[], page: DeskItem[], before = false) => before ? [...page.filter(x => !items.some(i => i.id === x.id)), ...items] : page,
  patch(items: DeskItem[], p: DeskPush) {
    if (p.t === "item") {
      const i = items.findIndex(x => x.id === p.item.id);
      if (i < 0) items.push(p.item); else items[i] = p.item;
      return true;
    }
    if (p.t !== "item-gone" && p.t !== "add" && p.t !== "step") return true;
    const i = items.findIndex(x => x.id === p.id), row = items[i];
    if (!row) return true;
    if (p.t === "item-gone") items.splice(i, 1);
    else if (p.t === "add") { if (row.t === "say" && row.text.length === p.from) row.text += p.text; }
    else if (row.t === "steps") { const j = row.list.findIndex(x => x.id === p.step.id); if (j < 0) row.list.push(p.step); else row.list[j] = p.step; }
    return true;
  },
};
/** 可重来的随机数，失败时照种子复现。 */
function dice(seed: number) {
  return (n: number) => {
    seed = (seed + 0x6d2b79f5) | 0;
    let x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) % n;
  };
}

/** 一台电脑、一部手机，中间的消息按发出的顺序晚到。插入、改、挪、删和翻页交错，最后翻到头，和电脑上的比。 */
async function round(seed: number, client: { merge: typeof merge; patch: typeof patch; sticky?: boolean }, slow: boolean) {
  const pick = dice(seed), listeners = new Set<(p: Push) => void>(), dir = fs.mkdtempSync(path.join(home, "r-")), store = new Store(dir, p => { for (const fn of listeners) fn(p); });
  const key = "t" + seed + (slow ? "s" : "m");
  let serial = 0;
  const fresh = (): Item => {
    const id = "n" + serial++, at = serial;
    return pick(3) ? { t: "say", id, at, text: "x".repeat(pick(4)), live: true } : { t: "steps", id, at, list: [{ id: "s", at, verb: "run", what: "a" }] };
  };
  const first = Array.from({ length: pick(6 * PAGE) }, fresh);
  store.replace(key, first);
  const change = () => {
    const list = store.thread(key), row = list[Math.max(0, list.length - 1 - pick(pick(4) ? 12 : list.length + 1))], kind = pick(10);
    if (!row || kind < 4) store.item(key, fresh());
    else if (kind === 4) store.item(key, { ...structuredClone(row), at: ++serial });
    else if (kind === 5) store.item(key, row.t === "say" ? { ...row, text: row.text + "改" } : { ...structuredClone(row) });
    else if (kind === 6) store.unitem(key, row.id);
    else if (row.t === "say") store.add(key, row.id, "字" + pick(9));
    else store.step(key, row.id, { id: "s" + pick(3), at: 1, verb: "run", what: String(pick(99)) });
  };
  const talk = { id: key, project: "p", title: "", boss: "c", state: "work", jobs: [], ses: [], rounds: [], touched: 1 };
  const state = { members: [], asks: [], settings: { lang: "zh" }, projects: [{ id: "p", memo: [] }], talks: [talk] } as unknown as ReturnType<DeskOptions["state"]>;
  const wire: (() => void)[] = [], tick = () => new Promise(resolve => setImmediate(resolve));
  const session = new DeskSession({
    state: () => state, calls: {} as DeskOptions["calls"], thread: id => store.thread(id), root: () => undefined, home, now: (n => () => (n += 100))(0), log() {},
    mac: { name: "", os: "", app: "" }, subscribe: fn => { listeners.add(fn); return () => listeners.delete(fn); },
    // 读到的可能是读盘途中任何一刻的样子
    tail: async (id, o) => {
      for (let i = slow ? pick(4) : 0; i; i--) await tick();
      const page = structuredClone(await store.tail(id, o));
      for (let i = slow ? pick(4) : 0; i; i--) await tick();
      return page;
    },
    push: m => { const p = structuredClone(m.p); wire.push(() => receive(p)); },
  });
  let items: DeskItem[] = [], edge: string | undefined, more = false, asked = 0, busy = false, calls = 0;
  const load = (before = false) => {
    const mine = ++asked, arg = { id: key, ...(before ? { before: client.sticky && edge || items[0]!.id } : {}) };
    busy = true;
    void session.call({ t: "call", n: ++calls, do: "desk.thread", arg }).then(back => {
      const reply = structuredClone(back);
      wire.push(() => {
        if (mine !== asked) return;
        busy = false;
        if (!reply.ok) throw Error(reply.error);
        const page = reply.data as DeskCalls["desk.thread"][1];
        items = client.merge(items, page.items, before);
        const top = page.items[0]?.id;
        more = page.more && (!client.sticky || !!top && top !== edge);
        edge = top;
      });
    });
  };
  const receive = (p: DeskPush) => {
    if (p.t === "thread-reset") { items = []; edge = undefined; more = false; load(); }
    else if (!client.patch(items, p)) load();
    expect(new Set(items.map(i => i.id)).size, "种子 " + seed).toBe(items.length);
  };
  const deliver = (n = wire.length) => { for (const go of wire.splice(0, n)) go(); };
  load();
  for (let i = 0; i < 40; i++) {
    for (let n = pick(slow && !pick(8) ? 60 : 4); n; n--) change();
    if (pick(2)) await tick();
    if (pick(2)) deliver(pick(wire.length + 1));
    if (!busy && more && items.length && !pick(3)) load(true);
  }
  for (let i = 0; i < 400; i++) {
    await new Promise(resolve => setTimeout(resolve, 0));
    deliver();
    if (busy) continue;
    if (!more || !items.length) { if (wire.length) continue; break; }
    load(true);
  }
  await new Promise(resolve => setTimeout(resolve, 2));
  deliver();
  session.close();
  const plain = (list: Item[]) => JSON.parse(JSON.stringify(list)) as Item[];
  expect(items.map(i => i.id), "种子 " + seed).toEqual(store.thread(key).map(i => i.id));
  expect(plain(items), "种子 " + seed).toEqual(plain(store.thread(key)));
}
it.each([["网页", false], ["0.3.1 的 App", true]] as const)("插入、改、挪、删和翻页交错 500 组，%s合出来的和电脑上一致", async (_, app) => {
  // 各组大多在等定时器，一批一起跑
  for (let seed = 0; seed < 500; seed += 25)
    await Promise.all(Array.from({ length: 25 }, (_, i) => round(seed + i + (app ? 1e4 : 0), app ? old : { merge, patch }, i % 5 > 0)));
}, 120_000);

type Page = DeskCalls["desk.thread"][1];
const view = vi.hoisted(() => ({
  anchor: { id: "0", offset: -17 }, restore: vi.fn(), older: () => {},
}));
vi.mock("./history", () => ({
  historyWindow(_parent: unknown, _rows: unknown, _render: unknown, older: () => void) {
    view.older = older;
    return { anchor: () => view.anchor, restore: view.restore, draw() {}, refresh() {}, node() {}, dispose() {} };
  },
}));
vi.mock("./composer", () => ({ composer: () => ({ box: {}, update() {}, restore() {} }) }));
vi.mock("./seek", () => ({ seeker: () => ({ stop() {} }) }));
vi.mock("../look/scene", () => ({ fadeFish() {} }));

async function reconnect(initial: DeskItem[], more = false) {
  const { chat } = await import("./chat"), api = await import("./api");
  const requests: { before?: string; reply: (page: Page) => void }[] = [];
  let live = false;
  api.bind({
    snapshot: () => ({ phase: live ? "live" : "offline" }),
    call: (method: string, arg: { before?: string }) => method === "desk.thread"
      ? new Promise<Page>(reply => requests.push({ before: arg.before, reply })) : Promise.resolve(),
  } as unknown as Parameters<typeof api.bind>[0]);
  api.replace({ mac: {}, members: [{ ready: true }], projects: [], talks: [] } as unknown as Parameters<typeof api.replace>[0]);
  const node = () => ({
    append() {}, replaceChildren() {}, setAttribute() {}, addEventListener() {}, querySelectorAll: () => [],
    classList: { add() {} }, dataset: {}, style: {}, scrollHeight: 900, clientHeight: 100, scrollTop: 50, onscroll() {},
  });
  const scroll = node();
  Object.assign(document, { getElementById: node, createElement: (tag: string) => tag === "section" ? scroll : node(),
    querySelector: () => null, removeEventListener() {} });
  vi.stubGlobal("removeEventListener", () => {});
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  const talk = { id: "a", title: "", state: "done", jobs: [] } as unknown as Parameters<typeof chat>[0];
  const c = { items: structuredClone(initial), more, expanded: new Set<string>(), draft: {} } as Parameters<typeof chat>[1];
  const noop = () => {};
  const active = chat({ ...talk }, c, { go: noop, select: noop, home: noop, actions: noop, deliver: noop, fresh: noop, move: noop, sentAt: () => 0 }, undefined);
  live = true;
  scroll.scrollTop = 50;
  scroll.onscroll();
  view.restore.mockClear();
  const restart = () => active.resync(talk);
  restart();
  async function answer(items: DeskItem[], more: boolean) {
    requests.shift()!.reply({ items: structuredClone(items), more });
    await Promise.resolve();
  }
  return { c, requests, answer, restart, ...active };
}

it("重连时后一页在路上，先到的内容改字、撤回，末尾又有新增", async () => {
  const ui = await reconnect([say("0"), say("1")]);
  try {
    await ui.answer([say("3"), say("4")], true);
    ui.push({ t: "add", thread: "a", id: "3", from: 1, text: "+" });
    ui.push({ t: "item-gone", thread: "a", id: "4" });
    ui.push({ t: "item", thread: "a", item: say("5") });
    await ui.answer([say("1"), say("2")], true);
    expect(ui.c.items.map(x => x.id)).toEqual(["0", "1", "2", "3", "5"]);
    expect(ui.c.items[3]).toMatchObject({ text: "3+" });
    expect(view.restore).toHaveBeenLastCalledWith(view.anchor);
  } finally { ui.dispose(); }
});

it("重连取多页时交错新增、改字、撤回和删除，500 组与电脑逐条一致", async () => {
  for (let seed = 0; seed < 500; seed++) {
    const pick = dice(seed), rows = Array.from({ length: 6 }, (_, i) => say(String(i)));
    const ui = await reconnect(rows);
    try {
      let serial = rows.length;
      const fresh = () => say(String(serial++));
      rows.push(...Array.from({ length: 12 + pick(18) }, fresh));
      for (let page = 0; ui.requests.length && page < 20; page++) {
        const before = ui.requests[0].before, end = before ? rows.findIndex(i => i.id === before) : rows.length;
        const start = Math.max(0, end - 4 - pick(4));
        await ui.answer(rows.slice(start, end), start > 0);
        if (!ui.requests.length) break;
        const queued: DeskItem = { t: "me", id: String(serial++), at: 1, text: "q", wait: true };
        rows.push(queued);
        ui.push({ t: "item", thread: "a", item: structuredClone(queued) });
        const ops = [0, 1, 2, 3, 4];
        while (ops.length) {
          const op = ops.splice(pick(ops.length), 1)[0];
          const editable = rows.slice(start + 1).filter(item => item !== queued);
          const row = op === 3 ? queued : editable[pick(editable.length)], i = rows.indexOf(row);
          if (op === 0) {
            const item = fresh();
            rows.push(item);
            ui.push({ t: "item", thread: "a", item: structuredClone(item) });
          } else if (op === 1) {
            rows[i] = say(row.id, String(pick(9999)));
            ui.push({ t: "item", thread: "a", old: true, item: structuredClone(rows[i]) });
          } else if (op === 2 && row.t === "say") {
            const from = row.text.length;
            row.text += "+";
            ui.push({ t: "add", thread: "a", id: row.id, from, text: "+" });
          } else {
            rows.splice(i, 1);
            ui.push({ t: "item-gone", thread: "a", id: row.id });
          }
        }
      }
      expect(ui.c.items, "种子 " + seed).toEqual(rows);
      expect(view.restore).toHaveBeenLastCalledWith(view.anchor);
    } finally { ui.dispose(); }
  }
}, 30_000);

it("补页途中再断线，旧回包不再追页，新一轮不会被上轮新增截断，仍能向上翻", async () => {
  const ui = await reconnect([say("1"), say("2")], true);
  try {
    await ui.answer([say("5"), say("6")], true);
    ui.push({ t: "item", thread: "a", item: say("7") });
    ui.restart();
    await ui.answer([say("3"), say("4")], true);
    expect(ui.requests).toHaveLength(1);
    await ui.answer([say("6"), say("7")], true);
    expect(ui.requests[0].before).toBe("6");
    await ui.answer([say("2"), say("3"), say("4"), say("5")], true);
    view.older();
    expect(ui.requests[0].before).toBe("1");
    ui.push({ t: "item-gone", thread: "a", id: "4" });
    await ui.answer([say("0")], false);
    expect(ui.c.items.map(x => x.id).join("")).toBe("0123567");
    expect(ui.c.more).toBe(false);
    expect(view.restore).toHaveBeenLastCalledWith(view.anchor);
  } finally { ui.dispose(); }
});

it("切走后迟到的补页不再发请求或改动原对话", async () => {
  const ui = await reconnect([say("0")]);
  await ui.answer([say("3")], true);
  ui.dispose();
  await ui.answer([say("2")], true);
  expect(ui.requests).toHaveLength(0);
  expect(ui.c.items).toEqual([say("0")]);
});
