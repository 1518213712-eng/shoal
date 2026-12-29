import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { DeskJob, DeskTalk } from "../../../product/desk";
import type { Step } from "../../../product/contract";

// 只做这几页用得到的那几样
class Fake {
  childNodes: Fake[] = [];
  parent?: Fake;
  data = "";
  attrs: Record<string, string> = {};
  dataset: Record<string, string> = {};
  style: Record<string, unknown> = { setProperty() {} };
  className = "";
  hidden = false;
  disabled = false;
  innerHTML = "";
  scrollHeight = 0;
  clientHeight = 0;
  onclick?: () => void;
  constructor(public tag: string) {}
  classList = {
    add: (x: string) => { if (!this.has(x)) this.className = (this.className + " " + x).trim(); },
    toggle: (x: string, on: boolean) => { this.className = [...this.className.split(" ").filter(y => y && y !== x), ...(on ? [x] : [])].join(" "); },
    remove: (x: string) => this.classList.toggle(x, false), contains: (x: string) => this.has(x),
  };
  has(x: string) { return this.className.split(" ").includes(x); }
  append(...l: (Fake | string)[]) { for (const x of l) this.insertBefore(typeof x === "string" ? text(x) : x, null); }
  prepend(x: Fake) { this.insertBefore(x, this.childNodes[0] ?? null); }
  insertBefore(n: Fake, at: Fake | null) { n.remove(); n.parent = this; this.childNodes.splice(at ? this.childNodes.indexOf(at) : this.childNodes.length, 0, n); }
  replaceChildren(...l: (Fake | string)[]) { for (const n of this.childNodes) n.parent = undefined; this.childNodes = []; this.append(...l); }
  remove() { if (this.parent) this.parent.childNodes = this.parent.childNodes.filter(x => x !== this); this.parent = undefined; }
  replaceWith(n: Fake) { this.parent!.insertBefore(n, this); this.remove(); }
  get textContent(): string { return this.data + this.childNodes.map(n => n.hidden ? "" : n.textContent).join(""); }
  set textContent(s: string) { this.replaceChildren(s); }
  get previousElementSibling() { const l = this.parent?.childNodes ?? []; return l[l.indexOf(this) - 1] ?? null; }
  get isConnected(): boolean { return true; }
  setAttribute(k: string, v: string) { this.attrs[k] = v; }
  getAttribute(k: string) { return this.attrs[k] ?? null; }
  addEventListener() {}
  focus() {}
  animate() {}
  getBoundingClientRect() { return { top: 0, height: 0, bottom: 0 }; }
  get all(): Fake[] { return this.childNodes.flatMap(n => [n, ...n.all]); }
  find(cls: string) { return this.all.filter(n => n.has(cls)); }
  tags(tag: string) { return this.all.filter(n => n.tag === tag); }
}
const text = (s: string) => Object.assign(new Fake("#text"), { data: s });
let M: typeof import("./steps"), base: typeof import("./base"), api: typeof import("./api"), J: typeof import("./job"), F: typeof import("./file"), byId: Map<string, Fake>, sized: (() => void)[];
beforeEach(async () => {
  byId = new Map();
  sized = [];
  const get = (id: string) => byId.get(id) ?? byId.set(id, new Fake("div")).get(id)!;
  get("pocket-layer").hidden = true;
  vi.stubGlobal("document", { createElement: (t: string) => new Fake(t), createTextNode: text, documentElement: new Fake("html"), body: new Fake("body"), addEventListener() {}, dispatchEvent() {}, getElementById: get });
  vi.stubGlobal("window", globalThis);
  vi.stubGlobal("location", { search: "" });
  vi.stubGlobal("addEventListener", () => {});
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {} }));
  vi.stubGlobal("requestAnimationFrame", () => 0);
  vi.stubGlobal("history", { pushState() {} });
  vi.stubGlobal("ResizeObserver", class { constructor(fn: () => void) { sized.push(fn); } observe() {} });
  M = await import("./steps"); base = await import("./base"); api = await import("./api"); J = await import("./job"); F = await import("./file");
  base.language("zh");
});
afterEach(() => vi.unstubAllGlobals());
let n = 0;
const step = (verb: Step["verb"], more: Partial<Step> = {}): Step => ({ id: "s" + n++, at: 0, verb, what: "src/a.ts", ok: true, ...more });
const show = (list: Step[], live = false, open = new Set<string>()) => {
  const s = M.steps("g", list, live, open, () => {}), node = s.node as unknown as Fake, fold = node.childNodes[0]!, ol = node.childNodes[1]!;
  return { s, node, fold, ol, open, rows: () => ol.childNodes };
};
const press = (b: Fake) => b.onclick!();

it("概括按固定的顺序，图标是最多的那种，失败另数", () => {
  const list = [step("tool"), step("web"), step("run"), step("run", { ok: false }), step("search"), step("edit"), step("edit"), step("read"), step("think", { ok: false })];
  expect(M.summarize(list)).toEqual({ text: "思考 · 读 1 个文件 · 改 2 个文件 · 运行 2 条命令 · 搜索 1 次 · 查网页 1 次 · 调用 1 个工具", icon: "edit", bad: 2 });
  expect(M.summarize([step("think"), step("think"), step("search")]).icon).toBe("more");
  expect(M.summarize([step("think"), step("search")]).icon).toBe("search");
  base.language("en");
  expect(M.summarize([step("read"), step("run")]).text).toBe("Read 1 file · Ran 1 command");
});
it("收着的一行：概括、几步失败、箭头，念得全", () => {
  const { fold, rows } = show([step("read"), step("run", { ok: false, out: "ERR" })]);
  expect(fold.childNodes.map(x => x.className)).toEqual(["glyph", "what", "bad", "glyph turn"]);
  expect(fold.attrs).toMatchObject({ "aria-label": "读 1 个文件 · 运行 1 条命令, 1 步失败", "aria-expanded": "false" });
  expect(rows()).toHaveLength(0);
});
it("点开以后失败的开着，其余收着；没有输出的不能点；输出点开才放进页面", () => {
  const long = "x".repeat(50000), v = show([step("read", { out: long }), step("run", { ok: false, out: "\u001b[31mERR\u001b[0m" }), step("edit"), step("run", { ok: false })]);
  press(v.fold);
  expect(v.fold.attrs["aria-expanded"]).toBe("true");
  expect(v.node.find("output").map(x => x.textContent)).toEqual(["ERR"]);
  const heads = v.rows().map(li => li.childNodes[0]!);
  expect(heads.map(x => x.tag)).toEqual(["button", "button", "p", "p"]);
  expect(heads[1]!.textContent).toBe("运行 src/a.ts此步骤失败");
  expect(heads.slice(0, 2).map(x => x.attrs["aria-label"])).toEqual(["读取 src/a.ts, 已完成", "运行 src/a.ts, 此步骤失败"]);
  press(heads[0]!);
  expect(heads[0]!.attrs["aria-expanded"]).toBe("true");
  expect(v.node.find("output")[0]!.textContent).toHaveLength(50000);
  press(heads[0]!); press(heads[1]!);
  expect(v.node.find("output")).toHaveLength(0);
  // 滚出去再回来、收起再点开，人收起过的还是收着
  press(v.fold); press(v.fold);
  expect(v.node.find("output")).toHaveLength(0);
});
it("思考：有话是引文，超过六行先收着；没有话只写思考", () => {
  const v = show([step("think", { out: Array(9).fill("line").join("\n") }), step("think", { what: "x" }), step("think", { out: "短" }), step("think", { out: "字".repeat(9000) })], false, new Set(["g"]));
  const [a, b, c, d] = v.rows(), quote = a!.tags("blockquote")[0]!, more = a!.find("more")[0]!;
  expect([quote.className, more.hidden, more.textContent, more.attrs["aria-expanded"]]).toEqual(["clamp", false, "展开全文", "false"]);
  press(more);
  expect([quote.className, more.textContent, more.attrs["aria-expanded"]]).toEqual(["", "收起", "true"]);
  expect(b!.textContent).toBe("思考");
  expect(c!.find("more")[0]!.hidden).toBe(true);
  expect(d!.tags("blockquote")[0]!.textContent.length).toBeLessThan(3000);
  press(d!.find("more")[0]!);
  expect(d!.tags("blockquote")[0]!.textContent).toHaveLength(9000);
  // 没几个换行、排出来却超过六行的，量过再给按钮
  const q = c!.tags("blockquote")[0]!;
  q.clientHeight = 100; q.scrollHeight = 200;
  sized.forEach(fn => fn());
  expect(c!.find("more")[0]!.hidden).toBe(false);
});
it("正在做的只露最后四步，来一步只动那一行，做完收成一行", () => {
  const list = Array.from({ length: 8 }, (_, i) => step("read", { what: "f" + i })), v = show(list, true);
  expect(v.rows().map(x => x.textContent)).toEqual(["读取 f4", "读取 f5", "读取 f6", "读取 f7"]);
  expect(v.fold.textContent).toBe("前面还有 4 步");
  const kept = v.rows()[1]!, state = v.rows()[3]!.childNodes[0]!.childNodes[2]!;
  const next = [...list, step("think", { what: "", ok: undefined, out: "a\nb\nc" })];
  v.s.update(next, true);
  expect(v.rows()[0]).toBe(kept);
  expect(v.rows()[2]!.childNodes[0]!.childNodes[2]).toBe(state);
  expect(v.rows().map(x => x.className)).toEqual(["", "", "", "in"]);
  expect(v.rows()[3]!.textContent).toBe("思考中...b\nc");
  // 想的话接着来，转圈的不重来
  const spin = v.rows()[3]!.find("spin")[0]!;
  v.s.update([...list, { ...next[8]!, out: "a\nb\nc\nd" }], true);
  expect(v.rows()[3]!.textContent).toBe("思考中...c\nd");
  expect(v.rows()[3]!.find("spin")[0]).toBe(spin);
  press(v.fold);
  expect([v.rows().length, v.fold.textContent, v.fold.attrs["aria-expanded"]]).toEqual([9, "收起", "true"]);
  press(v.fold);
  v.s.update(list, false);
  expect([v.rows().length, v.fold.textContent, v.fold.hidden, v.node.has("settled")]).toEqual([0, "读 8 个文件", false, true]);
  expect(show(list.slice(0, 4), true).fold.hidden).toBe(true);
});
it("一组步骤更新时，点开的输出不动", () => {
  const list = [step("read", { out: "one" }), step("run", { ok: undefined })], v = show(list, false, new Set(["g"]));
  press(v.rows()[0]!.childNodes[0]!);
  const out = v.node.find("output")[0];
  v.s.update([list[0]!, { ...list[1]!, ok: false, out: "ERR" }], false);
  expect(v.node.find("output")).toHaveLength(2);
  expect(v.node.find("output")[0]).toBe(out);
});

const talk = { id: "t", jobs: [] } as unknown as DeskTalk;
const job = (more: Partial<DeskJob>): DeskJob => ({ id: "j" + n++, who: "codex", face: "openai", name: "Codex", title: "T", state: "work", ...more });
const bind = (call: (...a: unknown[]) => Promise<unknown>, can = ["desk", "files", "clip"]) => api.bind({ call, snapshot: () => ({ can }) } as never);
it("只有等额度的活能改派，回话之前再按不多发", async () => {
  let done!: () => void;
  const call = vi.fn(() => new Promise<unknown>(ok => { done = () => ok({}); }));
  bind(call);
  const others = [job({}), job({ state: "done" }), job({ state: "ask" }), job({ state: "cut", why: "quota" }), job({ state: "cut", hold: {}, why: "you" })];
  expect(others.map(j => J.moveButton(talk, j))).toEqual(others.map(() => undefined));
  const held = job({ hold: {} }), a = J.moveButton(talk, held) as unknown as Fake;
  expect(a.textContent).toBe("不等了，改派给其他成员");
  press(a);
  expect(a.disabled).toBe(true);
  // 推送来了整块重画，新画的那个也按不动
  const b = J.moveButton(talk, held) as unknown as Fake;
  expect(b.disabled).toBe(true);
  press(a); press(b);
  expect(call.mock.calls).toEqual([["talk.move", { talk: "t", job: held.id }]]);
  done();
  await vi.waitFor(() => expect(a.disabled).toBe(false));
  bind(call, ["files"]);
  expect(J.moveButton(talk, held)).toBeUndefined();
});
it("状态那一格：秒表、用时、原因、等到几点、一个点", () => {
  const all = [job({ from: Date.now() }), job({ state: "done", from: 0, to: 65000 }), job({ state: "cut", why: "you" }), job({ hold: {} }), job({ state: "ask" }), job({ state: "cut" })].map(j => J.mark(j) as unknown as Fake);
  expect(all.map(x => x.textContent)).toEqual(["00:00", "01:05", "已手动停止", "等待额度恢复", "", "未做完"]);
  expect(all.map(x => x.childNodes[0]!.className)).toEqual(["spin", "glyph", "glyph", "sub", "dot", "glyph"]);
  expect(all[4]!.childNodes[0]!.attrs["aria-label"]).toBe("待确认");
});
it("文件不在了只写那句话，别的看不了的还能存", async () => {
  const buttons = () => byId.get("pocket-layer")!.find("panel-content")[0]!.tags("button").map(b => b.textContent);
  for (const [said, left] of [["文件已经不在了", []], ["This file is no longer there.", []], ["这种文件手机上看不了，可以存到手机", ["改动", "原文", "重试", "存到手机"]]] as const) {
    bind(() => Promise.reject(Error(said)));
    F.diff("t", "a.ts", true);
    await vi.waitFor(() => expect(byId.get("pocket-layer")!.find("unread")[0]!.textContent).toBe(said));
    expect(buttons()).toEqual(left);
  }
});
it("搜到的那条翻到头也没有，说清楚可能太靠前", async () => {
  vi.stubGlobal("localStorage", { getItem: () => null });
  const { seeker } = await import("./seek"), more = vi.fn();
  const seek = seeker("gone", new Fake("div") as unknown as HTMLElement, more);
  seek.next([], false, () => null);
  expect(byId.get("notice")!.textContent).toBe("没翻到那一条，可能太靠前了");
  expect([seek.on, more.mock.calls.length]).toEqual([false, 0]);
});
