// 空键是默认表。每段对话单独排队，发话只等自己要用的那份分工。
interface Write {
  done: Promise<boolean>;
  error?: Error;
}
const writes = new Map<string, Write>();

let result = (_id: string, _error?: Error) => {};
export const onPlanWrite = (fn: typeof result) => { result = fn; };

export const writingPlan = (id = "") => writes.has(id);
export const writeError = (id = "") => writes.get(id)?.error;

export function writePlan(id: string, save: () => Promise<unknown>) {
  const prior = writes.get(id);
  const entry: Write = { done: Promise.resolve(true) };
  writes.set(id, entry);
  entry.done = (async () => {
    if (prior) await prior.done;
    // 排队时若又改了，最后一份已经包含前面的修改。
    if (writes.get(id) !== entry) return false;
    try {
      await save();
    } catch (error) {
      if (writes.get(id) === entry) {
        entry.error = error instanceof Error ? error : new Error(String(error));
        result(id, entry.error);
      }
      return false;
    }
    if (writes.get(id) !== entry) return false;
    writes.delete(id);
    result(id);
    return true;
  })();
  return entry.done;
}

// 两种提交都是局部更新，不能互相合并掉。发话前要等两种都落盘。
export const modelKey = (id: string) => "model/" + id;
export function pendingPlan(id = "") {
  if (!writes.has(id) && !(id && writes.has(modelKey(id)))) return;
  return (async () => {
    for (;;) {
      const entry = writes.get(id) ?? (id ? writes.get(modelKey(id)) : undefined);
      if (!entry) return;
      if (entry.error) throw entry.error;
      await entry.done;
    }
  })();
}
