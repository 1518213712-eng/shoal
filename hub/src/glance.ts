import fs from "node:fs";
import path from "node:path";
import type { Ask, Project, Push, Talk } from "../../product/contract";
import type { GlanceReply, GlanceRequest } from "../../product/shell";
import { t } from "../../product/i18n";
import { language } from "./language";
import { hire, killTree } from "./own";

type Source = {
  store: { base: { projects: Project[] }; talks: ReadonlyMap<string, { talk: Talk }> };
  asks: Ask[];
};

// 与手机一样按对话计数。只记活动编号，不持有快照、任务或正文。
export function counts(source: Source) {
  const active = new Map<string, "work" | "ask">();
  let visible = new Set<string>(), waiting = new Set<string>(), ask = 0;
  function update(id: string) {
    const k = source.store.talks.get(id)?.talk;
    const state = !k || k.gone || !visible.has(k.project) ? undefined :
      waiting.has(id) ? "ask" : !k.quotaWait && k.state !== "done" ? "work" : undefined;
    const old = active.get(id);
    if (old === state) return;
    if (old === "ask") ask--;
    if (state === "ask") ask++;
    if (state) active.set(id, state);
    else active.delete(id);
  }
  function reset() {
    visible = new Set(source.store.base.projects.filter(p => !p.quiet).map(p => p.id));
    waiting = new Set(source.asks.map(a => a.talk));
    active.clear();
    ask = 0;
    for (const id of source.store.talks.keys()) update(id);
  }
  reset();
  return {
    get: () => ({ work: active.size - ask, ask }),
    change(p: Push) {
      if (p.t === "talk") update(p.talk.id);
      else if (p.t === "talk-gone" || p.t === "talk-part") update(p.id);
      else if (p.t === "set" && p.asks) {
        const old = waiting;
        waiting = new Set(source.asks.map(a => a.talk));
        for (const id of old) if (!waiting.has(id)) update(id);
        for (const id of waiting) if (!old.has(id)) update(id);
      } else if (p.t === "hello" || p.t === "project-gone" ||
        (p.t === "project" && visible.has(p.project.id) === !!p.project.quiet)) reset();
      else return false;
      return true;
    },
  };
}

function labels(lang: GlanceRequest["lang"]) {
  return language.run(lang, () => ({
    brand: t("群游"), work: t("正在做"), ask: t("等你处理"), idle: t("空闲"), open: t("打开群游"),
    pending: t("查看待确认"), new: t("新对话"), remove: t("移除小组件"),
  }));
}

export function launch(root: string, dir: string) {
  const bin = path.join(root, "native/glance/dist/sp-glance");
  fs.accessSync(bin, fs.constants.X_OK);
  const child = hire(bin, [], { env: { SHARK_HOME: dir }, stdio: ["pipe", "pipe", "ignore"] });
  return { child, kill: () => killTree(child) };
}

export function glance(source: Source, watchers: Set<(p: Push) => void>, start: () => ReturnType<typeof launch>,
                       tell: (m: GlanceReply) => void) {
  let seq = 0, wanted: GlanceRequest | undefined;
  let current: { stop(): void; refresh(): void } | undefined;
  function disable(action?: "remove") {
    // 先取消启动意图，停止助手时即使同步收到 close，也不会再启动一次。
    const id = seq;
    wanted = undefined;
    current?.stop();
    tell({ t: "glance", seq: id, enabled: false, ...(action ? { action } : {}) });
  }
  function begin() {
    if (current || !wanted) return;
    let proc: ReturnType<typeof launch>;
    try { proc = start(); } catch { return disable(); }
    const { child } = proc;
    const count = counts(source);
    let stopped = false, spawned = false, ready = false, blocked = false, last = "", line = "", discard = false;
    // 只有助手首次显示后的回执能结束等待。启动、刷新快照和收到其他输出都不延长时限。
    const timeout = setTimeout(fail, 5000);
    function refresh() {
      if (!spawned || stopped || !wanted || blocked) return;
      const { lang, dark } = wanted;
      const { work, ask } = count.get();
      const key = [work, ask, lang, dark].join("/");
      if (key === last) return;
      last = key;
      try {
        blocked = !child.stdin.write(JSON.stringify({ work, ask, lang, dark, labels: labels(lang) }) + "\n");
      } catch { fail(); }
    }
    const watch = (p: Push) => { if (count.change(p)) refresh(); };
    function stop() {
      if (stopped) return;
      stopped = true;
      clearTimeout(timeout);
      watchers.delete(watch);
      child.off("spawn", spawnedChild);
      child.off("exit", fail);
      child.stdout.off("data", read);
      child.stdout.off("end", fail);
      child.stdout.off("close", fail);
      child.stdin.off("close", fail);
      child.stdin.off("drain", drain);
      try { child.stdin.end(); } catch { /* 管道已断，仍要收掉助手。 */ }
      proc.kill();
    }
    function fail() { if (!stopped) disable(); }
    function drain() { blocked = false; refresh(); }
    function read(raw: string) {
      // 输出协议只有短命令。异常长行丢到换行处，不能把后缀当作下一条指令。
      for (const c of raw) {
        if (stopped) return;
        if (c !== "\n") {
          if (line.length >= 128) discard = true;
          else line += c;
          continue;
        }
        const input = discard ? "" : line;
        line = "";
        discard = false;
        if (!spawned) continue;
        // 只认单字段行，避免 JSON.parse 把重复键覆盖成有效回执。
        if (!ready) {
          if (!/^[ \t\r]*\{[ \t\r]*"ready"[ \t\r]*:[ \t\r]*true[ \t\r]*\}[ \t\r]*$/.test(input)) continue;
          ready = true;
          clearTimeout(timeout);
          tell({ t: "glance", seq, enabled: true });
          continue;
        }
        const action = /^[ \t\r]*\{[ \t\r]*"action"[ \t\r]*:[ \t\r]*"([a-z]+)"[ \t\r]*\}[ \t\r]*$/.exec(input)?.[1];
        if (action === "remove") return disable(action);
        if (action === "open" || action === "pending" || action === "new") {
          tell({ t: "glance", seq, enabled: true, action });
        }
      }
    }
    function spawnedChild() {
      if (stopped) return;
      if (line) discard = true;
      spawned = true;
      refresh();
    }
    current = { stop, refresh };
    watchers.add(watch);
    child.stdin.on("error", fail).on("drain", drain).once("close", fail);
    child.stdout.setEncoding("utf8").on("data", read).on("error", fail).once("end", fail).once("close", fail);
    child.on("error", fail).once("spawn", spawnedChild).once("exit", fail);
    child.once("close", () => {
      fail();
      child.off("error", fail);
      child.stdin.off("error", fail);
      child.stdout.off("error", fail);
      current = undefined;
      // 快速关开也等旧进程真正退出；异常退出不会自己重试。
      begin();
    });
  }
  return {
    request(m: GlanceRequest) {
      if (!Number.isSafeInteger(m.seq) || m.seq < seq || typeof m.enabled !== "boolean" ||
          typeof m.dark !== "boolean" || (m.lang !== "zh" && m.lang !== "en")) return;
      if (m.seq === seq && (!wanted || !m.enabled)) return;
      const replacing = m.seq !== seq;
      seq = m.seq;
      wanted = m.enabled ? m : undefined;
      if (replacing) current?.stop();
      if (!wanted) return;
      if (current) current.refresh();
      else begin();
    },
    disconnect() {
      wanted = undefined;
      seq = 0;
      current?.stop();
    },
  };
}
