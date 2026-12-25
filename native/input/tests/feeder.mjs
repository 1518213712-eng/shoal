import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** 编好的假助手放在 dist 里，源码没变就不重编。 */
export function feeder() {
  const at = fileURLToPath(new URL("../", import.meta.url)), out = at + "dist/feed", from = ["Frames.swift", "tests/feed.swift"].map(f => at + f);
  if (existsSync(out) && from.every(f => statSync(f).mtimeMs < statSync(out).mtimeMs)) return out;
  const tmp = mkdtempSync(path.join(os.tmpdir(), "feed-"));
  try {
    writeFileSync(tmp + "/main.swift", readFileSync(from[1]));
    mkdirSync(at + "dist", { recursive: true });
    execFileSync("swiftc", ["-O", "-j", "1", "-module-cache-path", path.join(os.tmpdir(), "sp-swift-cache"), tmp + "/main.swift", from[0], "-o", out], { stdio: "inherit" });
  } finally { rmSync(tmp, { recursive: true, force: true }); }
  return out;
}
