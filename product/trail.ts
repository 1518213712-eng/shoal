// 一件活从派出去到交回，一路上的动静。后台记；界面收到新动静先自己往后补，等后台推回来再以它为准，两边同一套算法。
// 格数有上限，记满了两格并一格：做一分钟的和做一小时的占的地方一样大。

export interface Trail {
  /** 一格多少秒。 */
  every: number;
  /** 一格一个数字：这一格里有动静的时间占几成，0 到 9。 */
  n: string;
  /** 最后一格里有动静的秒数，接着记的时候要用。 */
  k: number;
  /** 最后一次动静在开工后第几秒。 */
  at: number;
}
const MOST = 96;
const level = (k: number, every: number) => String(Math.min(9, Math.ceil((9 * k) / every)));

/** 开工后第 ms 毫秒有了动静。同一秒里的只算一次，原样还回来，逐字推送时不用反复拼字符串。 */
export function mark(was: Trail | undefined, ms: number): Trail {
  const at = Math.max(0, Math.floor(ms / 1000));
  if (was && at <= was.at) return was;
  let { every, n, k } = was ?? { every: 1, n: "", k: 0 };
  while (Math.floor(at / every) >= MOST) {
    if (n && n.length % 2 === 0) k += Math.round((Number(n.at(-2)) * every) / 9); // 最后一格并进了前一格的份
    n = n.replace(/(\d)(\d?)/g, (_, a: string, b: string) => String(Math.ceil((Number(a) + Number(b || 0)) / 2)));
    every *= 2;
  }
  const i = Math.floor(at / every);
  k = i < n.length ? k + 1 : 1;
  return { every, n: n.slice(0, i).padEnd(i, "0") + level(k, every), k, at };
}

/** 从 a 到 b（开工后的毫秒）这一段里最忙的那一格，0 到 9。 */
export function busiest(t: Trail, a: number, b: number): number {
  const size = t.every * 1000, last = Math.min(t.n.length - 1, Math.floor((b - 1) / size));
  let top = 0;
  for (let i = Math.max(0, Math.floor(a / size)); i <= last; i++) top = Math.max(top, Number(t.n[i]));
  return top;
}
