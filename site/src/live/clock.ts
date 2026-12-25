// 屏里所有东西共用的一只表。外面推一下才走一格：不推就停，倒带、逐帧导出都靠它。
type Fn = (...a: unknown[]) => void;
interface Due { id: number; at: number; lane: Lane; fn: Fn; args: unknown[]; wait: number; every?: number }

/** 一扇窗口（一个 iframe，或者后台那一份）自己的计时。窗口拆掉时一起清。 */
export class Lane {
  readonly rafs = new Map<number, (now: number) => void>();
  constructor(readonly clock: Clock, /** 隔几下才画一次。手机里看见的电脑画面是视频，不用跟满帧。 */ public every = 1, /** 几扇窗口错开画，不挤在同一帧。 */ public phase = 0) { clock.lanes.push(this); }
  /** 这会儿看不见：不画，攒着的那一帧等看得见再说。 */
  rest = false;
  /** 这会儿屏自己在页面上移动：再隔开几倍画，停稳了恢复。 */
  drag = 1;
  /** 该不该在第 n 格画。 */
  turn(n: number) { return (n + this.phase) % (this.every * this.drag) === 0; }
  timeout = (fn: unknown, ms = 0, ...args: unknown[]) => typeof fn === "function" ? this.clock.add(this, fn as Fn, Number(ms) || 0, args) : 0;
  interval = (fn: unknown, ms = 0, ...args: unknown[]) => typeof fn === "function" ? this.clock.add(this, fn as Fn, Number(ms) || 0, args, true) : 0;
  clear = (id?: unknown) => { this.clock.drop(Number(id)); };
  raf = (fn: (now: number) => void) => { const id = this.clock.next(); this.rafs.set(id, fn); return id; };
  cancel = (id: number) => { this.rafs.delete(id); };
  end() { this.rafs.clear(); this.clock.forget(this); }
}

export class Clock {
  /** 走了多少毫秒，只增不减。performance.now() 看它。 */
  now = 0;
  lanes: Lane[] = [];
  private ids = 0;
  private ticks = 0;
  private due: Due[] = [];
  private base = 0;
  private since = 0;
  private cap = Infinity;
  /** 剧情里此刻几点。跳到别的钟点只改这里，计时不会一口气补跑几百分钟。 */
  date = () => Math.floor(this.base + Math.min(this.cap, this.now - this.since));
  /** cap：到了这么久就不再往前走，等下一次 set。夜里的钟点由滚动说了算，人停着不动也不能自己走过头。 */
  set(at: number, cap = Infinity) { this.base = at; this.since = this.now; this.cap = cap; }
  /** 这一格有没有窗口要画。都错开着画时，费事的推送放在谁都不画的那一格。满帧的那扇格格都画，不等它。 */
  get spare() { return this.lanes.every(l => l.rest || !l.rafs.size || l.every === 1 || !l.turn(this.ticks)); }
  next() { return ++this.ids; }
  add(lane: Lane, fn: Fn, ms: number, args: unknown[], again = false) {
    const wait = Math.max(again ? 4 : 0, ms), d: Due = { id: this.next(), at: this.now + wait, lane, fn, args, wait, ...(again ? { every: wait } : {}) };
    this.put(d); return d.id;
  }
  private put(d: Due) {
    // 同一时刻的按先来后到
    let lo = 0, hi = this.due.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (this.due[m]!.at <= d.at) lo = m + 1; else hi = m; }
    this.due.splice(lo, 0, d);
  }
  drop(id: number) { const i = this.due.findIndex(d => d.id === id); if (i >= 0) this.due.splice(i, 1); }
  forget(lane: Lane) { this.due = this.due.filter(d => d.lane !== lane); this.lanes = this.lanes.filter(l => l !== lane); }
  private busy = new Set<Promise<void>>();
  /** 真时间里的活：起一扇窗、解一张图。多久做完看机器快慢，不归这只表管，只记着。 */
  hold<T>(p: Promise<T>) { const q: Promise<void> = p.then(() => {}, () => {}).then(() => { this.busy.delete(q); }); this.busy.add(q); return p; }
  /** 表停着，等记着的活都做完。逐帧走时每走一步等一次，快机器慢机器才走得一样。 */
  async settle() { do { await Promise.all([...this.busy]); await new Promise(f => window.setTimeout(f, 0)); } while (this.busy.size); }
  private run(fn: () => void) { try { fn(); } catch (e) { reportError(e); } }
  /** 界面起来要多久看机器快慢。起来以后一律从 to 这一刻重新数，后面走的每一步才次次一样。 */
  align(to: number) {
    this.now = to; this.ticks = 0; const due = this.due.sort((a, b) => a.wait - b.wait || this.lanes.indexOf(a.lane) - this.lanes.indexOf(b.lane) || a.id - b.id);
    this.due = []; for (const d of due) { d.at = to + d.wait; this.put(d); }
  }
  /** 往前走 ms 毫秒：到点的活按先后跑完，再画一帧。draw 为假时只跑到点的活。 */
  advance(ms: number, draw = true) {
    const to = this.now + ms; this.ticks++;
    for (let n = 0; n < 5000 && this.due.length && this.due[0]!.at <= to; n++) {
      const d = this.due.shift()!;
      this.now = Math.max(this.now, d.at);
      if (d.every !== undefined) { d.at = this.now + d.every; this.put(d); }
      this.run(() => d.fn(...d.args));
    }
    this.now = to; if (!draw) return;
    for (const lane of [...this.lanes]) {
      if (lane.rest || !lane.turn(this.ticks)) continue;
      const list = [...lane.rafs.entries()];
      for (const [id, fn] of list) if (lane.rafs.delete(id)) this.run(() => fn(this.now));
    }
  }
}

/** 动画也照这只表放：头一回见到就停住，从那一刻起一步步拨。born 记着每条是几时起头的。 */
export function wind(list: Animation[], born: Map<Animation, number>, now: number) {
  for (const a of list) {
    if (!born.has(a)) { if (a.playState !== "running" && !a.pending) continue; born.set(a, now); a.pause(); }
    const t = now - born.get(a)!, end = Number(a.effect?.getComputedTiming().endTime ?? 0);
    if (t >= end) { born.delete(a); a.finish(); } else a.currentTime = t;
  }
}

/** 同样的开头得到同样的一串数。逐帧导出两遍要一模一样，鱼怎么游也不能靠真随机。 */
export function dice(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
