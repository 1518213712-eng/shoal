import { existsSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Push } from "../../../product/contract";
import type { Pool } from "../pool/pool";
import type { Remote } from "../remote/remote";
import type { powerService } from "../power/service";
import { clipPeer } from "../carry/auto";
import { Notify, type Notice } from "./index";

const minutes = { ask: 120, done: 720, cut: 720, quota: 360, battery: 30 };

export function reminders(dir: string, pool: Pool, remote: Pick<Remote, "devices" | "note" | "peer" | "onPeer">, power: () => ReturnType<typeof powerService> | undefined) {
  const marker = join(dir, "notify-battery");
  let warned = existsSync(marker);
  const front = () => {
    const who = remote.peer();
    return who?.device && who.state === "front" ? [who.device] : [];
  };
  const notify = new Notify({
    dir, subject: "https://github.com/1518213712-eng/shoal", devices: () => remote.devices(),
    note: (device, note) => remote.note(device, note),
    current: e => ({
      ...power()?.info(), working: !!pool.busy(), foreground: front(),
      active: e.kind === "ask" ? pool.asks.some(a => a.id === e.id && a.talk === e.talk) :
        !e.talk || pool.store.talks.has(e.talk),
    }),
  });
  remote.onPeer(who => { clipPeer(dir, who); notify.peer(who); });
  function emit(kind: Notice["kind"], id: string, at: number, talk?: string, question = false) {
    notify.emit({ kind, id, talk, ...(question ? {question:true} : {}), title: talk ? pool.store.talks.get(talk)?.talk.title : undefined, at, expires: at + minutes[kind] * 60000 });
  }
  function battery() {
    const data = power()?.info();
    if (data?.plugged && warned) {
      warned = false;
      try { rmSync(marker, { force: true }); } catch { /* 通知记录写不进去也不能中断工作 */ }
    } else if (!warned && data?.lowBattery && pool.busy()) {
      warned = true;
      const now = Date.now();
      try { writeFileSync(marker, "", { mode: 0o600 }); } catch { /* 本次运行仍然去重 */ }
      emit("battery", String(now), now);
    }
  }
  return {
    notify, battery,
    quota(talk: string, job?: string) {
      const now = Date.now();
      emit("quota", (job ?? talk) + ":" + now, now, talk);
    },
    push(p: Push) {
      if (p.t === "set" && p.asks) for (const a of p.asks) emit("ask", a.id, a.at, a.talk, a.kind === "choice");
      if (p.t === "item" && pool.store.talks.has(p.thread)) {
        const i = p.item;
        if (i.t === "end" || i.t === "cut" && !i.done) emit(i.t === "end" ? "done" : "cut", i.id, i.at, p.thread);
      }
      if (p.t === "talk") battery();
    },
  };
}
