import { describe, expect, it } from "vitest";
import { makeDraftStorage } from "./drafts";

const fakeStorage = () => {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
    clear: () => values.clear(),
    key: (index: number) => [...values.keys()][index] ?? null,
    get length() { return values.size; },
  } as Storage;
};

describe("本地草稿存储", () => {
  it("重建存储后保留文字、附件和去向", () => {
    const storage = fakeStorage();
    const first = makeDraftStorage(storage);
    first.set("p1/t1", { text: "继续处理", files: ["/tmp/a.md"], route: { who: "codex", to: "same" } });
    const second = makeDraftStorage(storage);
    expect(second.get("p1/t1")).toEqual({ text: "继续处理", files: ["/tmp/a.md"], route: { who: "codex", to: "same" } });
  });

  it("按项目和对话清理，不影响其他项目", () => {
    const store = makeDraftStorage(fakeStorage());
    store.set("p1/t1", { text: "a", files: [] });
    store.set("p1/t2", { text: "b", files: [] });
    store.set("p2/t1", { text: "c", files: [] });
    store.removeConversation("p1", "t1");
    expect(store.get("p1/t1")).toBeUndefined();
    expect(store.get("p1/t2")?.text).toBe("b");
    store.removeProject("p1");
    expect(store.get("p1/t2")).toBeUndefined();
    expect(store.get("p2/t1")?.text).toBe("c");
  });

  it("存储异常时仍可在内存中读写", () => {
    const broken = { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("blocked"); } } as unknown as Storage;
    const store = makeDraftStorage(broken);
    store.set("p/t", { text: "仍能输入", files: [] });
    expect(store.get("p/t")?.text).toBe("仍能输入");
  });
});

it("跨窗分存", () => {
  const storage = fakeStorage();
  const a = makeDraftStorage(storage), b = makeDraftStorage(storage);
  a.set("p/a", { text: "1", files: [] });
  b.set("p/b", { text: "2", files: [] });
  expect(makeDraftStorage(storage).entries()).toHaveLength(2);
  expect(a.get("p/b")?.text).toBe("2");
  expect(b.get("p/a")?.text).toBe("1");
  a.removeProject("p");
  expect(b.entries()).toEqual([]);
});
it("迁移旧表后删除不会复活", () => {
  const storage = fakeStorage();
  storage.setItem("shark-drafts-v1", JSON.stringify({ "p/a": { text: "1", files: ["a"], updatedAt: 1 } }));
  const store = makeDraftStorage(storage);
  expect(store.get("p/a")).toMatchObject({ text: "1", files: ["a"] });
  store.delete("p/a");
  expect(makeDraftStorage(storage).get("p/a")).toBeUndefined();
});
it("旧表部分迁移后只重试未迁移且未删除的草稿", () => {
  const storage = fakeStorage(), write = storage.setItem;
  const old = { text: "1", files: [], updatedAt: 1 };
  storage.setItem("shark-drafts-v1", JSON.stringify({ "p/a": old, "p/b": old, "p/c": old }));
  storage.setItem = (key, value) => {
    if (/\/[bc]$/.test(key)) throw Error("quota");
    write(key, value);
  };
  const store = makeDraftStorage(storage);
  store.delete("p/a");
  store.delete("p/c");
  storage.setItem = write;
  expect(makeDraftStorage(storage).entries().map(([key]) => key)).toEqual(["p/b"]);
  expect(storage.getItem("shark-drafts-v1")).toBeNull();
});

it("两窗轮写时每次只淘汰全局最旧的一条", () => {
  const storage = fakeStorage(), a = makeDraftStorage(storage), b = makeDraftStorage(storage);
  for (let i = 0; i < 128; i++) {
    (i % 2 ? b : a).set("p/" + i, { text: String(i), files: [] });
    expect(storage.length).toBe(Math.min(64, i + 1));
    if (i >= 64) expect(a.get("p/" + (i - 64))).toBeUndefined();
    expect(b.get("p/" + i)?.text).toBe(String(i));
  }
});

it("重试时读不到磁盘原件就保留内存稿，恢复后仍按原版本核对回执", () => {
  const storage = fakeStorage(), store = makeDraftStorage(storage);
  const { getItem, setItem } = storage;
  store.set("p/a", { text: "1", files: [] });
  storage.setItem = () => { throw Error("quota"); };
  const version = store.set("p/a", { text: "2", files: [] });
  storage.setItem = setItem;
  storage.getItem = () => { throw Error("busy"); };
  store.retry();
  storage.getItem = getItem;
  expect(makeDraftStorage(storage).get("p/a")?.text).toBe("1");
  expect(store.unsaved()).toBe(true);
  store.retry();
  expect(store.snapshot("p/a")?.version).toBe(version);
  expect(makeDraftStorage(storage).get("p/a")?.text).toBe("2");
  expect(store.unsaved()).toBe(false);
});

it("删稿重试仍遇异常不写回原稿，也不删另一窗口的新稿", () => {
  const storage = fakeStorage(), store = makeDraftStorage(storage), remove = storage.removeItem;
  store.set("p/a", { text: "1", files: [] });
  storage.removeItem = () => { throw Error("busy"); };
  store.delete("p/a");
  store.retry();
  expect(store.get("p/a")).toBeUndefined();
  storage.removeItem = remove;
  makeDraftStorage(storage).set("p/a", { text: "2", files: [] });
  store.retry();
  expect(makeDraftStorage(storage).get("p/a")?.text).toBe("2");
});
