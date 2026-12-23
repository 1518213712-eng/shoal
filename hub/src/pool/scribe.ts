// 把一轮里的事件记成一条线上的内容：一段话一条，连着的几步并成一条。
import type { Step } from "../../../shared/contract";
import { clip } from "../engine/text";
import type { RunEvents } from "../engine/types";
import { newId, type Store } from "./store";

const OUT = 4000;
export class Scribe {
  private say = ""; private steps = ""; private pad = "";
  private readonly open = new Map<string, { item: string; step: Step }>();
  /** 这一轮有没有任何动静。没有就说明它还没读到我们说的话。 */
  any = false; count = 0; last = "";
  readonly files = new Set<string>();
  constructor(private readonly store: Store, readonly thread: string) {}
  text(d: string) {
    this.any = true; this.steps = "";
    if (this.say) { this.last += d; this.store.add(this.thread, this.say, d); return; }
    // 开头的空白先攒着：有的家每段话前面都先发几个换行
    this.pad += d; if (!this.pad.trim()) return;
    this.say = newId("i"); this.last = this.pad.trimStart(); this.pad = "";
    this.store.item(this.thread, { id: this.say, at: Date.now(), t: "say", text: this.last, live: true });
  }
  pause() {
    this.pad = "";
    const it = this.say ? this.store.thread(this.thread).findLast((x) => x.id === this.say) : undefined;
    this.say = "";
    if (it?.t === "say") { const { live: _, ...rest } = it; this.store.item(this.thread, { ...rest, text: it.text.trimEnd() }); }
  }
  boundary() { this.pause(); this.steps = ""; }
  step: RunEvents["step"] = (id, verb, what) => {
    this.any = true; this.pause(); this.count++;
    const step: Step = { id, at: Date.now(), verb, what: clip(what, 400) };
    if (this.steps) this.store.step(this.thread, this.steps, step); else this.store.item(this.thread, { id: (this.steps = newId("i")), at: Date.now(), t: "steps", list: [step] });
    this.open.set(id, { item: this.steps, step });
  };
  /** 还在做的那一步换了进度，写回原来那一行。 */
  progress(id: string, what: string) {
    const x = this.open.get(id); if (!x) return;
    x.step = { ...x.step, what: clip(what, 400) };
    this.store.step(this.thread, x.item, x.step);
  }
  stepEnd: RunEvents["stepEnd"] = (id, ok, out) => {
    const x = this.open.get(id); if (!x) return;
    this.open.delete(id); this.store.step(this.thread, x.item, { ...x.step, ok, ...(out.trim() ? { out: clip(out.trim(), OUT) } : {}) });
  };
  end() { this.pause(); for (const id of [...this.open.keys()]) this.stepEnd(id, false, ""); this.steps = ""; }
}
