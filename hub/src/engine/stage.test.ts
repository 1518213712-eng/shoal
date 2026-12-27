import fs from "node:fs";
import { transformSync } from "esbuild";
import { expect, it, vi } from "vitest";
import type { Run, RunOpts } from "./types";

it("首次引导输出中停止后不再发起工具调用", async () => {
  // 整个演示入口会监听端口，只取它的假引擎，固定在第一段输出时叫停。
  const src = fs.readFileSync("tools/try/stage.ts", "utf8");
  const js = transformSync(src.slice(src.indexOf("const start = (o: RunOpts)"), src.indexOf("\n};", src.indexOf("const start = (o: RunOpts)")) + 3), {loader:"ts"}).code;
  const start = new Function("wait", "demoText", "localize", js + "\nreturn start;")(
    () => Promise.resolve(), (s: string) => s, (v: unknown) => v
  ) as (opts: Partial<RunOpts>) => Run;
  const call = vi.fn(async () => "");
  const run = start({ tools: [{name:"dispatch", description:"", inputSchema:{}}], prompt:"ask me",
    on: { session() {}, text() { run.stop(); }, pause() {}, call } as unknown as RunOpts["on"] });
  expect(await run.done).toMatchObject({stopped:true});
  await new Promise(resolve => setImmediate(resolve));
  expect(call).not.toHaveBeenCalled();
});
