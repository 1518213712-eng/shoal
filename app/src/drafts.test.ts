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
