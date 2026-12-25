// 出短片。在仓库根目录：node site/tools/film/build.mjs [wide|tall] [zh|en] [--proof] [--frames 448,500-520] [--encode]
//   不写版式和语言就四支都出。--proof 只出半尺寸的检查图和拼图；--frames 只画这几帧（全尺寸）；--encode 不重画，只重新压。
// 先要有素材：shoot.mjs（Mac 和手机网页）、app-take.sh（真 App）、score.py（声音）。
import { execFileSync, spawn } from "node:child_process"; import { createServer } from "node:http"; import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import { once } from "node:events";
import { buildSync } from "esbuild"; import { CdpClient, evalIn, launchChrome } from "../../../phone/test/chrome.mjs"; import { minuteAt } from "./shoot.mjs";
process.chdir(path.resolve(import.meta.dirname, "../../.."));
const OUT = "site/media/film", WORK = "dist/film", TAKE = "dist/take", film = JSON.parse(fs.readFileSync("site/tools/score/cues.json")).film;
const argv = process.argv.slice(2), proof = argv.includes("--proof"), only = argv.includes("--frames") ? argv[argv.indexOf("--frames") + 1] : "", encodeOnly = argv.includes("--encode");
const want = argv.filter((a, i) => !a.startsWith("--") && argv[i - 1] !== "--frames");
for (const d of [OUT, WORK]) fs.mkdirSync(d, { recursive: true });
/** 每半小节一格：落在拍点后面一点，切过去的画面已经站稳。 */
export const samples = film.bars.flatMap(({ start }) => [start + 9, start + 37]);
const list = proof ? [...samples, ...(argv.includes('--more') ? [2, 20, 116, 140, 155, 168, 171, 300, 330, 359, 387, 415, 440, 500, 520, 532, 536, 548, 560, 590, 605, 612, 616, 619, 632, 640, 646, 672, 700, 728, 735, 742, 748, 756, 770, 799, 811, 834, 840, 860, 896, 899, 910, 953, 975, 980, 1000, 1009, 1030, 1064, 1066, 1120, 1179] : [])] : only ? only.split(",").flatMap(x => { const [a, b = a] = x.split("-").map(Number); return Array.from({ length: b - a + 1 }, (_, i) => a + i); }) : Array.from({ length: film.frames }, (_, i) => i);
const TYPES = { ".js": "text/javascript", ".jpg": "image/jpeg", ".woff2": "font/woff2" };

async function draw(cast, name) {
  const [layout, lang] = name.split("-"), dir = path.join(WORK, name), live = path.join(TAKE, "live", lang), app = path.join(TAKE, `app-${lang}`); fs.mkdirSync(dir, { recursive: true });
  const takes = Object.fromEntries(fs.readdirSync(live).filter(d => fs.existsSync(path.join(live, d, "meta.json"))).map(d => [d, JSON.parse(fs.readFileSync(path.join(live, d, "meta.json")))]));
  const count = Object.fromEntries([1, 2, 3, 4].map(k => [k, fs.readdirSync(path.join(app, `${k}`)).filter(f => f.endsWith(".jpg")).length]));
  const cfg = { tall: layout === "tall", en: lang === "en", scale: proof ? .5 : 1, takes, app: count, cues: film.cues, frames: film.frames };
  const js = buildSync({ entryPoints: [path.join(import.meta.dirname, "cut.ts")], bundle: true, write: false, loader: { ".png": "dataurl", ".svg": "dataurl", ".webp": "dataurl" }, globalName: "CUT", logLevel: "warning",
    define: { CFG: JSON.stringify(cfg), MINUTES: JSON.stringify(Array.from({ length: 168 }, (_, i) => minuteAt(784 + i))) } }).outputFiles[0].text;
  const face = (w, n) => `@font-face{font-family:Shoal;font-weight:${w};src:local("AlibabaPuHuiTi_3_${n.replace(" ", "_")}"),local("Alibaba PuHuiTi 3 ${n}")}`;
  const html = `<!doctype html><meta charset="utf-8"><link rel="icon" href="data:,"><style>${face(800, "95 ExtraBold")}${face(500, "65 Medium")}@font-face{font-family:Mono;font-weight:100 800;src:url(/mono.woff2)}</style><script src="/cut.js"></script>`;
  const files = u => u === "/mono.woff2" ? "app/fonts/jetbrainsmono.woff2" : u.startsWith("/take/") ? path.join(live, u.slice(6)) : u.startsWith("/app/") ? u.slice(1).replace(/^app\/(\d)\/(\d+)\.jpg$/, (_, k, n) => path.join(app, k, `${n.padStart(5, "0")}.jpg`)) : "";
  const server = createServer((q, r) => {
    if (q.method === "POST") { const n = q.url.split("/")[2]; q.pipe(fs.createWriteStream(path.join(dir, `${proof ? "p" : "f"}${n}.jpg`))).on("finish", () => r.end()); return; }
    if (q.url === "/") return r.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(html);
    if (q.url === "/cut.js") return r.writeHead(200, { "content-type": "text/javascript; charset=utf-8" }).end(js);
    const f = files(q.url); if (!f || !fs.existsSync(f)) return r.writeHead(404).end(); r.writeHead(200, { "content-type": TYPES[path.extname(f)] }); fs.createReadStream(f).pipe(r);
  }).listen(0, "127.0.0.1"); await once(server, "listening");
  const pages = [], url = `http://127.0.0.1:${server.address().port}/`, t0 = Date.now(); let done = 0, next = 0, captions;
  const tabs = Math.min(proof ? 2 : 3, list.length), size = proof || only ? 1 : 28;
  await Promise.all(Array.from({ length: tabs }, async () => {
    const p = await cast(url); pages.push(p); captions ??= await p.js("CUT.captions");
    for (let k; (k = next++) * size < list.length;) for (const f of list.slice(k * size, k * size + size)) { await p.js(`CUT.draw(${f})`); if (++done % 112 === 0) console.log(name, `${done}/${list.length}`, Math.round((Date.now() - t0) / 1000) + " 秒"); }
  }));
  if (!proof && !only) {
    await pages[0].js("CUT.draw(238)"); for (let q = 90; q > 30; q -= 5) { const b = Buffer.from((await pages[0].js(`CUT.poster(${q})`)).split(",")[1], "base64"); if (b.length < 240000) { fs.writeFileSync(path.join(dir, "poster.webp"), b); break; } }
    const clock = f => new Date(Math.round(f * 1000 / 30)).toISOString().slice(11, 23);
    fs.writeFileSync(path.join(dir, "film.vtt"), "WEBVTT\n\n" + captions.map(([a, b, c]) => `${clock(a)} --> ${clock(b)}\n${c}\n`).join("\n"));
  }
  for (const p of pages) await p.close(); server.closeAllConnections(); server.close(); console.log(name, "画完", list.length, "帧", Math.round((Date.now() - t0) / 1000), "秒");
}
const run = (cmd, args) => new Promise((ok, no) => spawn(cmd, args, { stdio: ["ignore", "inherit", "inherit"] }).on("exit", c => c ? no(Error(`${cmd} ${c}`)) : ok()));
async function encode(name) {
  const dir = path.join(WORK, name), log = path.join(dir, "x264"), src = ["-hide_banner", "-loglevel", "error", "-y", "-framerate", "30", "-i", `${dir}/f%d.jpg`];
  // 声音 192k 大约 1 MB，剩下的都给画面。压成 AAC 峰值会冒 0.6 dB，先让出一点，成片才不过 -1
  const video = rate => ["-vf", "scale=in_range=pc:out_range=tv:out_color_matrix=bt709,format=yuv420p", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-c:v", "libx264", "-threads", "4", "-preset", "slower", "-aq-mode", "3", "-b:v", rate, "-maxrate", "6M", "-bufsize", "9M", "-passlogfile", log];
  for (let rate = 1730; ; rate -= 40) {
    await run("ffmpeg", [...src, ...video(`${rate}k`), "-pass", "1", "-an", "-f", "null", "/dev/null"]);
    await run("ffmpeg", [...src, "-i", "dist/score/film-mix.wav", ...video(`${rate}k`), "-pass", "2", "-af", "volume=-0.2dB", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", `${dir}/film.mp4`]);
    const bytes = fs.statSync(`${dir}/film.mp4`).size; console.log(name, rate + "k", bytes, "字节"); if (bytes <= 10_000_000) break;
  }
  for (const [a, b] of [["film.mp4", ".mp4"], ["film.vtt", ".vtt"], ["poster.webp", "-poster.webp"]]) fs.copyFileSync(path.join(dir, a), path.join(OUT, name + b));
}
if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  const names = ["wide-zh", "tall-zh", "wide-en", "tall-en"].filter(n => want.every(a => n.split("-").includes(a)));
  if (!encodeOnly) {
    const user = fs.mkdtempSync(path.join(os.tmpdir(), "shoal-film-")), c = await launchChrome(user, ["--disable-background-networking", "--force-color-profile=srgb", "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"]), cdp = new CdpClient(c.wsUrl); await cdp.connect();
    try {
      const cast = async url => { const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank", newWindow: true }), { sessionId: s } = await cdp.send("Target.attachToTarget", { targetId, flatten: true }), js = e => evalIn(cdp, s, e); await cdp.send("Page.enable", {}, s); await cdp.send("Runtime.enable", {}, s); await cdp.send("Page.navigate", { url }, s); for (let i = 0; i < 200 && !(await js("typeof CUT!=='undefined'").catch(() => false)); i++) await new Promise(f => setTimeout(f, 50)); await js("CUT.init()"); return { js, close: () => cdp.send("Target.closeTarget", { targetId }) }; };
      for (const n of names) await draw(cast, n);
    } finally { cdp.close(); c.proc.kill("SIGKILL"); await new Promise(f => setTimeout(f, 200)); fs.rmSync(user, { recursive: true, force: true, maxRetries: 5 }); }
  }
  for (const n of names) { if (!proof && !only) await encode(n); if (!only) execFileSync("python3", [path.join(import.meta.dirname, "sheet.py"), n, proof ? "p" : "f", samples.join(",")]); }
  process.exit(0);
}
