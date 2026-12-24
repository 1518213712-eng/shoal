import { afterEach, beforeEach, expect, it, vi } from "vitest";
import cases from "../../../product/mobile/prose.json";
import { prose, type Block, type Span } from "../../../product/prose";
import { remote } from "../gen";

// 只做排版用得到的那几样。没有 innerHTML 的 setter 可用：图标那处写进去也不会变成节点。
class Fake {
  childNodes: Fake[] = [];
  parent?: Fake;
  data = "";
  attrs: Record<string, string> = {};
  dataset: Record<string, string> = {};
  style = { setProperty: (k: string, v: string) => { this.attrs[k] = v; } };
  on: Record<string, ((e: unknown) => void)[]> = {};
  className = "";
  constructor(public tag: string) {}
  classList = { toggle: (name: string, on: boolean) => { const all = new Set(this.className.split(" ").filter(Boolean)); if (on) all.add(name); else all.delete(name); this.className = [...all].join(" "); } };
  append(...list: (Fake | string)[]) { for (const x of list) { const n = typeof x === "string" ? text(x) : x; n.remove(); n.parent = this; this.childNodes.push(n); } }
  prepend(n: Fake) { n.parent = this; this.childNodes.unshift(n); }
  remove() { if (this.parent) this.parent.childNodes = this.parent.childNodes.filter(x => x !== this); this.parent = undefined; }
  replaceWith(n: Fake) { const list = this.parent!.childNodes; n.parent = this.parent; list[list.indexOf(this)] = n; this.parent = undefined; }
  appendData(s: string) { this.data += s; }
  get firstChild() { return this.childNodes[0]; }
  get textContent(): string { return this.data + this.childNodes.map(n => n.textContent).join(""); }
  setAttribute(k: string, v: string) { this.attrs[k] = v; }
  removeAttribute(k: string) { delete this.attrs[k]; }
  addEventListener(k: string, fn: (e: unknown) => void) { (this.on[k] ??= []).push(fn); }
  get all(): Fake[] { return this.childNodes.flatMap(n => [n, ...n.all]); }
  querySelectorAll(q: string) { return this.all.filter(n => q === "[data-path]" ? "path" in n.dataset : n.tag === q); }
  querySelector(q: string) { return this.querySelectorAll(q.split(" ").at(-1)!)[0]; }
  closest(): Fake | null { return "path" in this.dataset ? this : this.parent?.closest() ?? null; }
}
const text = (s: string) => Object.assign(new Fake("#text"), { data: s });
let reply: typeof import("./prose").reply, settle: typeof import("./prose").settle, changed: typeof import("./prose").changed;
beforeEach(async () => {
  vi.useFakeTimers();
  vi.stubGlobal("document", { createElement: (tag: string) => new Fake(tag), createTextNode: text, documentElement: new Fake("html"), addEventListener() {}, getElementById: () => null });
  vi.stubGlobal("window", globalThis);
  vi.stubGlobal("location", { search: "" });
  vi.stubGlobal("addEventListener", () => {});
  vi.stubGlobal("requestAnimationFrame", (fn: () => void) => setTimeout(fn, 16));
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {} }));
  ({ reply, settle, changed } = await import("./prose"));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
const draw = (s: string, files: string[] = [], open = (_: string) => {}, live = false) => { const r = reply(s, live, files, open); return { ...r, node: r.node as unknown as Fake }; };
const words = (x: Span[]) => x.map(v => v.s).join("");
const plain = (list: Block[]): string => list.map(b => b.t === "hr" ? "" : b.t === "code" ? b.s : b.t === "quote" ? plain(b.x) : b.t === "table" ? [b.head, ...b.rows].flat().map(words).join("") : words(b.x)).join("");
const tags = (n: Fake) => new Set(n.all.map(x => x.tag));

it.each(cases.map(c => [c.text.slice(0, 24), c] as const))("样例画出来的字和拆出来的一样：%s", (_, c) => {
  const { node } = draw(c.text);
  expect(node.textContent).toBe(plain(c.blocks as Block[]));
  expect(node.className.includes("lat")).toBe(c.latin);
  const spans = JSON.stringify(c.blocks);
  expect(node.querySelectorAll("a").length > 0).toBe(spans.includes('"u":'));
  expect(node.querySelectorAll("[data-path]").length > 0).toBe(spans.includes('"f":'));
});
it.each(["<img src=x onerror=alert(1)>", "<script>alert(1)</script>", "[点我](javascript:alert(1))", "[点我](JaVaScRiPt:alert(1))", "[图](data:text/html,x)", "[银行](https://bank.example@evil.example/)", "https://me:secret@evil.example/", "`<img src=x onerror=alert(1)>`", "| <script>x</script> | b |\n|---|---|\n| <img onerror=x> | c |", "```html\n<script>alert(1)</script>\n```"])("只当文字：%s", source => {
  const { node } = draw(source);
  const seen = tags(node);
  for (const bad of ["a", "img", "script", "iframe"]) expect(seen.has(bad)).toBe(false);
  expect(node.textContent).toBe(plain(prose(source)));
});
it("网址带主机名、新窗口打开、不带来源", () => {
  const a = draw("[**粗**链接](https://example.org/b)").node.querySelectorAll("a");
  expect(a).toHaveLength(1);
  expect(a[0]).toMatchObject({ href: "https://example.org/b", target: "_blank", rel: "noopener noreferrer", attrs: { "aria-label": "粗链接 example.org" } });
});
it("名单外的文件点不了，名单到了原来那个节点变成能点", () => {
  const open = vi.fn(), r = draw("`src/a.ts` 和 [别的](src/b.ts)", [], open), [a, b] = r.node.querySelectorAll("[data-path]");
  const click = (n: Fake) => r.node.on.click![0]!({ target: n });
  click(a!); click(b!);
  expect(open).not.toHaveBeenCalled();
  expect(a!.attrs.role).toBeUndefined();
  r.files(["/Users/me/app/src/a.ts"]);
  expect(r.node.querySelectorAll("[data-path]")[0]).toBe(a);
  expect([a!.attrs.role, b!.attrs.role]).toEqual(["link", undefined]);
  click(a!); click(b!);
  expect(open.mock.calls).toEqual([["/Users/me/app/src/a.ts", true]]);
});
it("没改过的一次问完，写完才问，在的才能点", async () => {
  const look = vi.fn(async (paths: string[]) => paths.filter(p => p === "docs/a.md")), open = vi.fn();
  const text = "`src/x.ts` `docs/a.md` `docs/b.md`，见 example.com", r = reply(text, true, ["src/x.ts"], open, undefined, look);
  expect(look).not.toHaveBeenCalled();
  r.update(text, false);
  await vi.advanceTimersByTimeAsync(200);
  expect(look.mock.calls).toEqual([[["docs/a.md", "docs/b.md"]]]);
  const links = (r.node as unknown as Fake).querySelectorAll("[data-path]");
  expect(links.map(n => [n.dataset.path, n.attrs.role])).toEqual([["src/x.ts", "link"], ["docs/a.md", "link"], ["docs/b.md", undefined]]);
  links.forEach(n => (r.node as unknown as Fake).on.click![0]!({ target: n }));
  expect(open.mock.calls).toEqual([["src/x.ts", true], ["docs/a.md", false]]);
});
it("文件要整段路径对上，名字像的不算", () => {
  expect(changed(["src/aa.ts", "x/src/a.ts"], "a.ts")).toBe("x/src/a.ts");
  expect(changed(["src/aa.ts"], "a.ts")).toBeUndefined();
  expect(changed(["a.ts"], "/Users/me/a.ts")).toBe("a.ts");
  expect(changed(["", "a.ts"], "")).toBeUndefined();
});
it("边写边排：100 毫秒最多一次，没变的块还是原来的节点", () => {
  const r = draw("# 一\n第一段\n\n- 甲\n- 乙", [], undefined, true), [head, first, list] = r.node.childNodes, item = list!.childNodes[0];
  for (const s of ["丙", "丙丁", "丙丁戊"]) r.update("# 一\n第一段\n\n- 甲\n- 乙\n- " + s, true);
  expect(list!.childNodes).toHaveLength(2);
  vi.advanceTimersByTime(116);
  expect(list!.childNodes.map(n => n.textContent)).toEqual(["甲", "乙", "丙丁戊"]);
  expect([r.node.childNodes[0], r.node.childNodes[1], r.node.childNodes[2], list!.childNodes[0]]).toEqual([head, first, list, item]);
  expect(r.node.childNodes[0]).toBe(head);
  expect(list!.childNodes[0]).toBe(item);
});
it("代码往后写时接在原来那段字上", () => {
  const r = draw("```ts\nconst a", [], undefined, true), code = r.node.querySelector("code")!, letters = code.firstChild;
  r.update("```ts\nconst a = 1;\n```\n好", false);
  vi.advanceTimersByTime(116);
  expect(r.node.querySelector("code")!.firstChild).toBe(letters);
  expect(r.node.textContent).toBe("const a = 1;好");
});
it.each(["zh", "en"] as const)("演示那条一个字一个字写出来，记号始终不露（%s）", lang => {
  const all = remote[lang].reply;
  for (let i = 1; i <= all.length; i++) {
    const seen = plain(prose(settle(all.slice(0, i))));
    expect(seen).not.toMatch(/\*|`|\||\]\(|^#|~~|^[-\d]\.?$/m);
  }
  expect(settle("前面\n```ts\na | b ** c")).toBe("前面\n```ts\na | b ** c");
});
