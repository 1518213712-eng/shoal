import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { TrayRow } from "../../product/tray";

const { call } = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock("./bits", () => ({ esc: (s: string) => s.replaceAll("<", "&lt;"), ic: () => "", toggle: () => "", pageHead: () => "", rewrite: () => false }));
vi.mock("./data", () => ({ ago: () => "", moment: () => "", say() {} }));
vi.mock("./live", () => ({ A: { remote: {} }, call, link: { on: true }, shell: undefined }));
vi.mock("./state", () => ({ S: { page: "" } }));
vi.mock("./confirm", () => ({ confirmDanger: vi.fn() }));
vi.mock("./connect", () => ({ demoConnect: false, demoHas: () => false }));

const row = (id: string, at: number, from: TrayRow["from"]): TrayRow => ({ id, at, from, kind: "file", name: id, size: 1 });
const phone = { id: "p", name: "iPhone", kind: "phone" as const }, here = { id: "mac", name: "Mac", kind: "mac" as const };
let kept: Record<string, string>, focus: boolean, view: typeof import("./tray");
beforeEach(async () => {
  vi.resetModules(); call.mockReset(); kept = {}; focus = true;
  vi.stubGlobal("localStorage", { getItem: (k: string) => kept[k] ?? null, setItem: (k: string, v: string) => { kept[k] = v; } });
  vi.stubGlobal("IntersectionObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("window", { setInterval: () => 0 });
  vi.stubGlobal("document", { hasFocus: () => focus });
  view = await import("./tray");
  call.mockImplementation(async (name: string) => name === "tray.list" ? { items: [row("a", 10, phone), row("b", 20, here), row("c", 30, { name: "Safari", kind: "web" })] } : { on: true, access: "ok" });
});
afterEach(() => vi.unstubAllGlobals());
const page = () => ({ dataset: {}, addEventListener() {}, removeEventListener() {}, querySelectorAll: () => [] }) as unknown as HTMLElement;

it("只数别的设备放的，打开这一页就清零，再来新的又出数字", async () => {
  await view.loadTray();
  expect(view.trayNews()).toBe(2);
  expect(view.trayEntry()).toContain("class=\"tray-n\"");
  view.openTray(page());
  expect(view.trayNews()).toBe(0);
  expect(view.trayEntry()).not.toContain("class=\"tray-n\"");
  view.closeTray();
  view.trayPush({ t: "tray", item: row("d", 40, phone) });
  view.trayPush({ t: "tray", item: row("e", 50, here) });
  expect(view.trayNews()).toBe(1);
  view.trayPush({ t: "tray-gone", id: "d" });
  expect(view.trayNews()).toBe(0);
});
it("窗口在后面时放进来的不算看过", async () => {
  await view.loadTray();
  focus = false;
  view.openTray(page());
  expect(view.trayNews()).toBe(2);
});
it("有外壳时每件都能「存到…」，说得出存没存下", async () => {
  const saveAs = vi.fn(async () => "ok");
  vi.resetModules(); vi.doMock("./live", () => ({ A: { remote: {} }, call, link: { on: true }, shell: { saveAs } }));
  const own = await import("./tray"), told: string[] = [];
  vi.stubGlobal("document", { hasFocus: () => true, addEventListener() {} }); vi.stubGlobal("addEventListener", () => {});
  own.initTray(() => {}, (x) => told.push(x)); await own.loadTray();
  for (const [id, kind] of [["a", "file"], ["i", "image"], ["t", "text"]] as const) own.trayPush({ t: "tray", item: { ...row(id, 60, here), kind, path: `/tray/${id}` } as TrayRow });
  for (const id of ["a", "i", "t"]) {
    const one = own.trayMenu({ dataset: { id } } as unknown as HTMLElement).find((o) => o.label === "存到…");
    one!.do!();
    await vi.waitFor(() => expect(saveAs).toHaveBeenLastCalledWith(`/tray/${id}`, id));
  }
  await vi.waitFor(() => expect(told).toEqual(["已存好", "已存好", "已存好"]));
  vi.doMock("./live", () => ({ A: { remote: {} }, call, link: { on: true }, shell: undefined }));
});
it("没有外壳函数时，文件不给「存到…」，文字照样能存", async () => {
  await view.loadTray();
  const menu = (id: string) => view.trayMenu({ dataset: { id } } as unknown as HTMLElement).map((o) => o.label);
  expect(menu("a")).toEqual(["打开", "在访达中显示", "拷贝", "删掉"]);
  view.trayPush({ t: "tray", item: { ...row("t", 60, phone), kind: "text", text: "一\n二" } });
  expect(menu("t")).toEqual(["拷贝", "存到…", "删掉"]);
});
