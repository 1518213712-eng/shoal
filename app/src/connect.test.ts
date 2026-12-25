import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { FarMac } from "../../product/far";

const { call, confirm, say } = vi.hoisted(() => ({ call: vi.fn(), confirm: vi.fn(), say: vi.fn() }));
vi.mock("./bits", () => ({ esc: (s: string) => s.replaceAll("<", "&lt;"), toggle: () => "", flip() {}, fold: (_: string, title: string, body: string) => title + body }));
vi.mock("./data", () => ({ moment: () => "10:30", say }));
vi.mock("./live", () => ({ call, link: { on: true } }));
vi.mock("./confirm", () => ({ confirmDanger: confirm }));

const mac: FarMac = { id: "a", name: "<Mac>", known: false, stage: "away", base: "", seen: 1, nets: [{ wired: true, name: "en0", mac: "" }] };
const far = { list: vi.fn(async () => [mac]), add: vi.fn(), wake: vi.fn(), onChange: vi.fn() };
let view: typeof import("./connect");
const input = { value: "" }, error = { textContent: "" };
beforeEach(async () => {
  vi.resetModules();
  vi.clearAllMocks();
  vi.stubGlobal("location", { search: "" });
  vi.stubGlobal("window", { shark: { far } });
  vi.stubGlobal("document", { addEventListener() {}, querySelector: (s: string) => s === "#cx-link" ? input : s === "#cx-error" ? error : null });
  view = await import("./connect");
  view.initComputers(vi.fn(), vi.fn());
  await Promise.resolve();
});
afterEach(() => { vi.unstubAllGlobals(); });
async function click(action: string) {
  const b = { disabled: false, dataset: { connect: action }, closest: () =>
    action === "wake" ? { dataset: { mac: "a" }, querySelector: () => input } : null };
  view.connectClick({ target: { closest: () => b } } as unknown as Event);
  await vi.waitFor(() => expect(b.disabled).toBe(false));
}
it("列表区分休眠和失联，最后一台移除后隐藏切换", () => {
  expect(view.computers()).toContain("&lt;Mac>");
  expect(view.computers()).toContain("只连这一次");
  expect(view.switchMac()).toContain("switch-mac");
  far.onChange.mock.calls[0]![0]([{ ...mac, stage: "lost" }]);
  expect(view.computers()).toContain("连不上");
  far.onChange.mock.calls[0]![0]([]);
  expect(view.switchMac()).toBe("");
});
it("没有外壳时隐藏外连入口", async () => {
  vi.resetModules();
  vi.stubGlobal("window", {});
  expect((await import("./connect")).computers()).toBe("");
});
it("只填地址也收，口令不完整的链接说明原因", async () => {
  input.value = "https://mac.example/#short";
  await click("add");
  expect(error.textContent).toContain("格式不对");
  expect(far.add).not.toHaveBeenCalled();
  for (const link of ["https://mac.example/#" + "a".repeat(22), "mac.example", "http://192.0.2.1:51320/"]) {
    input.value = link;
    await click("add");
    expect(far.add).toHaveBeenLastCalledWith(link);
  }
  input.value = "不是地址 吧";
  await click("add");
  expect(error.textContent).toContain("认不出");
  expect(far.add).toHaveBeenCalledTimes(3);
});
it("叫醒发包为零不能报已发送，收到连接后清除等待", async () => {
  far.wake.mockResolvedValueOnce({ sent: 0 }).mockResolvedValueOnce({ sent: 1 });
  await click("wake");
  expect(say).toHaveBeenCalled();
  expect(view.computers()).toContain("睡着了");
  await click("wake");
  expect(view.computers()).toContain("发出去了，还没回应");
  far.onChange.mock.calls[0]![0]([{ ...mac, stage: "live" }]);
  expect(view.computers()).not.toContain("还没回应");
});
it("关机要先问一句，旧助手只在还留着时出现", async () => {
  const state: { awake: boolean; old?: true } = { awake: true, old: true };
  call.mockImplementation(async name => name === "power.state" ? { ...state } : { ok: true });
  await view.readPower();
  confirm.mockResolvedValueOnce(false).mockResolvedValue(true);
  await click("allow");
  expect(call).not.toHaveBeenCalledWith("power.allow", expect.anything());
  await click("allow");
  expect(call).toHaveBeenCalledWith("power.allow", {});
  await click("awake");
  expect(call).toHaveBeenCalledWith("power.awake", { on: false });
  expect(view.powerPanel()).toContain("上一版");
  delete state.old;
  await click("clean");
  expect(call).toHaveBeenCalledWith("power.clean", {});
  expect(view.powerPanel()).not.toMatch(/定时|夜里|重启/);
});

it("切换菜单有附近状态，点休眠行直接叫醒", async () => {
  far.onChange.mock.calls[0]![0]([{ ...mac, near: true }]);
  const [local, other] = view.computerMenu();
  expect(local.on).toBe(true);
  expect(other.dot).toBe("away");
  expect(other.hint).toContain("在附近");
  expect(other.action).toBe("叫醒");
  far.wake.mockResolvedValueOnce({ sent: 1 });
  other.do();
  await vi.waitFor(() => expect(view.computers()).toContain("还没回应"));
  expect(far.wake).toHaveBeenCalledWith(mac.id);
});
