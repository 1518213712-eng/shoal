// 把演示后台的钟交给 shoot.mjs：它说走一格才走一格，截图再慢也不会漏动作。
// 进程启动时预加载；只管演示后台自己，外面那层 tsx 不动。
import net from "node:net";
if (process.env.CLOCK_PORT && /stage\.ts$/.test(process.argv[1] ?? "")) {
  let now = Number(process.env.CLOCK_T0), n = 0; const D = Date, timers = new Map(), clear = globalThis.clearTimeout, turn = () => new Promise((r) => setImmediate(r));
  globalThis.Date = class extends D { constructor(...a) { a.length ? super(...a) : super(Math.round(now)); } static now() { return Math.round(now); } };
  const add = (f, d, a, every) => { const h = { id: ++n, ref: () => h, unref: () => h, hasRef: () => true, refresh: () => { const x = timers.get(h.id); if (x) x.at = now + x.d; return h; }, close: () => { timers.delete(h.id); return h; }, [Symbol.toPrimitive]: () => h.id }; d = Math.max(1, Number(d) || 0); timers.set(h.id, { at: now + d, d, f, a, every }); return h; };
  globalThis.setTimeout = (f, d, ...a) => add(f, d, a, false); globalThis.setInterval = (f, d, ...a) => add(f, d, a, true);
  globalThis.clearTimeout = globalThis.clearInterval = (h) => { if (h && timers.has(h.id ?? h)) timers.delete(h.id ?? h); else if (h) clear(h); };
  const advance = async (to) => {
    for (let i = 0; i < 5000; i++) {
      let id, next; for (const [k, x] of timers) if (x.at <= to && (!next || x.at < next.at)) { id = k; next = x; }
      if (!next) break; now = Math.max(now, next.at); if (next.every) next.at = now + next.d; else timers.delete(id); next.f(...next.a); await turn(); await turn();
    }
    now = to; await turn();
  };
  net.createServer((s) => { let left = ""; s.on("data", async (b) => { left += b; const i = left.indexOf("\n"); if (i < 0) return; const to = Number(left.slice(0, i)); left = left.slice(i + 1); await advance(to); s.write("ok\n"); }).on("error", () => {}); }).listen(Number(process.env.CLOCK_PORT), "127.0.0.1");
}

// 拍额度那条（DRY=1）：演示后台靠几个词认活，英文「改措辞」那件也会误中，接手的那家还会再用完一次。
// 这里只让「查接口」那一件用完一次；批准卡片在主镜头里拍过，这条不弹，免得和选择题抢位置。
if (process.env.DRY) {
  const test = RegExp.prototype.test; let spent = false;
  RegExp.prototype.test = function (s) {
    if (this.source === "卡片|card") return false;
    if (this.source === "查接口|interface") return !spent && /查接口一次|how many days/i.exec(s) ? (spent = true) : false;
    return test.call(this, s);
  };
}

// 英文演示文案里还夹着全角标点。在它翻完最后一步的地方换成半角；等进了页面再换，字数对不上，流式输出会吃字。
if (process.argv.includes("--en")) {
  const replace = String.prototype.replace, half = { "：": ": ", "，": ", ", "。": ". ", "、": ", ", "；": "; ", "（": " (", "）": ")" };
  String.prototype.replace = function (a, b) { const s = replace.call(this, a, b); return b === "the demo" ? replace.call(s, /[：，。、；（）]/g, (c) => half[c]) : s; };
}
