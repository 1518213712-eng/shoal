import { afterEach, describe, expect, it, vi } from "vitest";
import type { Item, Job, Talk } from "../../product/contract";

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
  it("恢复时刻前留空格，相对时间的后字紧接恢复", async () => {
    const { recoveryText } = await load();
    expect(recoveryText("2 小时 58 分后")).toBe("2 小时 58 分后恢复");
    expect(recoveryText("周日 00:56")).toBe("周日 00:56 恢复");
  });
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

describe("桌面上下文占比", () => {
  afterEach(() => { vi.resetModules(); });

  const load = async () => {
    vi.stubGlobal("window", {});
    vi.stubGlobal("location", { hash: "", pathname: "/", search: "" });
    vi.stubGlobal("sessionStorage", { getItem: () => null, setItem: () => undefined });
    const { A, rev } = await import("./live");
    const { refresh, PROJECTS } = await import("./data");
    A.projects = [{ id: "p", name: "项目", path: "/p", boss: "a", at: 1, memo: [], keep: false, spend: {} }];
    const talk: Talk = {
      id: "t", project: "p", title: "", mode: "split", boss: "a", model: "m", effort: "medium", perm: "ask",
      state: "done", at: 1, touched: 2, marks: [], rounds: [], tokens: {}, used: 100_000, cap: 200_000,
      ses: [{ id: "s", who: "b", n: 1, model: "m", effort: "medium", used: 85_000, cap: 170_000, at: 1 }],
      jobs: [{ id: "j", ses: "s", who: "b", lane: "", title: "", state: "done", task: "", steps: 0, files: [],
        from: 1, to: 2, tokens: { in: 0, read: 0, write: 0, out: 0 } }],
    };
    return (used: number, cap = talk.cap, full = 85) => {
      A.settings.full = full;
      A.talks = [{ ...talk, used, cap }];
      rev.n++;
      refresh();
      return PROJECTS[0]!.talks[0]!;
    };
  };

  it("旧设置只参与子会话复用线的换算", async () => {
    const show = await load();
    for (const [full, expected] of [[85, 43], [60, 30], [100, 50]]) {
      const talk = show(100_000, 200_000, full);
      expect(talk.ctx).toBe(50);
      expect(talk.subs[0]!.ctx).toBe(expected);
    }
  });

  it("同一主对话压缩后按新读数回落，显示整数百分比", async () => {
    const show = await load();
    expect(show(190_000).ctx).toBe(95);
    expect(show(31_000).ctx).toBe(16);
  });

  it("大窗口按实际容量计算，不套用子会话的 20 万上限", async () => {
    const show = await load();
    expect(show(250_000, 1_000_000).ctx).toBe(25);
  });

  it("无效读数沿用空进度，超窗只限制显示值", async () => {
    const show = await load();
    for (const [used, cap] of [[0, 100], [-1, 100], [NaN, 100], [Infinity, 100], [50, 0], [50, -1], [50, NaN], [50, Infinity]]) {
      expect(show(used, cap).ctx).toBe(0);
    }
    expect(show(200_000).ctx).toBe(100);
    const over = show(200_006);
    expect(over.ctx).toBe(100);
    expect(over.raw.used).toBe(200_006);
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
