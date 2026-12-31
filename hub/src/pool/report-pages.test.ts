import { expect, it } from "vitest";
import { tool } from "./parts/tools";
import type { PoolState } from "./parts/state";
import type { Saved } from "./store";

function fixture(text?: string) {
  const saved = { talk: { project: "p", jobs: [
    { ses: "s", from: 2, to: 4, state: "done", result: "摘要" },
  ] } } as Saved;
  const ctx = {
    live: new WeakMap(),
    store: {
      project: () => ({ id: "p" }),
      thread: (ses: string) => ses === "s" ? [
        { t: "say", at: 1, text: "前一任务" },
        ...(text === undefined ? [] : [{ t: "say", at: 3, text }]),
        { t: "say", at: 4, by: "other", text: "其他成员" },
        { t: "say", at: 5, text: "后一任务" },
      ] : [],
    },
  } as unknown as PoolState;
  const read = (offset?: unknown) =>
    tool(ctx, saved, "report", { job: "j1", offset }, { who: "lead", model: "fixture" });
  return { read, saved, ctx };
}

it("短报告、整页与缺正文时的摘要保持原样", async () => {
  for (const text of ["", "通过\n\n明细\n", "字".repeat(3998) + "🚀"]) {
    expect(await fixture(text).read()).toBe(text);
  }
  expect(await fixture().read()).toBe("摘要");
});

it("按提示续取超过旧上限的报告，跨页不拆代理对", async () => {
  const text = "甲".repeat(3999) + "🚀" + "中🚀".repeat(5000) + "尾部";
  const { read } = fixture(text);
  let full = "";
  for (;;) {
    const page = await read(full.length);
    const next = /\n\[Next: .*offset (\d+) of (\d+)\.\]$/.exec(page);
    if (!next) {
      expect(page.length).toBeLessThanOrEqual(4000);
      full += page;
      break;
    }
    expect(next.index).toBeGreaterThanOrEqual(3999);
    expect(next.index).toBeLessThanOrEqual(4000);
    const body = page.slice(0, next.index);
    expect(body).not.toMatch(/[\ud800-\udbff]$/);
    full += body;
    expect(Number(next[1])).toBe(full.length);
    expect(Number(next[2])).toBe(text.length);
  }
  expect(full).toBe(text);
  expect(await read(text.length - 2)).toBe("尾部");
});

it("拒绝越界、非整数、类型转换和代理对内部的偏移", async () => {
  const { read } = fixture("🚀a");
  for (const offset of [1, -1, 4, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, "0", null, false, []])
    await expect(read(offset)).rejects.toThrow("Invalid report offset");
  expect(await read(2)).toBe("a");
  expect(await read(3)).toBe("");
});

it("每页都复查本对话任务和停止状态", async () => {
  const { ctx, saved, read } = fixture("甲".repeat(5000));
  expect(await read()).toContain("offset 4000");
  ctx.closing = true;
  await expect(read(4000)).rejects.toThrow("stopped");
  ctx.closing = false;
  saved.talk.jobs.length = 0;
  await expect(read(4000)).rejects.toThrow("No such job");
});
