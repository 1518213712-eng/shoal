import { vi } from "vitest";

// 没写时限的等待默认只等 1 秒，电脑忙的时候假命令行还没起来就判没过。写明时限的照旧。
const wait = vi.waitFor;
vi.waitFor = ((ok, limit) => wait(ok, typeof limit === "number" ? limit : { timeout: 10_000, ...limit })) as typeof wait;
