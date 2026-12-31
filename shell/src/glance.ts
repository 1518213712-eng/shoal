import fs from "node:fs";
import path from "node:path";
import type { GlanceAction, GlanceReply, GlanceRequest } from "../../product/shell";

type Look = Pick<GlanceRequest, "dark" | "lang">;
type Send = (m: GlanceRequest) => void;

export function glanceMenu(dir: string, changed: () => void, focus: () => void, warn: () => void) {
  const at = path.join(dir, "glance-enabled");
  let wanted = fs.existsSync(at), checked = false, seq = 0;
  let send: Send | undefined, look: Look | undefined, pending: GlanceAction | undefined;
  function save(on: boolean) {
    try {
      if (on) fs.writeFileSync(at, "", { mode: 0o600, flag: "wx" });
      else fs.rmSync(at, { force: true });
    } catch (e) {
      if (!on || (e as NodeJS.ErrnoException).code !== "EEXIST") warn();
    }
  }
  function request() {
    if (look) send?.({ t: "glance", seq, enabled: wanted, ...look });
  }
  return {
    get checked() { return checked; },
    get available() { return !!send; },
    attach(fn: Send, initial: Look) {
      if (send) return;
      send = fn;
      look = initial;
      checked = false;
      seq++;
      if (wanted) request();
      changed();
    },
    detach() {
      if (send && wanted && look) send({ t: "glance", seq: ++seq, enabled: false, ...look });
      send = undefined;
      checked = false;
      pending = undefined;
      changed();
    },
    toggle() {
      if (!send) return;
      seq++;
      wanted = !wanted;
      if (!wanted) {
        pending = undefined;
        checked = false;
        save(false);
      }
      request();
      changed();
    },
    style(next: Look) {
      if (next.dark === look?.dark && next.lang === look.lang) return;
      look = next;
      if (wanted) request();
    },
    receive(m: GlanceReply) {
      if (!send || !wanted || m?.t !== "glance" || seq !== m.seq || typeof m.enabled !== "boolean" ||
          Object.keys(m).some(k => k !== "t" && k !== "seq" && k !== "enabled" && k !== "action")) return;
      // 点击和就绪回执走同一条 IPC。只有独立的开启回执才能勾选并记住选择。
      if (!checked && m.action !== undefined) return;
      if (!m.enabled) {
        if (m.action !== undefined && m.action !== "remove") return;
        wanted = checked = false;
        pending = undefined;
        save(false);
        changed();
        return;
      }
      if (!checked) {
        checked = true;
        save(true);
        changed();
        return;
      }
      if (m.action === "open" || m.action === "pending" || m.action === "new") {
        pending = m.action;
        focus();
      }
    },
    // 只有本地主窗口在拿到快照后才能取走，加载期间多次点击以最后一次为准。
    take() {
      const action = pending;
      pending = undefined;
      return action;
    },
  };
}
