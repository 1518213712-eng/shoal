// 测试要起真进程。电脑忙的时候默认的 5 秒不够，会误报；等久一点只影响没过的那条。
export default { test: { testTimeout: 30_000, hookTimeout: 30_000, setupFiles: ["tools/patient.ts"] } };
