// 复查时修过的几处，免得以后改回去。真点一遍的部分在浏览器里做，这里只钉住规则。
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => {
  const nothing = () => undefined;
  const element = (): Record<string, unknown> => {
    const e = new EventTarget() as EventTarget & Record<string, unknown>;
    const held = new Set<string>();
    return Object.assign(e, {
      dataset: {},
      style: { setProperty: nothing },
      hidden: true,
      innerHTML: "",
      scrollTop: 0,
      clientHeight: 500,
      append: nothing,
      focus: nothing,
      remove: nothing,
      querySelector: () => null,
      querySelectorAll: () => [],
      classList: {
        add: (k: string) => void held.add(k),
        remove: (k: string) => void held.delete(k),
        contains: (k: string) => held.has(k),
        toggle: (k: string, on?: boolean) => void ((on ?? !held.has(k)) ? held.add(k) : held.delete(k)),
      },
    });
  };
  const nodes = new Map<string, Record<string, unknown>>();
  const find = (q: string) => nodes.get(q) ?? nodes.set(q, element()).get(q)!;
  vi.stubGlobal("window", globalThis);
  vi.stubGlobal("document", { querySelector: find, querySelectorAll: () => [], createElement: element, body: element(), addEventListener: nothing });
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  // 目录监听的是窗口本身，Node 里没有，用一个替身接着。
  const win = new EventTarget();
  for (const k of ["addEventListener", "removeEventListener", "dispatchEvent"] as const) vi.stubGlobal(k, win[k].bind(win));
  return {
    element,
    find,
    win,
    log: [] as string[],
    S: {} as Record<string, unknown>,
    moved: vi.fn(),
    talks: [{ id: "a1", project: "a", mode: "solo", boss: "codex" }],
  };
});
vi.mock("./bits", () => ({ $: h.find, esc: String, ic: () => "", logo: () => "", toggle: () => "" }));
vi.mock("./live", () => ({ A: { lanes: [], settings: {}, members: [], talks: h.talks }, call: vi.fn(), rev: {}, shell: undefined }));
vi.mock("./state", () => ({
  S: h.S,
  keep() {},
  project: () => ({ id: h.S.project }),
  talk: () => h.talks.find((t) => t.id === h.S.talk),
  chief: () => "claude",
  EFFORT: String,
}));
vi.mock("./water", () => ({
  add() {},
  grid: {},
  geo: { W: 1000 },
  layout() {},
  listenTable() {},
  move: h.moved,
  pool: { bait: [] },
  resize() {},
  slots: [],
}));
vi.mock("./quota", () => ({ closeQuota() {}, openQuota() {} }));
vi.mock("./pair", () => ({ closePair() {}, openPair() {} }));
vi.mock("./tray", () => ({ closeTray() {}, openTray() {}, trayEntry: () => "" }));
vi.mock("./memo", () => ({ closeMemo() {}, openMemo() {} }));
vi.mock("./skills", () => ({ closeSkills() {}, openSkills() {} }));
vi.mock("./settings", () => ({
  closeSettings: () => h.log.push("收掉"),
  openSettings() {},
  restoreRoute: () => h.log.push(`还原，正看着 ${String(h.S.talk)}`),
}));
vi.mock("./pop", () => ({ closePop() {} }));
vi.mock("./gallery", () => ({ gallery() {} }));
vi.mock("./reader", () => ({ bindReader() {}, reader() {} }));
vi.mock("./parts/draft", () => ({ startingMode: () => "ask" }));
vi.mock("./parts/loop", () => ({ go() {} }));
vi.mock("./parts/welcome", () => ({ welcomeRoute: { settingsOpenAt: "", welcomeSettingsReturn: false }, showWelcome() {} }));
vi.mock("./parts/notice", () => ({ toast() {} }));
vi.mock("./parts/chat", () => ({ chatView: { stick: false, flash: "", visibleItems: 120 } }));

beforeEach(() => {
  h.log.length = 0;
  h.moved.mockClear();
  Object.assign(h.S, { page: "", project: "a", talk: null, sub: null, who: "split", to: "same", draft: null });
});
afterEach(() => vi.useRealTimers());

it("在对话里点自己的项目名回到总览；已经在总览时不动收件人", async () => {
  const { selectProject } = await import("./parts/pages");
  Object.assign(h.S, { talk: "a1", who: "solo", to: "new" });
  selectProject("a");
  expect(h.S).toMatchObject({ project: "a", talk: null, who: "split", to: "same" });
  Object.assign(h.S, { who: "solo", to: "new", draft: { boss: "codex" } });
  selectProject("a");
  expect(h.S).toMatchObject({ who: "solo", to: "new", draft: { boss: "codex" } });
  selectProject("b");
  expect(h.S).toMatchObject({ project: "b", who: "split", to: "same", draft: null });
});

it("从设置页直接点进一段对话：收件人先还原，再跟着那段走", async () => {
  vi.useFakeTimers();
  const { see, setPage } = await import("./parts/pages");
  setPage("settings");
  h.log.length = 0;
  see("a1");
  expect(h.log).toEqual(["还原，正看着 null"]);
  expect(h.S).toMatchObject({ talk: "a1", who: "solo", solo: "codex" });
  vi.advanceTimersByTime(1000);
  // 淡出完才收页面，这时不能再碰收件人
  expect(h.log).toEqual(["还原，正看着 null", "收掉"]);
  expect(h.S).toMatchObject({ who: "solo", solo: "codex" });
});

it("窄窗里拖成员：放手才算数，被系统打断时原样留着", async () => {
  const { initTable } = await import("./table");
  const tags = h.find("#tags") as unknown as EventTarget & { classList: DOMTokenList };
  tags.classList.add("stack");
  vi.stubGlobal("requestAnimationFrame", () => 0);
  vi.stubGlobal("cancelAnimationFrame", () => {});
  (document as unknown as { elementFromPoint: () => null }).elementFromPoint = () => null;
  initTable(
    () => {},
    () => {},
  );
  const slot = h.element();
  (slot.classList as DOMTokenList).add("slot");
  Object.assign(slot, {
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 80, height: 20 }),
    querySelector: () => ({ dataset: { lane: "review", zone: "team", who: "codex", m: "gpt" } }),
    closest: (q: string) => (q.includes(".slot") ? slot : null),
    cloneNode: h.element,
  });
  const at = (type: string, y: number) => Object.assign(new Event(type), { button: 0, clientX: 10, clientY: y });
  const drag = (end: string) => {
    const down = at("pointerdown", 10);
    Object.defineProperty(down, "target", { value: slot });
    tags.dispatchEvent(down);
    h.win.dispatchEvent(at("pointermove", 60));
    h.win.dispatchEvent(at(end, 60));
  };
  drag("pointercancel");
  expect(h.moved).not.toHaveBeenCalled();
  drag("pointerup");
  expect(h.moved).toHaveBeenCalledOnce();
});

it("目录和搜索跳转：屏外消息长成真高后接着对准，用户一动手就停", async () => {
  const frames: (() => void)[] = [];
  vi.stubGlobal("requestAnimationFrame", (f: () => void) => frames.push(f));
  const { landOn } = await import("./outline");
  const chat = h.find("#chat") as { scrollTop: number; getBoundingClientRect?: unknown };
  chat.scrollTop = 0;
  chat.getBoundingClientRect = () => ({ top: 0 });
  let place = 2000;
  const message = { isConnected: true, getBoundingClientRect: () => ({ top: place - chat.scrollTop }) } as unknown as HTMLElement;
  landOn(message, 0.3);
  expect(place - chat.scrollTop).toBe(150);
  place = 2600; // 上面的消息排过版，比估的高
  frames.shift()!();
  expect(place - chat.scrollTop).toBe(150);
  h.win.dispatchEvent(new Event("wheel"));
  place = 3000;
  const before = chat.scrollTop;
  while (frames.length) frames.shift()!();
  expect(chat.scrollTop).toBe(before);
});

it("切换对话只释放没人要的图：还在草稿里的附件留着缩略图", async () => {
  vi.stubGlobal("URL", { createObjectURL: (f: File) => `blob:${f.name}`, revokeObjectURL: (u: string) => h.log.push(u) });
  const { rememberLocalImage, releaseFiles } = await import("./files");
  for (const name of ["keep.png", "sent.png"]) rememberLocalImage(`/tmp/${name}`, { name, type: "image/png" } as File);
  releaseFiles(h.element() as unknown as HTMLElement, new Set(["/tmp/keep.png"]));
  expect(h.log).toEqual(["blob:sent.png"]);
});

it("界面上每句固定文案都能在它用的词典里找到英文", () => {
  const src = path.dirname(fileURLToPath(import.meta.url)),
    root = path.resolve(src, "../..");
  const keys = (file: string) =>
    new Set(
      [...readFileSync(path.join(root, file), "utf8").matchAll(/^\s*(?:"((?:[^"\\]|\\.)*)"|([一-鿿]+))\s*:/gm)].map(
        (m) => m[1] ?? m[2]!,
      ),
    );
  const shared = keys("shared/en.ts"),
    desktop = new Set(["en", "en-connect", "en-remote", "en-shell", "en-thread", "en-turn", "en-idle"].flatMap((name) => [...keys(`product/${name}.ts`)])),
    missing: string[] = [];
  for (const file of readdirSync(src, { recursive: true }) as string[]) {
    if (!file.endsWith(".ts") || file.endsWith(".test.ts")) continue;
    const code = readFileSync(path.join(src, file), "utf8");
    for (const [, names, from] of code.matchAll(/import \{([^}]*)\} from "([^"]*i18n)"/g)) {
      const name = names!.match(/(?:^|[\s,])t(?: as (\w+))?(?=\s*(?:,|$))/);
      if (!name) continue;
      const calls = new RegExp(`(?<![\\w.])${name[1] ?? "t"}\\(\\s*((?:[^()"]|"(?:[^"\\\\]|\\\\.)*")*)`, "g");
      for (const call of code.matchAll(calls))
        for (const [, zh] of call[1]!.matchAll(/"((?:[^"\\]|\\.)*[一-鿿](?:[^"\\]|\\.)*)"/g))
          if (!shared.has(zh!) && !(from!.includes("product/") && desktop.has(zh!))) missing.push(`${file}: ${zh}`);
    }
  }
  expect(missing).toEqual([]);
});
