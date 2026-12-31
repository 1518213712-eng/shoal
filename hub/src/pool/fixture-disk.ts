// 调度测试把时钟推进几分钟时，真实 IPC 还没机会返回。用测试自己的临时目录和同一时钟。
import fs from "node:fs";
import { beforeEach, vi } from "vitest";
import { disks } from "../disk";

beforeEach(() => {
  const mock = vi.spyOn(disks, "inspect").mockImplementation(async paths => new Map(paths.map(file => {
    try {
      const real = fs.realpathSync.native(file), s = fs.statSync(real);
      return [file, { real, dir: s.isDirectory(), file: s.isFile(), size: s.size, mtimeMs: s.mtimeMs, ino: s.ino, dev: s.dev }];
    } catch { return [file, null]; }
  })));
  return () => mock.mockRestore();
});
