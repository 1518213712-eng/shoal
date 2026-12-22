// 把整个进程的钟放慢 SLOW 倍：演示后台和页面用同一个起点、同一个倍数，截图再慢也不会漏动作。
const K = Number(process.env.SLOW || 1), T0 = Number(process.env.SLOW_T0 || Date.now());
if (K > 1) {
  const now = Date.now.bind(Date), D = Date, st = setTimeout, si = setInterval;
  const v = () => Math.round(T0 + (now() - T0) / K);
  globalThis.Date = class extends D { constructor(...a) { a.length ? super(...a) : super(v()); } static now() { return v(); } };
  globalThis.setTimeout = (f, d = 0, ...a) => st(f, d * K, ...a);
  globalThis.setInterval = (f, d = 0, ...a) => si(f, d * K, ...a);
}
