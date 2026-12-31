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
let visible: (entries: unknown[]) => void;
let kept: Record<string, string>, focus: boolean, view: typeof import("./tray");
beforeEach(async () => {
  vi.resetModules(); call.mockReset(); kept = {}; focus = true;
  vi.stubGlobal("localStorage", { getItem: (k: string) => kept[k] ?? null, setItem: (k: string, v: string) => { kept[k] = v; } });
  vi.stubGlobal("IntersectionObserver", class { constructor(fn: typeof visible) { visible = fn; } observe() {} unobserve() {} disconnect() {} });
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

it("列表在路上收到增删，迟到的旧列表不能让删掉的东西复活", async () => {
  let finish!: (r: { items: TrayRow[] }) => void;
  call.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const loading = view.loadTray();
  view.trayPush({ t: "tray-gone", id: "a" });
  view.trayPush({ t: "tray", item: row("b", 20, phone) });
  view.trayPush({ t: "tray", item: row("c", 30, phone) });
  finish({ items: [row("a", 10, phone)] });
  await loading;
  expect(view.trayNews()).toBe(2);
});

it("重复开中转站解绑旧页面，不留轮询", () => {
  const first = page(), detach = vi.spyOn(first, "removeEventListener"), timer = vi.spyOn(window, "setInterval");
  view.openTray(first);
  view.openTray(page());
  expect(detach).toHaveBeenCalledTimes(2);
  expect(timer).not.toHaveBeenCalled();
  view.closeTray();
});

it("2 确认时锁定清单", async () => {
  const h = page(), on = vi.spyOn(h, "addEventListener");
  view.openTray(h);
  await view.loadTray();
  const { confirmDanger } = await import("./confirm");
  let yes!: (v: boolean) => void;
  vi.mocked(confirmDanger).mockImplementationOnce(() => new Promise(resolve => { yes = resolve; }));
  const click = on.mock.calls.find(([k]) => k === "click")![1] as EventListener;
  click({ target: { closest: () => ({ dataset: { tray: "clear" } }) } } as unknown as Event);
  view.trayPush({ t: "tray", item: row("d", 40, phone) });
  yes(true);
  await vi.waitFor(() => expect(call).toHaveBeenCalledWith("tray.clear", { ids: ["c", "b", "a"] }));
});

it("3 重叠刷新失败仍合并增删改名和清空", async () => {
  let finish!: (v: { items: TrayRow[] }) => void;
  call.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; })).mockRejectedValueOnce(new Error());
  const first = view.loadTray();
  view.trayPush({ t: "tray", item: row("d", 40, phone) });
  await view.loadTray();
  for (const id of ["a", "b", "d"]) view.trayPush({ t: "tray-gone", id });
  view.trayPush({ t: "tray", item: row("e", 50, phone) });
  view.trayPush({ t: "tray", item: { ...row("e", 50, phone), name: "renamed" } });
  finish({ items: ["a", "b", "c"].map(id => row(id, 10, phone)) });
  await first;
  expect(view.trayNews()).toBe(2);
  const { confirmDanger } = await import("./confirm");
  view.trayMenu({ dataset: { id: "e" } } as unknown as HTMLElement).at(-1)!.do!();
  expect(confirmDanger).toHaveBeenCalledWith(expect.objectContaining({ title: expect.stringContaining("renamed") }));
});

it("3 新列表先回不复活旧件", async () => {
  let finish!: (v: { items: TrayRow[] }) => void;
  call.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const first = view.loadTray();
  await view.loadTray();
  for (const id of ["a", "b", "c"]) view.trayPush({ t: "tray-gone", id });
  view.trayPush({ t: "tray", item: row("d", 40, phone) });
  finish({ items: [row("a", 10, phone), row("b", 20, phone)] });
  await first;
  expect(view.trayNews()).toBe(1);
});

it("4 缩略图随删除刷新和关页释放", async () => {
  const pic = { ...row("pic", 50, phone), kind: "image" as const };
  const show = () => visible([{ isIntersecting: true, target: { dataset: { pic: pic.id } } }]);
  const count = () => call.mock.calls.filter(([k]) => k === "tray.thumb").length;
  view.openTray(page());
  await view.loadTray();
  for (const action of ["drop", "reload", "close"]) {
    view.trayPush({ t: "tray", item: pic });
    const n = count();
    show(); show();
    expect(count()).toBe(n + 1);
    if (action === "drop") view.trayPush({ t: "tray-gone", id: pic.id });
    if (action === "reload") await view.loadTray();
    if (action === "close") {
      view.closeTray();
      show();
      expect(count()).toBe(n + 1);
      view.openTray(page());
      show();
      expect(count()).toBe(n + 2);
    }
  }
});

it("多选删除取消后保留选择，确认只提交原先选中的编号", async () => {
  const h = page(), on = vi.spyOn(h, "addEventListener");
  view.openTray(h);
  await view.loadTray();
  const { confirmDanger } = await import("./confirm");
  const click = on.mock.calls.find(([k]) => k === "click")![1] as EventListener;
  const press = (tray: string, id?: string) =>
    click({ target: { closest: () => ({ dataset: { tray, id } }) } } as unknown as Event);
  press("select");
  press("choose", "a");
  press("choose", "c");
  vi.mocked(confirmDanger).mockResolvedValueOnce(false);
  press("remove");
  await Promise.resolve();
  expect(call).not.toHaveBeenCalledWith("tray.clear", expect.anything());
  let confirm!: (ok: boolean) => void;
  vi.mocked(confirmDanger).mockImplementationOnce(() => new Promise(resolve => { confirm = resolve; }));
  press("remove");
  view.trayPush({ t: "tray", item: row("d", 40, phone) });
  confirm(true);
  await vi.waitFor(() => expect(call).toHaveBeenCalledWith("tray.clear", { ids: ["c", "a"] }));
  view.closeTray();
});
