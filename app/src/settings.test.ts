import { afterEach, expect, it, vi } from "vitest";
import { A, call } from "./live";
import { closeSettings, openSettings, redrawSettings } from "./settings";

vi.mock("./live", () => ({
  call:vi.fn(), A: { settings: {}, members: [{ kind: "sub", id: "grok", name: "Grok", harness: "grok", models: [], state: "ready", cli: { has: true } }],
    vendors: [], trusts: [], town: [], bench: [] }, rev: { members: 1 },
}));
vi.mock("./state", () => ({ S: { picks: {} }, themeMode: () => "auto" }));
vi.mock("./water", () => ({}));
vi.mock("./tint", () => ({ peekWater: vi.fn() }));
vi.mock("./act", () => ({}));
vi.mock("./pop", () => ({}));
vi.mock("./md", () => ({ esc: String }));
vi.mock("./person", () => ({ headSrc: () => "" }));

afterEach(() => { closeSettings(); vi.unstubAllGlobals(); });

function setup() {
  const doc = { querySelector: () => null, activeElement: null as object | null };
  vi.stubGlobal("document", doc);
  vi.stubGlobal("HTMLInputElement", class {});
  let click!: (e: object) => void;
  const host = {
    dataset: {}, innerHTML: "", querySelector: () => null, querySelectorAll: () => [], contains: () => true,
    addEventListener(name: string, cb: typeof click) { if (name === "click") click = cb; }, removeEventListener() {},
  };
  openSettings(host as unknown as HTMLElement, vi.fn());
  return { host, doc, click };
}

it("收回没存上时，即使最后一项已移除也要显示后台提示", async () => {
  const { host, click } = setup();
  vi.mocked(call).mockRejectedValueOnce(new Error("已暂停免确认，收回尚未保存，正在重试"));
  click({target:{closest:(s:string) => s === "[data-set]" ? {dataset:{set:"untrust",id:"g"}} : null}});
  await Promise.resolve();
  expect(call).toHaveBeenCalledWith("trust.drop", {id:"g"});
  expect(host.innerHTML.includes("已暂停免确认，收回尚未保存，正在重试")).toBe(true);
  A.trusts = [];
  redrawSettings();
  expect(host.innerHTML).not.toContain("收回尚未保存");
});

it("收起账号隔离更新按钮并把详情内焦点送回标题，再展开恢复操作", () => {
  const { host, doc, click } = setup();
  const focus = vi.fn(() => { doc.activeElement = null; });
  const head = { dataset: { set: "subtoggle", id: "grok" }, focus };
  const toggle = () => click({ target: { closest: (s: string) => s === "[data-set]" ? head : null } });
  expect(host.innerHTML).toContain('class="account-details" inert');
  toggle();
  expect(host.innerHTML).toContain('class="account-details">');
  expect(host.innerHTML).toContain('data-set="update"');
  doc.activeElement = { closest: () => ({ parentElement: { querySelector: () => head } }) };
  toggle();
  expect(focus).toHaveBeenCalledOnce();
  expect(host.innerHTML).toContain('class="account-details" inert');
  toggle();
  expect(host.innerHTML).toContain('class="account-details">');
});
