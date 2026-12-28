import { validSendId } from "../../product/contract";

export interface DraftValue {
  retry?: { sid: string; recipient: string };
  text: string;
  files: string[];
  route?: unknown;
}

type StoredDraft = DraftValue & { updatedAt: number };

export interface DraftStorage {
  get(key: string): DraftValue | undefined;
  snapshot(key: string): (StoredDraft & { version: symbol }) | undefined;
  set(key: string, value: DraftValue): symbol;
  unsaved(key?: string): boolean;
  retry(): void;
  delete(key: string, version?: symbol): void;
  removeProject(project: string): void;
  removeConversation(project: string, talk: string): void;
  entries(): [string, DraftValue][];
}

const STORAGE_KEY = "shark-drafts-v1";
export const draftPrefix = "shark-drafts-v2:";
const MAX_DRAFTS = 64;
const MAX_TEXT = 100_000;
const MAX_FILES = 24;
const MAX_FILE = 2_048;
const MAX_BYTES = 1_500_000;

const storageOf = (): Storage | undefined => {
  try { return globalThis.localStorage; } catch { return undefined; }
};

const clean = (value: DraftValue): DraftValue => ({
  text: typeof value.text === "string" ? value.text.slice(0, MAX_TEXT) : "",
  files: Array.isArray(value.files) ? [...new Set(value.files.filter((x): x is string => typeof x === "string").map(x => x.slice(0, MAX_FILE)))].slice(0, MAX_FILES) : [],
  route: value.route,
  ...(value.retry && validSendId(value.retry.sid) && typeof value.retry.recipient === "string" ? { retry: value.retry } : {}),
});

export function makeDraftStorage(storage: Storage | undefined = storageOf()): DraftStorage {
  // 同一毫秒内另一窗口可能写出相同时间戳，回执只认本窗口读到的那一版。
  type Entry = { value: StoredDraft; version: symbol; size: number; raw: string | null };
  const cache = new Map<string, Entry>();
  // 写满时记住当时的磁盘副本，另一窗口写入后就不再用本地改动遮住它。
  const local = new Map<string, string | null>();
  let latest = 0;
  const read = (key: string) => {
    if (storage) try {
      const raw = storage.getItem(draftPrefix + key);
      if (local.has(key) && local.get(key) !== raw) local.delete(key);
      if (!local.has(key) && cache.get(key)?.raw !== raw) {
        cache.delete(key);
        if (raw) {
          const value = JSON.parse(raw);
          if (typeof value?.updatedAt !== "number") return;
          latest = Math.max(latest, value.updatedAt);
          cache.set(key, { value: { ...clean(value), updatedAt: value.updatedAt }, version: Symbol(), raw, size: raw.length + key.length });
        }
      }
    } catch { /* 存储被禁用时沿用内存副本。 */ }
    return cache.get(key);
  };
  const keys = () => {
    const all = new Set(cache.keys());
    if (storage) try {
      const length = storage.length;
      for (let i = 0; i < length; i++) {
        const key = storage.key(i);
        if (key?.startsWith(draftPrefix)) all.add(key.slice(draftPrefix.length));
      }
    } catch { /* 只读内存里的草稿。 */ }
    return all;
  };
  // 旧表只留下还需重试的条目，删除未迁完的草稿时也要同步缩小旧表。
  const retire = (key: string) => {
    if (!storage) return;
    try {
      const raw = storage.getItem(STORAGE_KEY);
      if (!raw) return;
      const old = JSON.parse(raw);
      if (!Object.hasOwn(old, key)) return;
      delete old[key];
      if (Object.keys(old).length) storage.setItem(STORAGE_KEY, JSON.stringify(old));
      else storage.removeItem(STORAGE_KEY);
    } catch { /* 旧表损坏不影响按对话读写。 */ }
  };
  const remove = (key: string, version?: symbol) => {
    const entry = read(key);
    if (version && entry?.version !== version) return;
    cache.delete(key);
    local.delete(key);
    retire(key);
    // 发送的是内存里的新版时，也要清掉它在磁盘上的旧稿。read 已核对过另一窗口的改动。
    try { storage?.removeItem(draftPrefix + key); }
    catch { local.set(key, entry?.raw ?? null); }
  };
  const write = (key: string, value: StoredDraft, version = Symbol()) => {
    latest = Math.max(latest, value.updatedAt);
    try {
      const raw = JSON.stringify(value);
      storage?.setItem(draftPrefix + key, raw);
      cache.set(key, { value: storage ? JSON.parse(raw) : value, version, raw, size: raw.length + key.length });
      local.delete(key);
      retire(key);
    } catch {
      const raw = cache.get(key)?.raw ?? null;
      cache.set(key, { value, version, raw, size: value.text.length + key.length });
      local.set(key, raw);
    }
    return version;
  };
  const trim = (current?: string) => {
    let size = current ? cache.get(current)!.size : 0;
    const ordered = [...cache].filter(([key]) => key !== current).sort((a, b) => b[1].value.updatedAt - a[1].value.updatedAt);
    ordered.forEach(([key, entry], i) => {
      size += entry.size;
      if (i < MAX_DRAFTS - (current ? 1 : 0) && size <= MAX_BYTES) return;
      remove(key, entry.version);
    });
  };
  if (storage) try {
    for (const key of keys()) read(key);
    const raw = storage.getItem(STORAGE_KEY);
    if (raw) {
      for (const [key, old] of Object.entries(JSON.parse(raw) as Record<string, StoredDraft>)) {
        if (typeof old?.updatedAt === "number" && !read(key)) write(key, { ...clean(old), updatedAt: old.updatedAt });
        else retire(key);
      }
    }
    trim();
  } catch { /* 旧表损坏不影响按对话读写。 */ }

  const get = (key: string) => {
    const value = read(key)?.value;
    if (value) return clean(value);
  };
  const removeTree = (prefix: string) => {
    for (const key of keys()) if (key === prefix || key.startsWith(prefix + "/")) remove(key);
  };
  return {
    get,
    snapshot(key) {
      const entry = read(key);
      if (entry) return { ...entry.value, files: [...entry.value.files], version: entry.version };
    },
    set(key, value) {
      if (!key) return Symbol();
      // storage 事件可能还在排队，先核对全部键，保证同一毫秒内跨窗写入也按先后排序。
      for (const id of keys()) read(id);
      const updatedAt = Math.max(Date.now(), latest + 1);
      const version = write(key, { ...clean(value), updatedAt });
      trim(key);
      return version;
    },
    unsaved: key => key === undefined ? local.size > 0 : local.has(key),
    retry() {
      if (!storage) return;
      for (const [key, original] of local) {
        // 读不到原件也不能盲写。补存沿用原版本，等待中的发送回执才能清掉它。
        try {
          if (storage.getItem(draftPrefix + key) !== original) {
            read(key);
            continue;
          }
          const entry = cache.get(key);
          if (entry) write(key, entry.value, entry.version);
          else {
            storage.removeItem(draftPrefix + key);
            local.delete(key);
          }
        } catch { /* 等下一次再核对。 */ }
      }
    },
    delete: remove,
    removeProject: removeTree,
    removeConversation: (project, talk) => removeTree(project + "/" + talk),
    entries() {
      const result: [string, DraftValue][] = [];
      for (const key of keys()) {
        const value = get(key);
        if (value) result.push([key, value]);
      }
      return result;
    },
  };
}

export const draftLimits = { maxDrafts: MAX_DRAFTS, maxText: MAX_TEXT, maxFiles: MAX_FILES, maxBytes: MAX_BYTES };
