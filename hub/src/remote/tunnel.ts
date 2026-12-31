import { accessSync, constants, statSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { createInterface } from "node:readline";
import { Interactive } from "./latency";
import { hire, killTree, plainEnv } from "../own";

export function findTunnel(home = process.env.SHARK_HOME, includeSystem = true) {
  const system = includeSystem ? ["/opt/homebrew/bin", "/usr/local/bin"] : [];
  for (const dir of [...(process.env.PATH ?? "").split(":"), ...system, home ? join(home, "bin") : ""]) {
    if (!dir) continue;
    if (!isAbsolute(dir)) continue;
    const path = join(dir, "cloudflared");
    try {
      accessSync(path, constants.X_OK);
      if (statSync(path).isFile()) return path;
    } catch {
      /* 继续找 */
    }
  }
}

export function tunnel(bin: string, port: number, failed: () => void, log: (s: string) => void) {
  const child = hire(bin, ["tunnel", "--config", "/dev/null", "--no-autoupdate", "--url", "http://127.0.0.1:" + port], { env: plainEnv(), stdio: ["ignore", "pipe", "pipe"] });
  let done = false;
  let finish: (url?: string) => void;
  const url = new Promise<string | undefined>((resolve) => {
    finish = resolve;
  });
  const timer = setTimeout(fail, 30000);
  function stop() {
    if (done) return;
    done = true;
    clearTimeout(timer);
    killTree(child);
    finish();
  }
  function fail() {
    if (done) return;
    stop();
    failed();
  }
  child.once("error", fail).once("exit", fail);
  for (const input of [child.stdout, child.stderr]) {
    createInterface({ input }).on("line", (line) => {
      const match = line.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com(?=\s|$|\/)/);
      if (match) {
        clearTimeout(timer);
        finish(match[0]);
      }
    });
  }
  return { url, stop, priority: new Interactive(log, child) };
}
