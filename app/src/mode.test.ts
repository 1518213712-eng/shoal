import { beforeEach, expect, it, vi } from "vitest";
import { switchMode } from "./parts/panels";
import { send } from "./act";

const ui = vi.hoisted(() => {
  vi.stubGlobal("document", { addEventListener() {} });
  const talks = ["a","b"].map(id => ({ id, mode:"split", boss:"codex" }));
  return { talks, call:vi.fn(), say:vi.fn(), S:{ talk:"a", who:"split", to:"same", solo:"codex" } };
});
vi.mock("./live", () => ({ call:ui.call, A:{talks:ui.talks}, listen() {} }));
vi.mock("./state", () => ({ S:ui.S, talk:()=>{ const raw=ui.talks.find(t=>t.id===ui.S.talk)!; return {...raw,raw}; },
  project:()=>({id:"p"}), pickOf:()=>({model:"m",effort:"medium"}), keep() {} }));
vi.mock("./data", () => ({ refresh() {}, say:ui.say }));
vi.mock("./plan", () => ({ startPlan:()=>({}) }));
vi.mock("./pop", () => ({ popOpen:()=>true, reopen() {} }));
vi.mock("./parts/loop", () => ({ go() {} }));
vi.mock("./parts/composer", () => ({}));
vi.mock("./parts/pages", () => ({}));
vi.mock("./parts/send", () => ({}));
vi.mock("./parts/notice", () => ({}));
vi.mock("./tray", () => ({trayPush() {}}));
vi.mock("./tracks", () => ({}));
vi.mock("./water", () => ({}));
vi.mock("./bits", () => ({}));
vi.mock("./charts", () => ({}));
vi.mock("./pick", () => ({}));

beforeEach(() => {
  ui.S.talk = "a"; ui.S.who = "split";
  ui.talks.forEach((k,i) => { ui.talks[i] = {...k, mode:"split"}; });
  ui.say.mockClear();
  ui.call.mockReset().mockImplementation(async (_, c) => ({talk:c.talk}));
});
const submit = () => send("试", [], false, "1234567890123456");
it("发布回归 切到单独立即发送，旧快照不覆盖目标", async () => {
  let done!:()=>void;
  ui.call.mockImplementationOnce(()=>new Promise<void>(r=>{done=r}));
  const changing = switchMode("solo");
  ui.S.who = "split";
  const sent = submit();
  done(); await Promise.all([changing,sent]);
  expect(ui.call).toHaveBeenCalledWith("talk.send",expect.objectContaining({talk:"a", mode:"solo"}));
});
it("发布回归 连点以最后一次为准，其他对话不被阻塞", async () => {
  let done!:()=>void;
  ui.call.mockImplementationOnce(()=>new Promise<void>(r=>{done=r}));
  const first = switchMode("solo"), last = switchMode("split");
  ui.S.talk = "b";
  await switchMode("solo");
  done(); await Promise.all([first,last]);
  expect(ui.call.mock.calls.map(([,c])=>[c.talk,c.mode])).toEqual([["a","solo"],["b","solo"],["a","split"]]);
  expect(ui.S.who).toBe("solo");
});
it("发布回归 切换失败撤销模式、取消同发并提示", async () => {
  ui.call.mockRejectedValueOnce(new Error("offline"));
  const changing = switchMode("solo");
  expect(await submit()).toBe(false);
  await changing;
  expect(ui.S.who).toBe("split");
  expect(ui.call).toHaveBeenCalledTimes(1);
  expect(String(ui.say.mock.calls[0]?.[0])).toContain("未切换");
});

it("发布回归 切换已确认但推送未到时继续使用新模式，后续推送仍能切换", async () => {
  await switchMode("solo");
  await submit();
  expect(ui.call).toHaveBeenLastCalledWith("talk.send", expect.objectContaining({mode:"solo"}));
  ui.talks[0] = {...ui.talks[0]!, mode:"split"};
  await submit();
  expect(ui.call).toHaveBeenLastCalledWith("talk.send", expect.objectContaining({mode:"split"}));
});
