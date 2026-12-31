import { afterEach, expect, it, vi } from "vitest";
import { reader } from "./reader";

const { call, file, say } = vi.hoisted(() => ({ call: vi.fn(), file: vi.fn(), say: vi.fn() }));
vi.mock("./live", () => ({ call, shell: { file } }));
vi.mock("./data", () => ({ say }));
vi.mock("./layout-preview", () => ({}));

afterEach(() => { vi.unstubAllGlobals(); vi.resetAllMocks(); });

async function open(path: string, doc: unknown, resolved?: string) {
  const area = { innerHTML: "", focus() {}, classList: { toggle() {} }, querySelectorAll: () => [] };
  const bar = { innerHTML: "" };
  const dialog = {
    open: false, showModal() { this.open = true; }, setAttribute() {}, addEventListener() {},
    querySelector: (s: string) => s === "section" ? area : bar,
    onclick: (_: unknown) => {},
  };
  vi.stubGlobal("document", { querySelector: () => null, createElement: () => dialog, body: { append() {} } });
  call.mockImplementation(async method => method === "file.preview" ? doc : { list: [resolved ? { path: resolved } : null] });
  reader("p", path);
  await new Promise(resolve => setTimeout(resolve, 0));
  return { area, bar, show: async () => {
    dialog.onclick({ target: { closest: () => ({ dataset: { read: "show" } }) } });
    await new Promise(resolve => setTimeout(resolve, 0));
  } };
}

it("超限定位", async () => {
  const { bar, show } = await open("big.md", { problem: "large" }, "/p/big.md");
  expect(bar.innerHTML).toContain('data-read="show"');
  await show();
  expect(call).toHaveBeenCalledWith("file.look", { project: "p", paths: ["big.md"] });
  expect(file).toHaveBeenCalledWith("/p/big.md", "show");
});
it("查不到路径不调用访达", async () => {
  const { show } = await open("big.md", { problem: "large" });
  await show();
  expect(file).not.toHaveBeenCalled();
  expect(say).toHaveBeenCalled();
});
it("数字保真", async () => {
  const text = '{"id":9007199254740993,"n":[1.2345678901234567890,1e400,-0],"s":"a,  ]"}';
  const { area } = await open("x.json", { path: "x.json", text });
  expect(area.innerHTML).toContain('\n  &quot;id&quot;: 9007199254740993,');
  expect(area.innerHTML).toContain("1.2345678901234567890,\n    1e400,\n    -0");
  expect(area.innerHTML).toContain("a,  ]");
});
it("坏 JSON 显示原文", async () => {
  const { area } = await open("x.json", { path: "x.json", text: "[1,  ]" });
  expect(area.innerHTML).toBe('<pre class="source">[1,  ]</pre>');
});

vi.hoisted(() => { vi.stubGlobal("document", { addEventListener() {} }); });
it("预览拒绝的路径即使能查到也不交给访达", async () => {
  const { show } = await open("../x.md", { problem: "outside" }, "/x.md");
  await show();
  expect(file).not.toHaveBeenCalled();
  expect(say).toHaveBeenCalled();
});

it("代码行之间不额外插入换行，空行也保留独立编号", async () => {
  const { area } = await open("demo.ts", { path: "demo.ts", text: "first\n\nlast" });
  expect(area.innerHTML.match(/class="code-line"/g)).toHaveLength(3);
  expect(area.innerHTML).toContain("<i>2</i> </span><span");
  expect(area.innerHTML).not.toContain("</span>\n");
});
