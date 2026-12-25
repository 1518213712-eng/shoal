// 配对码在电脑这一头：谁在等、码是多少、输对了交给谁。算法和安全的理由在 product/pair.ts。
// 固定地址和同一个 Wi‑Fi 各开各的门，名额和次数是合起来算的，所以只有一份。
import { b64 } from "../../../shared/secure";
import { commit, half, other, PAIR, settle, type PairDown } from "../../../product/pair";

const MINUTE = 60_000;
/** 一分钟里：新来几台、电脑上输几次。 */
const MOST = 10;

/** 正在配对的一台。套接字断了就作废，码和钥匙都只跟着这一条走。 */
export interface Slot {
  until: number;
  /** asked 交了承诺，shown 手机上看得见码了，matched 电脑上输对了。 */
  state: "asked" | "shown" | "matched" | "gone";
  code?: string; key?: Uint8Array;
  /** 接上以后是它的名字；没接成是 undefined。 */
  done: Promise<string | undefined>;
}
interface Inner extends Slot { c: string; mine: ReturnType<typeof half>; timer?: NodeJS.Timeout; matched(): void; say(m: PairDown): void; finish(name?: string): void }

export class Pairing {
  private slots = new Set<Inner>();
  private asked: number[] = [];
  private tried: number[] = [];
  constructor(private now: () => number, private changed: () => void) {}

  private room(times: number[]) {
    const now = this.now();
    while (times.length && now - times[0]! >= MINUTE) times.shift();
    return times.length < MOST && !!times.push(now);
  }
  /** 有几台正显示着码。 */
  get codes() { return [...this.slots].filter(s => s.state === "shown").length; }

  /** 收下承诺，交出电脑这一半。满了、来得太勤就回 busy。matched 是电脑上输对的那一刻。 */
  open(c: string, say: (m: PairDown) => void, matched: () => void): Slot | undefined {
    if (this.slots.size >= PAIR.max || !this.room(this.asked)) return void say({ pair: 1, no: "busy" });
    let finish!: (name?: string) => void;
    const done = new Promise<string | undefined>(r => { finish = r; });
    const slot: Inner = { c, say, matched, finish, done, mine: half(), state: "asked", until: this.now() + PAIR.ms };
    slot.timer = setTimeout(() => this.expire(slot), PAIR.ms);
    this.slots.add(slot);
    say({ pair: 1, e: b64(slot.mine.e.publicKey), n: b64(slot.mine.n) });
    return slot;
  }
  /** 手机亮出自己那一半。和承诺对不上、说第二遍都是 bad；again 是已经告诉它重来了。 */
  reveal(s: Slot, raw: { e?: unknown; n?: unknown }): "ok" | "again" | "bad" {
    const slot = s as Inner, theirs = other(raw);
    if (slot.state !== "asked" || !theirs || commit(theirs.e, theirs.n) !== slot.c) return "bad";
    const { code, key } = settle("mac", slot.mine, theirs);
    // 两台一样时不知道人说的是哪台
    if (this.now() >= slot.until || [...this.slots].some(x => x.state === "shown" && x.code === code)) {
      this.expire(slot);
      return "again";
    }
    Object.assign(slot, { code, key, state: "shown" });
    this.changed();
    return "ok";
  }
  /** 电脑上输了一个码。输错不动手机，只限次数。 */
  match(code: string): Slot | undefined {
    if (!this.room(this.tried) || !/^\d{6}$/.test(code)) return;
    const slot = [...this.slots].find(s => s.state === "shown" && s.code === code && this.now() < s.until);
    if (!slot) return;
    slot.state = "matched";
    clearTimeout(slot.timer);
    slot.matched();
    slot.say({ pair: 1, ok: true });
    this.changed();
    return slot;
  }
  private expire(slot: Inner) {
    if (slot.state === "gone") return;
    slot.say({ pair: 1, no: "expired" });
    this.drop(slot);
  }
  /** 接上了，或者走了。 */
  drop(s: Slot, name?: string) {
    const slot = s as Inner;
    if (!this.slots.delete(slot)) return;
    clearTimeout(slot.timer);
    const shown = slot.state === "shown";
    slot.state = "gone";
    slot.key?.fill(0);
    slot.mine.e.secretKey.fill(0);
    slot.finish(name);
    if (shown) this.changed();
  }
}
