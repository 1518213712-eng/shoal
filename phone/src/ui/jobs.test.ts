import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { PAGE, type DeskJob, type DeskTalk } from "../../../product/desk";

let api: typeof import("./job");
const page = new EventTarget() as EventTarget & { hidden: boolean };
let rows: DeskJob[];
const call = vi.fn(async (_op: string, arg: { before?: string }) => {
  const start = rows.findIndex(j => j.id === arg.before) + 1;
  return { jobs: rows.slice(start, start + PAGE), more: start + PAGE < rows.length };
});
beforeAll(async () => {
  vi.stubGlobal("document", Object.assign(page, { querySelectorAll: () => [], getElementById: () => null, createElement: () => ({ style: {} }), documentElement: { dataset:{}, style: { setProperty() {} } } }));
  vi.stubGlobal("window", globalThis);
  vi.stubGlobal("location", { search: "" });
  vi.stubGlobal("addEventListener", () => {});
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {} }));
  api = await import("./job");
  const {bind} = await import("./api");
  bind({ call, snapshot: () => ({phase:"live"}) } as unknown as Parameters<typeof bind>[0]);
});
beforeEach(() => {
  vi.useFakeTimers();
  page.hidden = false;
  call.mockClear();
  rows = Array.from({length:218}, (_,i) => ({id:String(i),state:i<4?"work":"done"} as DeskJob));
});
afterEach(() => vi.useRealTimers());
const alive = () => true;
const pages = Math.ceil(218 / PAGE);
it("一分钟内一百次状态推送共用首次分页", async () => {
  expect(await api.allJobs("busy", alive)).toHaveLength(218);
  for(let i=0;i<100;i++) {
    rows[0] = {...rows[0], now:String(i)};
    api.updateJobs(snapshot("busy"));
    setTimeout(() => void api.allJobs("busy", alive),450);
    await vi.advanceTimersByTimeAsync(600);
  }
  expect(call.mock.calls.length).toBeLessThanOrEqual(pages+6);
  expect(call).toHaveBeenCalledTimes(pages);
});

function snapshot(id: string) {
  return {id, jobs:rows.slice(0,4), more:rows.length-4} as DeskTalk;
}
it("最近的活立即更新，保留旧活，多个入口只翻一轮", async () => {
  const draw = vi.fn();
  const stop = api.watchJobs("shared",draw);
  const lists = await Promise.all([api.allJobs("shared",alive),api.allJobs("shared",alive)]);
  expect(lists[0]).toBe(lists[1]);
  expect(lists[0]?.at(-1)?.id).toBe("217");
  for (const state of ["done","cut","ask"] as const) {
    rows[0] = {...rows[0],state};
    api.updateJobs(snapshot("shared"));
    expect(draw.mock.lastCall?.[0][0].state).toBe(state);
  }
  expect(call).toHaveBeenCalledTimes(pages);
  stop();
});
it("重连后按上次读取时间补拉，刷新窗口外的活", async () => {
  const stop = api.watchJobs("back", () => {});
  await api.allJobs("back",alive);
  rows[217] = {...rows[217],state:"cut"};
  api.reconnectJobs([snapshot("back")]);
  await vi.advanceTimersByTimeAsync(9999);
  expect(call).toHaveBeenCalledTimes(pages);
  await vi.advanceTimersByTimeAsync(1);
  expect((await api.allJobs("back",alive))?.at(-1)?.state).toBe("cut");
  expect(call).toHaveBeenCalledTimes(2*pages);
  stop();
});
it("不可见时暂停，回到前台才补齐", async () => {
  page.hidden = true;
  const stop = api.watchJobs("hidden", () => {});
  await api.allJobs("hidden",alive);
  await vi.advanceTimersByTimeAsync(60000);
  expect(call).not.toHaveBeenCalled();
  page.hidden = false;
  page.dispatchEvent(new Event("visibilitychange"));
  expect(await api.allJobs("hidden",alive)).toHaveLength(218);
  expect(call).toHaveBeenCalledTimes(pages);
  stop();
});
it("状态总数对不上才回查旧活，翻页时新推送优先", async () => {
  const stop = api.watchJobs("gap", () => {});
  await api.allJobs("gap",alive);
  rows[217] = {...rows[217],state:"cut"};
  api.updateJobs({...snapshot("gap"),count:{work:4,lost:1,held:0,back:213,ask:0}});
  await vi.advanceTimersByTimeAsync(10000);
  expect((await api.allJobs("gap",alive))?.at(-1)?.state).toBe("cut");
  expect(call).toHaveBeenCalledTimes(2*pages);
  stop();
  const pending = api.allJobs("race",alive);
  rows[0] = {...rows[0],state:"ask"};
  api.updateJobs(snapshot("race"));
  expect((await pending)?.[0].state).toBe("ask");
});
it("后台收到旧活提醒，回前台与对话共用一轮，再切回来也遵守间隔", async () => {
  page.hidden = true;
  const task = api.findJob(snapshot("notice"), "217", alive);
  const stop = api.watchJobs("notice", () => {});
  expect(call).not.toHaveBeenCalled();
  page.hidden = false;
  page.dispatchEvent(new Event("visibilitychange"));
  expect((await task)?.id).toBe("217");
  stop();
  const leave = api.watchJobs("notice", () => {});
  expect((await api.findJob(snapshot("notice"), "217", alive))?.id).toBe("217");
  await vi.advanceTimersByTimeAsync(9999);
  expect(call).toHaveBeenCalledTimes(pages);
  await vi.advanceTimersByTimeAsync(1);
  expect(call).toHaveBeenCalledTimes(2*pages);
  leave();
});
