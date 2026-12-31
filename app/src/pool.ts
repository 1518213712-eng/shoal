// 泳池里的鲨鱼怎么游。身体的弯曲方式沿用 ascii-sharks 的「头走哪、脊椎跟哪」，去哪儿由 AI 的状态定。
import { angleDiff, clamp, rand, TAU } from "./ascii-sharks/math";
import { SHARK_NODES, type Fish, type Shark, type SharkKind, type WorldEvent } from "./ascii-sharks/world";

export interface Rect { x0: number; y0: number; x1: number; y1: number }
export type Duty =
  | { do: "lap"; rect: Rect; pace: number } // 在自己那道里来回游
  | { do: "roam"; rect: Rect; pace: number } // 整池随便游
  | { do: "drift"; y: number; pace: number; span: number } // 沿池底往右慢慢游，出了右边从左边再进来
  | { do: "hold"; x: number; y: number; face?: number; still?: boolean; travel?: number }; // 停在一处，脸默认朝右；still 是连尾巴都几乎不动

export interface Swimmer extends Shark {
  key: string;
  paused?: boolean;
  recentSteps?: number;
  duty: Duty;
  want: number; // 想长到多长
  dir: 1 | -1;
  settled: number;
  bait: Bait | null;
  seed: number;
  spin: number;
}

// 打开已有任务时身体也应在这一行。只挪鱼头会使旧位置的尾巴被裁掉，整条鱼一起消失。
export function enterLane(s: Swimmer, still: boolean) {
  const d = s.duty;
  if (d.do === "drift") return;
  const hold = d.do === "hold";
  const face = hold ? d.face ?? 0 : 0;
  const len = s.want;
  const x = hold ? d.x - (still ? 0 : Math.cos(face) * Math.min(len * .32, 18))
    : d.rect.x1 - Math.min(len * .47 + 8 + (still ? 0 : s.seed % 22), (d.rect.x1 - d.rect.x0) * .39);
  const y = hold ? d.y : (d.rect.y0 + d.rect.y1) / 2;
  const seg = len / (SHARK_NODES - 1), dx = Math.cos(face)*seg, dy = Math.sin(face)*seg;
  for (let i = 0; i < SHARK_NODES; i++) {
    s.nodes[i * 2] = x - dx * i;
    s.nodes[i * 2 + 1] = y - dy * i;
  }
  s.length = len; s.heading = face; s.dir = 1; s.turn = s.spin = 0;
  s.settled = hold ? 1 : 0; s.speed = hold ? 22 : d.pace;
}

/** 一条小鱼就是一步活；一群小鱼就是派出去或交回来的一件活。 */
export interface Bait { x: number; y: number; vx: number; vy: number; color: string; gone: boolean; age: number; onEat?: () => void }
export interface School { from: string; to: string; t: number; label: string; seeds: number[]; onArrive?: () => void; at: { x: number; y: number }; origin?: { x: number; y: number }; start?: number }

export class Pool {
  time = 0;
  sharks: Swimmer[] = [];
  fish: Fish[] = [];
  events: WorldEvent[] = [];
  pointer = { x: 0, y: 0, active: false };
  bait: Bait[] = [];
  schools: School[] = [];
  private nextId = 1;

  get(key: string) { return this.sharks.find((s) => s.key === key); }

  add(key: string, kind: SharkKind, length: number, x: number, y: number): Swimmer {
    const nodes = new Float32Array(SHARK_NODES * 2);
    const seg = length / (SHARK_NODES - 1);
    for (let n = 0; n < SHARK_NODES; n++) { nodes[n * 2] = x - seg * n; nodes[n * 2 + 1] = y; }
    const s: Swimmer = {
      id: this.nextId++, key, kind, length, want: length, nodes, heading: 0, speed: 30, phase: rand(0, TAU), turn: 0, hunger: 0, wander: 0,
      orbitDir: 1, orbitRadius: 0, target: null, retargetAt: 0, depth: 1, duty: { do: "hold", x, y }, dir: 1, settled: 0, bait: null, seed: rand(0, 100), spin: 0,
    };
    this.sharks.push(s);
    this.sort();
    return s;
  }

  remove(key: string) { this.sharks = this.sharks.filter((s) => s.key !== key); }
  sort() { this.sharks.sort((a, b) => a.want - b.want); }

  /** 在它前面放一条小鱼，吃到算做完一步。 */
  feed(key: string, color: string, onEat?: () => void) {
    const s = this.get(key);
    if (!s || s.duty.do === "hold" || s.duty.do === "drift") return void onEat?.();
    const r = s.duty.rect;
    let ahead = s.length * rand(0.5, 0.8);
    let x = s.nodes[0] + Math.cos(s.heading) * ahead;
    if (x < r.x0 + 20 || x > r.x1 - 20) { ahead *= -1; x = s.nodes[0] + Math.cos(s.heading) * ahead; }
    const mid = (r.y0 + r.y1) / 2, half = (r.y1 - r.y0) / 2;
    const y = s.duty.do === "lap" ? mid + rand(-0.22, 0.22) * half : clamp(s.nodes[1] + Math.sin(s.heading) * ahead + rand(-60, 60), r.y0 + 40, r.y1 - 40);
    const edge = s.length * (s.duty.do === "roam" ? 0.36 : 0.3);
    const b: Bait = { x: clamp(x, r.x0 + edge, r.x1 - edge), y: s.duty.do === "roam" ? clamp(y, r.y0 + edge, r.y1 - edge) : y, vx: rand(-8, 8), vy: 0, color, gone: false, age: 0, onEat };
    this.bait.push(b);
    s.bait ??= b;
  }

  origin?: (from: string, to: string) => School["origin"];
  send(from: string, to: string, label: string, onArrive?: () => void, origin = this.origin?.(from, to)) {
    const a = this.get(from);
    this.schools.push({ from, to, label, origin, start: origin && performance.now(), t: 0, seeds: Array.from({ length: 9 }, () => rand(0, 1)), onArrive, at: origin ?? { x: a?.nodes[0] ?? 0, y: a?.nodes[1] ?? 0 } });
  }

  // 切换对话和停止动效都要兑现回调，旧任务的文字不能带到下一段。
  finishTransitions() {
    if (this.bait.length) {
      for (const s of this.sharks) s.bait = null;
      for (const b of this.bait.splice(0)) if (!b.gone) b.onEat?.();
    }
    if (this.schools.length) for (const c of this.schools.splice(0)) c.onArrive?.();
  }

  step(dt: number) {
    if (dt <= 0) return;
    this.time += dt;
    for (const s of this.sharks) this.swim(s, dt);
    for (const b of this.bait) {
      b.age += dt;
      b.x += b.vx * dt;
      b.y += Math.sin(this.time * 3 + b.x * 0.05) * 5 * dt;
    }
    this.bait = this.bait.filter((b) => !b.gone);
    for (const c of this.schools) {
      const a = this.get(c.from), b = this.get(c.to);
      if (!b) { c.t = 2; c.onArrive?.(); continue; }
      c.t = c.start === undefined ? c.t + dt / 1.9 : Math.min(1, (performance.now() - c.start) / 520);
      const k = c.t < 0.5 ? 2 * c.t * c.t : 1 - (2 - 2 * c.t) ** 2 / 2;
      const ax = c.origin?.x ?? a?.nodes[0] ?? c.at.x, ay = c.origin?.y ?? a?.nodes[1] ?? c.at.y;
      const bow = Math.sin(Math.min(1, k) * Math.PI) * (c.origin ? -32 : 46);
      const target = b.nodes[0] - (c.origin ? b.length / 2 : 0);
      c.at = { x: ax + (target - ax) * k + bow, y: ay + (b.nodes[1] - ay) * k };
      if (c.t >= 1) { this.events.push({ kind: "splash", x: b.nodes[0], y: b.nodes[1] }); c.onArrive?.(); }
    }
    this.schools = this.schools.filter((c) => c.t < 1);
  }

  private swim(s: Swimmer, dt: number) {
    const n = s.nodes;
    s.length += (s.want - s.length) * Math.min(1, dt * 2.2);
    const L = s.length;
    const d = s.duty;
    // 行内鱼只沿水平线活动，转弯半径比泳道还大时也不能碰到文字。
    if (d.do === "hold" && d.travel !== undefined) {
      if (!d.still && !s.paused) {
        const rate = 1 + Math.min(1.5, (s.recentSteps ?? 0) / 8);
        s.phase += dt * 2.4 * rate;
        const x = Math.round(d.x + Math.sin(s.phase * .34 + s.seed) * d.travel), dx = x - n[0];
        for (let i = 0; i < n.length; i += 2) n[i] += dx;
      }
      return;
    }
    let tx = 0, ty = 0, pace = 40, agility = 1.6;

    if (d.do === "hold") {
      const dx = d.x - n[0], dy = d.y - n[1];
      const far = Math.hypot(dx, dy);
      if (far < Math.max(26, L * 0.3) || s.settled > 0) {
        s.settled = far > L * 1.4 ? 0 : 1;
        // 到位了：头停住，身子慢慢顺成一条线，尾巴照常摆
        const ease = Math.min(1, dt * 3.2);
        const bob = Math.sin(this.time * 0.8 + s.seed) * (d.still ? 0.6 : 3);
        n[0] += (d.x + bob - n[0]) * ease;
        n[1] += (d.y + Math.sin(this.time * 0.6 + s.seed * 2) * 1.6 - n[1]) * ease;
        s.heading += angleDiff(s.heading, d.face ?? 0) * ease;
        const seg = L / (SHARK_NODES - 1);
        let ang = s.heading + Math.PI;
        for (let k = 1; k < SHARK_NODES; k++) {
          const now = Math.atan2(n[k * 2 + 1] - n[k * 2 - 1], n[k * 2] - n[k * 2 - 2]);
          const want = now + angleDiff(now, s.heading + Math.PI) * Math.min(1, dt * 5);
          const bent = ang + clamp(angleDiff(ang, want), -0.16, 0.16);
          n[k * 2] = n[k * 2 - 2] + Math.cos(bent) * seg;
          n[k * 2 + 1] = n[k * 2 - 1] + Math.sin(bent) * seg;
          ang = bent;
        }
        s.speed += (22 - s.speed) * Math.min(1, dt * 2);
        s.turn *= 0.9;
        s.phase += dt * (d.still ? 0.35 : 2.1);
        return;
      }
      tx = dx; ty = dy;
      pace = clamp(far * 1.5, 90, 460);
      agility = 4.2;
    } else if (d.do === "drift") {
      s.settled = 0;
      if (n[0] - L > d.span) for (let k = 0; k < SHARK_NODES; k++) n[k * 2] -= d.span + L * 2.2;
      const off = d.y - n[1];
      // 前面有同伴就慢一点，免得叠在一起
      let gap = Infinity;
      for (const o of this.sharks) if (o !== s && o.duty.do === "drift" && o.nodes[0] > n[0]) gap = Math.min(gap, o.nodes[0] - n[0]);
      tx = 90; ty = clamp(off, -160, 160) + Math.sin(this.time * 0.5 + s.seed) * 4;
      pace = Math.abs(off) > 30 ? 110 : d.pace * (gap < L * 1.35 ? 0.35 : 1);
      agility = Math.abs(off) > 30 ? 2.6 : 0.9;
    } else {
      s.settled = 0;
      const r = d.rect;
      const mid = (r.y0 + r.y1) / 2;
      const out = Math.max(r.y0 - n[1], n[1] - r.y1, r.x0 - n[0], n[0] - r.x1, 0);
      pace = d.pace;
      if (s.bait?.gone) s.bait = this.bait.find((b) => !b.gone && b.x > r.x0 && b.x < r.x1 && b.y > r.y0 && b.y < r.y1) ?? null;
      const b = s.bait;
      if (out > L * 0.2) {
        // 还没回到自己的地方：先赶过去
        tx = clamp(n[0] + Math.cos(s.heading) * 60, r.x0 + L, r.x1 - L * 0.4) - n[0];
        ty = mid - n[1];
        pace = clamp(out * 1.6 + 120, 120, 420);
        agility = 3.6;
      } else if (b) {
        // 咬鱼：越近越快，咬不到太久就让鱼自己送上来
        const dx = b.x - n[0], dy = b.y - n[1], far = Math.hypot(dx, dy);
        tx = dx; ty = dy;
        pace = d.pace * (1.5 + clamp(1 - far / (L * 0.9), 0, 1) * 1.3);
        agility = 2.7;
        if (b.age > 2.2) { const k = Math.min(1, dt * (b.age - 2.2) * 3); b.x -= dx * k; b.y -= dy * k; }
        if (far < 10 + L * 0.05) {
          b.gone = true; s.bait = null;
          this.events.push({ kind: "eat", x: b.x, y: b.y });
          b.onEat?.();
        }
      } else if (d.do === "lap") {
        const room = L * 0.42;
        if (s.dir > 0 && n[0] > r.x1 - room) s.dir = -1;
        if (s.dir < 0 && n[0] < r.x0 + room) s.dir = 1;
        tx = s.dir * L * 0.7;
        ty = mid + Math.sin(this.time * 0.35 + s.seed) * (r.y1 - r.y0) * 0.12 - n[1];
        agility = clamp(pace / (L * 0.2), 0.9, 2.2);
      } else {
        const cx = (r.x0 + r.x1) / 2;
        const rx = (n[0] - cx) / Math.max(1, (r.x1 - r.x0) / 2 - L * 0.42), ry = (n[1] - mid) / Math.max(1, (r.y1 - r.y0) / 2 - L * 0.34);
        const q = Math.hypot(rx, ry) || 1;
        const pull = clamp((0.72 + 0.16 * Math.sin(this.time * 0.21 + s.seed) - q) * 2.2, -1.6, 1.2);
        tx = -ry / q + (rx / q) * pull;
        ty = rx / q + (ry / q) * pull;
        agility = clamp(pace / (L * 0.24), 0.5, 1.4);
      }
    }

    let desired = Math.atan2(ty, tx);
    let turned: number;
    const wide = d.do === "lap" && Math.abs(angleDiff(s.heading, desired)) > 1.3;
    if (wide && d.do === "lap") {
      // 掉头：认准宽的那边，一口气拐到底，中途不改主意
      const below = n[1] < (d.rect.y0 + d.rect.y1) / 2;
      s.spin ||= (below ? 1 : -1) * (Math.cos(s.heading) >= 0 ? 1 : -1);
      // 拐弯时放慢，弯才收得进自己这条泳道
      const half = (d.rect.y1 - d.rect.y0) / 2;
      pace = Math.min(pace, 95);
      turned = s.spin * clamp((s.speed / half) * 1.35, 1.2, 3.4) * dt;
    } else {
      s.spin = 0;
      if (d.do === "lap") {
        const r = d.rect, off = (n[1] - (r.y0 + r.y1) / 2) / ((r.y1 - r.y0) / 2);
        if (Math.abs(off) > 0.45) desired = Math.atan2(Math.sin(desired) - Math.sign(off) * Math.min(1, Math.abs(off) - 0.45) * 2, Math.cos(desired));
      }
      turned = clamp(angleDiff(s.heading, desired), -agility * dt, agility * dt);
    }
    s.heading += turned;
    s.turn += (turned / Math.max(dt, 1e-3) - s.turn) * Math.min(1, dt * 3);
    s.speed += (pace - s.speed) * Math.min(1, dt * 2.4);
    s.phase += dt * (2 + s.speed / 24);
    n[0] += Math.cos(s.heading) * s.speed * dt;
    n[1] += Math.sin(s.heading) * s.speed * dt;
    const seg = L / (SHARK_NODES - 1);
    let prev = s.heading + Math.PI;
    for (let k = 1; k < SHARK_NODES; k++) {
      const px = n[k * 2 - 2], py = n[k * 2 - 1];
      let a = Math.atan2(n[k * 2 + 1] - py, n[k * 2] - px);
      a = prev + clamp(angleDiff(prev, a), -0.17, 0.17);
      n[k * 2] = px + Math.cos(a) * seg;
      n[k * 2 + 1] = py + Math.sin(a) * seg;
      prev = a;
    }
  }
}
