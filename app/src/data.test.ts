import { afterEach, describe, expect, it, vi } from "vitest";
import type { Job } from "../../product/contract";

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
