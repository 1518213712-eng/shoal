import { afterEach, describe, expect, it, vi } from "vitest";
import type { Item, Job } from "../../product/contract";

afterEach(() => vi.unstubAllGlobals());

describe("规划任务展示", () => {
  it("只折叠相同 job id，保留不同 id 的真实重复任务", async () => {
    vi.stubGlobal("window", {});
    vi.stubGlobal("location", { hash: "", pathname: "/", search: "" });
    vi.stubGlobal("sessionStorage", { getItem: () => null, setItem: () => undefined });
    const { uniqueJobs } = await import("./data");
    const first = { id: "j1", title: "原任务" } as Job;
    const same = { ...first, title: "恢复时重复的任务" };
    const second = { id: "j2", title: "用户另开的任务" } as Job;
    expect(uniqueJobs([first, same, second])).toEqual([first, second]);
  });
});

describe("时长和余额的写法", () => {
  const load = async () => { vi.stubGlobal("window", {}); vi.stubGlobal("location", { hash: "", pathname: "/", search: "" }); vi.stubGlobal("sessionStorage", { getItem: () => null, setItem: () => undefined }); return import("./data"); };
  it("时长写成分秒，过了一小时带上小时", async () => {
    const { tick } = await load();
    expect([0, 5_400, 85_000, 3_600_000, 3_725_000, -20].map(tick)).toEqual(["00:00", "00:05", "01:25", "1:00:00", "1:02:05", "00:00"]);
  });
  it("币种代码换成符号，欠费的负号在符号前面，不认得的和数字隔开", async () => {
    const { money } = await load();
    expect(money({ left: 14.13, unit: "USD" })).toBe("$14.13");
    expect(money({ left: 36.4, unit: "¥" })).toBe("¥36.40");
    expect(money({ left: 0, unit: "CNY" })).toBe("¥0.00");
    expect(money({ left: -2.5, unit: "usd" })).toBe("-$2.50");
    expect(money({ left: 3, unit: "credits" })).toBe("CREDITS 3.00");
    expect(money({ left: 3, unit: "" })).toBe("3.00");
    expect(money({ unit: "USD" })).toBe("—");
  });
});

describe("额度各页一个说法", () => {
  const load = async (over: object) => {
    vi.stubGlobal("window", {}); vi.stubGlobal("location", { hash: "", pathname: "/", search: "" }); vi.stubGlobal("sessionStorage", { getItem: () => null, setItem: () => undefined });
    const { A } = await import("./live");
    A.members = [{ id: "x", kind: "sub", base: "x", name: "X", harness: "opencode", models: [], state: "ready", ...over }] as unknown as typeof A.members;
    return import("./data");
  };
  const soon = Date.now() + 3_600_000;
  it("数字照官方的写，被拒过也不改成 0；见底了就不派", async () => {
    const d = await load({ wins: [{ name: "week", left: 3, reset: soon }, { name: "month", left: 22 }], spent: soon });
    expect([d.left("x"), d.leftText("x"), d.dry("x"), d.down("x"), d.dryWhy("x"), d.dryWhy("x", "本周")]).toEqual([3, "3%", true, true, "剩不到 5%，先不派活", "本周剩不到 5%，先不派活"]);
  });
  it("真到 0、或者被拒过又没给数字的，才说已用尽", async () => {
    let d = await load({ wins: [{ name: "week", left: 0 }] });
    expect([d.left("x"), d.dryWhy("x"), d.whyDown("x")]).toEqual([0, "已用尽", "已用尽"]);
    d = await load({ spent: soon });
    expect([d.left("x"), d.dry("x"), d.dryWhy("x")]).toEqual([0, true, "已用尽"]);
  });
  it("官方说还有不少、却刚拒绝过的，照实说", async () => {
    const d = await load({ wins: [{ name: "week", left: 40 }], spent: soon });
    expect([d.left("x"), d.dry("x"), d.dryWhy("x")]).toEqual([40, true, "官方刚以额度为由拒绝过"]);
  });
  it("不到底的照派；不知道剩多少的不拦；小数只留一位", async () => {
    let d = await load({ wins: [{ name: "week", left: 41.34 }] });
    expect([d.dry("x"), d.down("x"), d.whyDown("x"), d.leftText("x")]).toEqual([false, false, "", "41.3%"]);
    d = await load({});
    expect([d.left("x"), d.dry("x"), d.leftText("x")]).toEqual([null, false, ""]);
    expect([5, 4.96, 0.04, 100].map(d.percent)).toEqual(["5", "5", "0", "100"]);
  });
});

describe("子 agent 房间只取了末尾", () => {
  it("第几件活按时间对，和从头数的一样", async () => {
    vi.stubGlobal("window", {}); vi.stubGlobal("location", { hash: "", pathname: "/", search: "" }); vi.stubGlobal("sessionStorage", { getItem: () => null, setItem: () => undefined });
    const { jobsBefore } = await import("./data");
    const jobs = [10_000, 50_000, 90_000].map((from) => ({ job: { from } }));
    const l = jobs.flatMap((j, i): Item[] => [{ id: "b" + i, t: "say", by: "claude", at: j.job.from + 5, text: "派" }, { id: "x" + i, t: "say", at: j.job.from + 9000, text: "做" }, { id: "y" + i, t: "say", at: j.job.from + 18_000, text: "完" }]);
    for (let i = 0; i < l.length; i++) expect(jobsBefore(jobs, l.slice(i))).toBe(l.slice(0, i).filter((x) => x.t === "say" && x.by).length);
  });
});
