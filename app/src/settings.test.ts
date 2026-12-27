import { afterEach, expect, it, vi } from "vitest";
import { closeSettings, openSettings } from "./settings";

vi.mock("./live", () => ({
  A: { settings: {}, members: [{ kind: "sub", id: "grok", name: "Grok", harness: "grok", models: [], state: "ready", cli: { has: true } }],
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

it("收起账号隔离更新按钮并把详情内焦点送回标题，再展开恢复操作", () => {
  const doc = { querySelector: () => null, activeElement: null as object | null };
  vi.stubGlobal("document", doc);
  vi.stubGlobal("HTMLInputElement", class {});
  let click!: (e: object) => void;
  const host = {
    dataset: {}, innerHTML: "", querySelector: () => null, querySelectorAll: () => [], contains: () => true,
    addEventListener(name: string, cb: typeof click) { if (name === "click") click = cb; }, removeEventListener() {},
  };
  openSettings(host as unknown as HTMLElement, vi.fn());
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
