import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { FarMac } from "../../product/far";

const { call, confirm, say } = vi.hoisted(() => ({ call: vi.fn(), confirm: vi.fn(), say: vi.fn() }));
vi.mock("./bits", () => ({ esc: (s: string) => s.replaceAll("<", "&lt;"), toggle: () => "" }));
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
  vi.stubGlobal("document", { addEventListener() {}, querySelector: (s: string) => s === "#cx-link" ? input : null });
  view = await import("./connect");
  view.initComputers(vi.fn(), vi.fn());
  await Promise.resolve();
});
afterEach(() => { vi.unstubAllGlobals(); });
async function click(action: string) {
  const b = { disabled: false, dataset: { connect: action }, closest: (s: string) =>
    s === "details" ? { querySelector: () => error } : action === "wake" ? { dataset: { mac: "a" }, querySelector: () => input } : null };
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
it("粘贴链接缺口令时说明原因，完整链接只交给外壳一次", async () => {
  input.value = "https://mac.example/";
  await click("add");
  expect(error.textContent).toContain("缺少");
  expect(far.add).not.toHaveBeenCalled();
  input.value += "#" + "a".repeat(22);
  await click("add");
  expect(far.add).toHaveBeenCalledWith(input.value);
  expect(far.add).toHaveBeenCalledTimes(1);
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
it("授权定时与重启分别确认，取消不调用，卸载传 false", async () => {
  const state = { timer: false };
  call.mockImplementation(async name => name === "power.state" ? state : { ok: true });
  await view.readPower();
  confirm.mockResolvedValueOnce(false).mockResolvedValue(true);
  await click("timer");
  expect(call).not.toHaveBeenCalledWith("power.timer", expect.anything());
  await click("timer");
  expect(call).toHaveBeenCalledWith("power.timer", { on: true });
  state.timer = true;
  await click("timer");
  expect(call).toHaveBeenCalledWith("power.timer", { on: false });
  await click("allow");
  expect(call).toHaveBeenCalledWith("power.allow", {});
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
