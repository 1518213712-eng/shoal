// 把屏里的真软件一帧一帧拍下来，给短片用；官网的静图也从这里出。
//   node site/tools/frames.mjs --scene story --from 0 --to 24000 --fps 30 --size 1120x720 --scale 2 --lang zh --water abyss --theme night --do 13000:once --out <目录> [--screen mac|phone|other]
//   node site/tools/frames.mjs stills [zh|en] [名字开头…]     重出 site/src/live/stills/
//   node site/tools/frames.mjs shots                          重出手机里那张电脑画面的底图 site/src/live/shots/
// --do 可以写几个，逗号隔开：毫秒:once|always|no|seek=分钟|go=场。时刻从这一场开始算。
// 同样的参数拍两遍逐字节一样：时间、随机数都由外面给，浏览器只管画。events.json 记着剧情走到每一步是第几帧。
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { build } from "esbuild";
import { CdpClient, evalIn, launchChrome } from "../../phone/test/chrome.mjs";
import { buildLive } from "../src/live/build.mjs";

const run = promisify(execFile), site = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), here = (...p) => path.join(site, "src/live", ...p);
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json", ".webp": "image/webp", ".woff2": "font/woff2" };
const SIZE = { mac: [1120, 720], phone: [390, 844] };

/** 开一个只装着屏的页面。use 里拿到 cast()，每叫一次换一套参数。 */
export async function studio(use, { story, tape } = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), "live-film-")), www = path.join(dir, "www"); let server, proc, cdp;
  try {
    await mkdir(www); await buildLive(www);
    // 故事默认演在晚上九点多；短片里统一成 9:41，只改这份临时打包，不碰官网
    if (story) { const f = path.join(www, "live/live.js"), s = await readFile(f, "utf8"), t = s.replace("(2026,11,24,21,22)", `(2026,11,24,${story.split(":").map(Number)})`); if (t === s) throw Error("没找到故事开始的时刻"); await writeFile(f, t); }
    if (tape) for (const l of ["zh", "en"]) { const f = path.join(www, `live/${l}.json`); await writeFile(f, JSON.stringify(tape(JSON.parse(await readFile(f, "utf8"))))); }
    await build({ stdin: { contents: 'import { live } from "./index"; window.live = live;', resolveDir: here(), loader: "ts" }, outfile: path.join(www, "film.js"), bundle: true, format: "iife", minify: true, logLevel: "warning" });
    await writeFile(path.join(www, "index.html"), '<!doctype html><meta charset="utf-8"><link rel="icon" href="data:,"><style>body{margin:0;background:#04060f}div{position:absolute;left:0;top:0}</style><div id="mac"></div><div id="phone"></div><div id="other"></div><script src="film.js"></script>');
    server = createServer(async (q, r) => { const f = path.join(www, decodeURIComponent(new URL(q.url, "http://x").pathname)); try { const b = await readFile(f.endsWith("/") ? f + "index.html" : f); r.writeHead(200, { "content-type": TYPES[path.extname(f)] ?? "text/html; charset=utf-8" }).end(b); } catch { r.writeHead(404).end(); } });
    await new Promise(f => server.listen(0, "127.0.0.1", f));
    // 显卡画同一帧，边角的像素每次会差一两级；用一个线程的软件光栅，才逐字节一样
    const c = await launchChrome(path.join(dir, "user"), ["--disable-background-networking", "--disable-sync", "--hide-scrollbars", "--force-color-profile=srgb", "--run-all-compositor-stages-before-draw", "--disable-partial-raster", "--disable-checker-imaging", "--disable-threaded-animation", "--disable-new-content-rendering-timeout", "--disable-gpu-rasterization", "--num-raster-threads=1", "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"]); proc = c.proc;
    cdp = new CdpClient(c.wsUrl); await cdp.connect();
    await use(async o => {
      const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank", newWindow: true }), { sessionId: s } = await cdp.send("Target.attachToTarget", { targetId, flatten: true }), send = (m, a = {}) => cdp.send(m, a, s), js = e => evalIn(cdp, s, e), errors = [];
      cdp.on(s, "Runtime.exceptionThrown", e => errors.push(e.exceptionDetails.exception?.description ?? e.exceptionDetails.text));
      const kind = o.screen === "phone" ? "phone" : "mac", [w, h] = o.size ?? SIZE[kind], [pw, ph] = SIZE.phone;
      for (const d of ["Page", "Runtime"]) await send(d + ".enable");
      // 几页一起拍时，后面的页也照样画
      await send("Emulation.setFocusEmulationEnabled", { enabled: true });
      await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: o.scale ?? 2, mobile: false });
      await send("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
      for (let i = 0; i < 200 && !(await js("!!window.live")); i++) await new Promise(f => setTimeout(f, 25));
      // 不拍的那块屏也开着，压在下面：两边的剧情是一起走的
      const box = { mac: kind === "mac" ? [w, h] : SIZE.mac, phone: kind === "phone" ? [w, h] : [pw, ph] };
      await js(`(async()=>{const $=q=>document.getElementById(q),top=${JSON.stringify(o.screen ?? "mac")};for(const [k,[w,h]] of Object.entries(${JSON.stringify({ ...box, other: box.mac })})){$(k).style.cssText="width:"+w+"px;height:"+h+"px;z-index:"+(k===top?9:1)}
        window.log=[];window.l=live({mac:$("mac"),phone:$("phone"),other:$("other")},${JSON.stringify(o.look)},{manual:true,base:location.origin+"/live/",hold:${o.hold ?? 1e9},size:${JSON.stringify({ mac: { w: box.mac[0], h: box.mac[1] }, phone: { w: box.phone[0], h: box.phone[1] } })},fail:e=>{window.bad=String(e&&e.stack||e)}});
        l.on(e=>log.push({...e,ms:Math.round(l.hand.now())}));l.go(${JSON.stringify(o.scene)});${o.minute !== undefined ? `l.seek(${o.minute});` : ""}
        window.rest=()=>new Promise(f=>requestAnimationFrame(()=>requestAnimationFrame(f)));window.go=async(ms,n=1)=>{for(let i=0;i<n;i++){l.hand.step(ms);await rest();await l.hand.settle()}};})()`);
      for (let i = 0; i < 400; i++) { if (await js("window.bad")) throw Error(await js("window.bad")); if (await js("Promise.race([l.ready.then(()=>true),new Promise(f=>setTimeout(f,40,false))])")) break; }
      // 刚摆好的那一帧等它真的画完再拍
      for (let i = 0; i < 3; i++) await js("rest()");
      return { js, errors, send, go: (ms, n) => js(`go(${ms},${n ?? 1})`), shot: async (format = "png") => { await js("l.hand.settle().then(rest)"); return Buffer.from((await send("Page.captureScreenshot", format === "png" ? { format } : { format, quality: 93 })).data, "base64"); }, close: () => cdp.send("Target.closeTarget", { targetId }) };
    });
  } finally { cdp?.close(); proc?.kill("SIGKILL"); server?.closeAllConnections?.(); server?.close(); await new Promise(f => setTimeout(f, 200)); await rm(dir, { recursive: true, force: true, maxRetries: 5 }).catch(() => {}); }
}
const act = (v) => { const [k, a] = v.split("="); return k === "seek" ? `l.seek(${+a})` : k === "go" ? `l.go(${JSON.stringify(a)})` : `l.answer(${JSON.stringify(k)})`; };

export async function frames({ scene = "story", from = 0, to = 24000, fps = 30, size, scale = 2, lang = "zh", water = "abyss", theme = "night", acts = [], out, screen = "mac", minute, say = console.log }) {
  await mkdir(out, { recursive: true }); const every = 1000 / fps, total = Math.round((to - from) / every); let bad = [];
  await studio(async cast => {
    const p = await cast({ scene, size, scale, screen, minute, look: { lang, water, night: theme !== "day" } }), todo = [...acts].sort((a, b) => a[0] - b[0]);
    // 场从自己的开头算起；拍之前的那段照样一帧一帧走，停下来的地方才和连着放的一样
    const zero = await p.js("l.hand.now()"); let n = 0; const marks = [];
    const upTo = async (ms) => { while (todo.length && todo[0][0] <= ms + 1e-6) await p.js(`${act(todo.shift()[1])};0`); };
    for (let k = Math.round(from / every), i = 0; i < k; i++) { await upTo(i * every); await p.go(every); }
    for (let i = 0, k = Math.round(from / every); i < total; i++) {
      await upTo((k + i) * every); await writeFile(path.join(out, `${String(i).padStart(5, "0")}.png`), await p.shot()); n++; await p.go(every);
      if (n % 60 === 0) say(`${n}/${total}`);
    }
    for (const e of await p.js("log")) marks.push({ ...e, ms: e.ms - zero, frame: Math.round((e.ms - zero - from) / every) });
    await writeFile(path.join(out, "events.json"), JSON.stringify({ scene, from, to, fps, size: size ?? SIZE[screen === "phone" ? "phone" : "mac"], scale, lang, water, theme, screen, frames: n, events: marks }, null, 1)); bad = p.errors;
  });
  if (bad.length) throw Error(bad[0]); return { frames: total };
}

/** 压到多大以内；先试清楚的，压不下来再放低。 */
async function webp(png, file, limit) { const tmp = `${file}.png`; await writeFile(tmp, png); for (let q = 90; q >= 18; q -= 1) { await run("cwebp", ["-quiet", "-q", String(q), "-m", "6", "-sharp_yuv", tmp, "-o", file]); if ((await stat(file)).size <= limit) { await rm(tmp); return q; } } await rm(tmp); throw Error(`${path.basename(file)} 压不进 ${limit}`); }

const NIGHT = { n0300: 262 };
/** 名字 → 哪一场、走多久、中间做什么。 */
const moment = (m) => m === "start" ? { scene: "story", ms: 0 } : m === "typed" ? { scene: "story", ms: 3100 } : m === "ask" ? { scene: "ask", ms: 1500 } : m === "end" ? { scene: "ask", ms: 11000, yes: 600 } : NIGHT[m] ? { scene: "night", minute: NIGHT[m], ms: 1500 }  : { scene: m, ms: { control: 2600, other: 3000, transfer: 3000, power: 1500, copy: 2100, talk: 5200 }[m] ?? 1500 };
export async function stills(langs, only) {
  const dir = here("stills"); await mkdir(dir, { recursive: true });
  const list = []; for (const lang of langs) for (const [screen, names] of Object.entries({ mac: ["start", "ask", "end", "talk", "other"], phone: ["start", "ask", "talk", "control", "power", "transfer", "copy", "n0300"] })) for (const m of names) for (const day of [false, true]) list.push([screen, m, lang, day]);
  await studio(async cast => {
    for (const [screen, m, lang, day] of list) {
      const name = `${screen}-${m}-${lang}-${day ? "day" : "night"}`; if (only.length && !only.some(o => name.startsWith(o))) continue;
      const v = moment(m), p = await cast({ scene: v.scene, minute: v.minute, screen, look: { lang, water: "abyss", night: !day } });
      if (v.yes) { await p.go(50, v.yes / 50); await p.js('l.answer("once");0'); }
      await p.go(50, (v.ms - (v.yes ?? 0)) / 50);
      const q = await webp(await p.shot(), path.join(dir, name + ".webp"), screen === "phone" ? 70000 : 110000); if (p.errors.length) throw Error(name + " " + p.errors[0]); await p.close(); console.log(name, "q" + q);
    }
  });
}
export async function shots() {
  const dir = here("shots"); await mkdir(dir, { recursive: true });
  await studio(async cast => { for (const lang of ["zh", "en"]) { const p = await cast({ scene: "control", screen: "mac", scale: .5, look: { lang, water: "abyss", night: true } }); await p.go(50, 20);
    for (const water of ["abyss", "dawn", "reef", "ember", "ink"]) for (const night of [true, false]) { await p.js(`l.look({water:${JSON.stringify(water)},night:${night}});0`); await p.go(100, 14); await webp(await p.shot(), path.join(dir, `${water}-${lang}-${night ? "night" : "day"}.webp`), 14000); }
    if (p.errors.length) throw Error(p.errors[0]); await p.close(); console.log(lang); } });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args[0] === "stills") await stills(["zh", "en"].includes(args[1]) ? [args[1]] : ["zh", "en"], args.slice(["zh", "en"].includes(args[1]) ? 2 : 1));
  else if (args[0] === "shots") await shots();
  else {
    const o = Object.fromEntries(args.join(" ").split("--").filter(Boolean).map(x => { const [k, ...v] = x.trim().split(" "); return [k, v.join(" ")]; })); if (!o.out) throw Error("要写 --out <目录>");
    const r = await frames({ scene: o.scene, screen: o.screen, lang: o.lang, water: o.water, theme: o.theme, out: path.resolve(o.out), ...(o.from ? { from: +o.from } : {}), ...(o.to ? { to: +o.to } : {}), ...(o.fps ? { fps: +o.fps } : {}), ...(o.scale ? { scale: +o.scale } : {}), ...(o.minute ? { minute: +o.minute } : {}), ...(o.size ? { size: o.size.split("x").map(Number) } : {}), acts: (o.do ?? "").split(",").filter(Boolean).map(x => { const i = x.indexOf(":"); return [+x.slice(0, i), x.slice(i + 1)]; }) });
    console.log(`${r.frames} 帧`);
  }
  // 浏览器的管道偶尔不肯关，活干完了就走
  process.exit(0);
}
