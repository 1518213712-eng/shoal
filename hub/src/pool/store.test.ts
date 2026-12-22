import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { Store, type Saved } from "./store";

const saved = (id: string): Saved => ({
  talk: {
    id, project: "p", title: "title", auto: true, seen: Date.now(), mode: "solo", boss: "boss", model: "model", effort: "medium", perm: "ask",
    state: "work", at: Date.now(), touched: Date.now(), ses: [], jobs: [], marks: [], rounds: [], used: 0, cap: 1000, tokens: {},
  },
  back: { ses: {}, queue: [], inbox: [], round: 0 },
} as Saved);

it("用户输入的会话和消息可在通知前同步落盘，流式写入仍可延迟合并", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "shark-store-"));
  try {
    let persistedAtNotify = false;
    const store = new Store(dir, (push) => {
      if (push.t === "item" && push.item.id === "i-input") {
        const file = path.join(dir, "threads", "t-input.json");
        persistedAtNotify = fs.existsSync(file) && JSON.parse(fs.readFileSync(file, "utf8"))[0]?.text === "hello";
      }
    });
    const s = saved("t-input");
    store.saveTalk(s, true, true);
    expect(JSON.parse(fs.readFileSync(path.join(dir, "talks", "t-input.json"), "utf8")).talk.id).toBe("t-input");

    store.item(s.talk.id, { id: "i-input", at: Date.now(), t: "me", text: "hello" }, true);
    const thread = path.join(dir, "threads", "t-input.json");
    expect(JSON.parse(fs.readFileSync(thread, "utf8"))[0].text).toBe("hello");
    expect(persistedAtNotify).toBe(true);

    store.item(s.talk.id, { id: "i-stream", at: Date.now(), t: "say", text: "partial", live: true });
    expect(JSON.parse(fs.readFileSync(thread, "utf8"))).toHaveLength(1);
    store.flush();
    expect(JSON.parse(fs.readFileSync(thread, "utf8"))).toHaveLength(2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
