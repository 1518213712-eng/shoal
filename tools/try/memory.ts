// SHARK_HOME=$(mktemp -d) node --expose-gc --import tsx tools/try/memory.ts
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Pool, type Members } from "../../hub/src/pool/pool";
import { Finder } from "../../hub/src/pool/find";
import type { Saved } from "../../hub/src/pool/store";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pool-memory-"));
const count = 200,
  mib = 1024 * 1024;
function seed() {
  fs.mkdirSync(path.join(dir, "threads"));
  fs.mkdirSync(path.join(dir, "talks"));
  const project = { id: "p", path: dir, name: "test", at: 1, memo: [], spend: {}, boss: "boss" };
  fs.writeFileSync(path.join(dir, "state.json"), JSON.stringify({ projects: [project] }));
  for (let at = 1; at <= count; at++) {
    const id = "t-" + at;
    const saved: Saved = {
      talk: {
        id,
        at,
        project: "p",
        title: id,
        mode: "solo",
        boss: "boss",
        model: "model",
        effort: "medium",
        perm: "ask",
        state: "done",
        touched: at,
        ses: [],
        jobs: [],
        marks: [],
        rounds: [{ from: at, to: at }],
        used: 0,
        cap: 1000,
        tokens: {},
      },
      back: { ses: {}, queue: [], inbox: [], round: 0 },
    };
    fs.writeFileSync(path.join(dir, "talks", id + ".json"), JSON.stringify(saved));
    const kb = 32 + Math.round(((at - 1) * (3072 - 32)) / (count - 1));
    const items = [
      { t: "me", at, id: "a", text: id },
      { t: "say", at, id: "b", text: "x".repeat(kb * 1024) },
    ];
    fs.writeFileSync(path.join(dir, "threads", id + ".json"), JSON.stringify(items));
  }
}
function measure(stage: string) {
  if (!global.gc) throw Error("run with node --expose-gc --import tsx");
  global.gc();
  const { heapUsed, rss } = process.memoryUsage();
  console.log(stage, { heapMiB: +(heapUsed / mib).toFixed(3), rssMiB: +(rss / mib).toFixed(2) });
}
async function main() {
  seed();
  measure("empty");
  const start = performance.now();
  const pool = new Pool({
    dir,
    env: { HOME: dir, SHARK_HOME: dir },
    accounts: { members: () => [] } as unknown as Members,
    start() {
      throw Error("unexpected run");
    },
    push() {},
  });
  try {
    console.log("startup ms", (performance.now() - start).toFixed(2), "talks", pool.store.talks.size);
    measure("startup");
    for (const id of pool.store.talks.keys()) {
      if (pool.store.thread(id).length !== 2) throw Error("missing thread");
    }
    measure("opened");
    // 界面没有关闭正文的 RPC，停止访问后等缓存到期。
    await new Promise((resolve) => setTimeout(resolve, 12000));
    measure("idle");
    const finder = new Finder(pool.store);
    const result = await finder.find("missing");
    console.log("searched", result.talks);
    measure("search");
  } finally {
    pool.shut(false);
  }
}
main().finally(() => fs.rmSync(dir, { recursive: true, force: true }));
