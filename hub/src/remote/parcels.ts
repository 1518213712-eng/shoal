import { PARCEL } from "../../../product/phone";

/** 一块多大。5 Mbps 上走 26 毫秒：再大，插队的回话就要多等一块。 */
const CHUNK = 16 * 1024;
/** 路上最少放两块，不然每块都要干等一个来回。 */
const LEAST = 2 * CHUNK, FIRST = 8 * CHUNK, MOST = 4 * 1024 * 1024;
/** 比空着时多等这么久以内就接着加，超过就减。多等的这一段就是人点一下要白等的。 */
const ROOM = 25, LIMIT = 50;
/** 人刚动过手，大图停这么久等画面变。没变就从停下的地方接着送。 */
const HOLD = 400;

interface Item { n: number; data: Buffer; at: number }

/**
 * 中转的图和操作的回音走同一条线，交给网络的收不回来，只能少交一点：切成小块，按手机收到的快慢决定路上放多少。
 * 放多少看的是排队的时间，不看丢包：丢包要等路由器里排满几百毫秒才有。
 */
export class Parcels {
  private line: Item[] = [];
  private flying: { n: number; at: number; bytes: number; sent: number; full: boolean }[] = [];
  private inFlight = 0;
  private window = FIRST;
  /** 路上一直有东西的这一阵里，每块是什么时候收到的。 */
  private train: { at: number; bytes: number }[] = [];
  private cutAt = 0;
  private rates: { at: number; rate: number }[] = [];
  private held?: NodeJS.Timeout;
  private heldAt = 0;
  /** 这一张停过多久。算网速时要扣掉。 */
  waited = 0;
  /** 一来一回最少多少毫秒。 */
  base = Infinity;
  /** 比空着时多排了多久，一分钟汇总一次。 */
  queued: number[] = [];
  most = 0;
  cuts = 0;

  constructor(private send: (kind: number, body: Buffer) => void, private now: () => number = () => performance.now()) {}

  /** 每毫秒多少字节：一块挨一块发出去的，收到的间隔就是线路走一块要多久。确认会一阵一阵地来，取偏快的那四分之一，不取最快的。 */
  get rate() {
    const now = this.now();
    this.rates = this.rates.filter(r => now - r.at < 10_000);
    const l = this.rates.map(r => r.rate).sort((a, b) => a - b);
    return l[Math.floor(l.length * .75)] ?? 0;
  }

  /** 停着的那张被新的顶掉时，返回它的编号。 */
  put(n: number, data: Buffer): number | undefined {
    const gone = this.held ? this.cut() : undefined;
    this.line.push({ n, data, at: 0 });
    this.pump();
    return gone;
  }

  /** 排着的都不要了，返回最后一张的编号。已经全部交出去的不算。 */
  cut(): number | undefined {
    this.release();
    const last = this.line.at(-1)?.n;
    this.cuts += this.line.length;
    this.line = [];
    return last;
  }

  /** 人动手了：剩下的还要走一阵，就先停一停。 */
  hold() {
    const item = this.line[0], rate = this.rate;
    if (!item || (rate && (item.data.length - item.at) / rate < 60)) return;
    if (!this.held) this.heldAt = this.now();
    clearTimeout(this.held);
    this.held = setTimeout(() => { this.release(); this.pump(); }, HOLD);
  }
  private release() {
    if (this.held) this.waited += this.now() - this.heldAt;
    clearTimeout(this.held);
    this.held = undefined;
  }

  got(n: number, at: number) {
    const now = this.now();
    // 收到的字节数是累计的，前面几块一起算到
    while (this.flying.length && (this.flying[0]!.n < n || (this.flying[0]!.n === n && this.flying[0]!.at <= at))) {
      const c = this.flying.shift()!, took = now - c.sent;
      this.inFlight -= c.bytes;
      this.base = Math.min(this.base, took);
      this.train.push({ at: now, bytes: c.bytes });
      if (this.train.length > 5) this.train.shift();
      const first = this.train[0]!;
      if (this.train.length > 3 && now - first.at >= 8) this.rates.push({ at: now, rate: (this.train.reduce((n, t) => n + t.bytes, 0) - first.bytes) / (now - first.at) });
      const extra = took - this.base;
      this.queued.push(extra);
      // 加到刚好装满线路、再多一点为止：排队要等一个来回才看得出来，只看它会一头冲过去
      if (extra < ROOM) { if (c.full) this.window = Math.max(this.window, Math.min(MOST, this.window + c.bytes, this.rate * (this.base + ROOM) || Infinity)); }
      else if (extra > LIMIT && now - this.cutAt > took) {
        // 一个来回里只减一次：减的效果要等一个来回才看得见。
        // 刚好装满线路的那么多不用减：电脑忙的时候确认本来就来得一阵一阵的，当成堵就越发越少
        this.cutAt = now;
        this.window = Math.max(LEAST, this.rate * this.base, this.window * (this.base + ROOM) / took);
      }
    }
    this.pump();
  }

  private pump() {
    while (this.line.length && !this.held && this.inFlight < this.window) {
      const item = this.line[0]!, part = item.data.subarray(item.at, item.at + CHUNK), head = Buffer.alloc(12), now = this.now();
      head.writeUInt32BE(item.n, 0);
      head.writeUInt32BE(item.at, 4);
      head.writeUInt32BE(item.data.length, 8);
      item.at += part.length;
      if (!this.inFlight) this.train = [];
      this.inFlight += part.length;
      this.most = Math.max(this.most, this.inFlight);
      this.flying.push({ n: item.n, at: item.at, bytes: part.length, sent: now, full: this.inFlight >= this.window });
      this.send(PARCEL, Buffer.concat([head, part]));
      if (item.at >= item.data.length) this.line.shift();
    }
  }

  /** 换了一轮采集、断线：剩下的不送了。 */
  clear() {
    this.release();
    this.line = [];
    // 手机切回直连后不再确认旧块，不能让它们继续占下一轮的窗口。
    this.flying = [];
    this.inFlight = this.waited = 0;
  }
}
