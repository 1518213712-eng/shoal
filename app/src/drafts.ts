export interface DraftValue {
  text: string;
  files: string[];
  route?: unknown;
}

type StoredDraft = DraftValue & { updatedAt: number };

export interface DraftStorage {
  get(key: string): DraftValue | undefined;
  set(key: string, value: DraftValue): void;
  delete(key: string): void;
  removeProject(project: string): void;
  removeConversation(project: string, talk: string): void;
  entries(): [string, DraftValue][];
}

const STORAGE_KEY = "shark-drafts-v1";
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
});

export function makeDraftStorage(storage: Storage | undefined = storageOf()): DraftStorage {
  const drafts = new Map<string, StoredDraft>();
  const read = () => {
    if (!storage) return;
    try {
      const raw = JSON.parse(storage.getItem(STORAGE_KEY) ?? "{}");
      if (!raw || typeof raw !== "object") return;
      for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
        if (!value || typeof value !== "object") continue;
        const v = value as Partial<StoredDraft>;
        if (typeof v.updatedAt !== "number") continue;
        drafts.set(key, { ...clean({ text: typeof v.text === "string" ? v.text : "", files: Array.isArray(v.files) ? v.files : [], route: v.route }), updatedAt: v.updatedAt });
      }
    } catch { /* 本地存储损坏时继续使用空的内存副本。 */ }
  };
  const write = () => {
    if (!storage) return;
    try {
      const ordered = [...drafts.entries()].sort((a, b) => b[1].updatedAt - a[1].updatedAt).slice(0, MAX_DRAFTS);
      drafts.clear();
      for (const [key, value] of ordered) drafts.set(key, value);
      const value = Object.fromEntries(drafts);
      const json = JSON.stringify(value);
      if (json.length > MAX_BYTES) {
        const keep = [...drafts.entries()];
        while (keep.length && JSON.stringify(Object.fromEntries(keep)).length > MAX_BYTES) keep.pop();
        drafts.clear();
        for (const entry of keep) drafts.set(...entry);
      }
      storage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(drafts)));
    } catch { /* 存储失败不应阻止输入、发送或切换对话。 */ }
  };
  read();
  return {
    get(key) {
      const value = drafts.get(key);
      if (!value) return undefined;
      value.updatedAt = Date.now();
      return { text: value.text, files: [...value.files], route: value.route };
    },
    set(key, value) {
      if (!key) return;
      drafts.set(key, { ...clean(value), updatedAt: Date.now() });
      write();
    },
    delete(key) {
      if (drafts.delete(key)) write();
    },
    removeProject(project) {
      let changed = false;
      for (const key of drafts.keys()) if (key === project || key.startsWith(project + "/")) { drafts.delete(key); changed = true; }
      if (changed) write();
    },
    removeConversation(project, talk) {
      const prefix = project + "/" + talk;
      let changed = false;
      for (const key of drafts.keys()) if (key === prefix || key.startsWith(prefix + "/")) { drafts.delete(key); changed = true; }
      if (changed) write();
    },
    entries() { return [...drafts.entries()].map(([key, value]) => [key, { text: value.text, files: [...value.files], route: value.route }] as [string, DraftValue]); },
  };
}

export const draftLimits = { maxDrafts: MAX_DRAFTS, maxText: MAX_TEXT, maxFiles: MAX_FILES, maxBytes: MAX_BYTES };
