// 重出静图、分享图和 README 的主图：node site/src/page/art.mjs [sea] [share] [hero]，不写就全出。要本机 Chrome 和 cwebp。
// 分享图和主图里的两块屏用 site/media/shots/ 的 team 和 iphone 那两组，先跑 site/tools/capture.sh。
import { build } from "esbuild"; import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises"; import { execFileSync } from "node:child_process"; import { tmpdir } from "node:os"; import path from "node:path";
import { chrome } from "../../tools/ocean/chrome.mjs";
const here = import.meta.dirname, out = path.join(here, "../stills"), tmp = await mkdtemp(path.join(tmpdir(), "shoal-art-"));
const js = (await build({ entryPoints: [path.join(here, "art.ts")], bundle: true, write: false, format: "iife", loader: { ".png": "empty", ".svg": "empty" } })).outputFiles[0].text;
const save = async (name, data, q = 72) => { const f = path.join(tmp, name + ".png"); await writeFile(f, Buffer.from(data, "base64")); execFileSync("cwebp", ["-quiet", "-q", String(q), "-m", "5", "-alpha_q", "80", f, "-o", path.join(out, name + ".webp")]); };
const parts = process.argv.slice(2), want = (k) => !parts.length || parts.includes(k), shots = path.join(here, "../../media/shots");
const url = async (f) => `data:image/webp;base64,${(await readFile(path.join(shots, f))).toString("base64")}`;
const FONT = `"Alibaba PuHuiTi 3.0",-apple-system,"PingFang SC",sans-serif`;
/** 两块屏的外框：Mac 一个窗口，iPhone 一圈黑边。宽由外面给，高照截图。 */
const screens = (mac, phone, m, p) => `<style>.m,.f{position:absolute}.m{left:${m.x}px;top:${m.y}px;width:${m.w}px;border-radius:${m.w * .011}px;box-shadow:0 0 0 1px #ffffff2e,0 ${m.w * .03}px ${m.w * .07}px #02061a8c}.f{left:${p.x}px;top:${p.y}px;width:${p.w}px;padding:${p.w * .028}px;border-radius:${p.w * .16}px;background:#0a0b0f;box-shadow:inset 0 0 0 1px #5a5f6d,0 ${p.w * .08}px ${p.w * .24}px #02061aa6}.f img{display:block;width:100%;border-radius:${p.w * .134}px}</style><img class="m" src="${mac}"><div class="f"><img src="${phone}"></div>`;
try { await chrome(async ({ call, ev, errors }) => {
  const stage = async (w, h, back, lang, html) => {
    await call("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: false });
    await ev(`document.documentElement.lang="${lang}";document.body.innerHTML=${JSON.stringify(`<style>*{box-sizing:border-box;margin:0}body{position:relative;width:${w}px;height:${h}px;overflow:hidden;background:url(data:image/png;base64,${back});font-family:${FONT};color:#fff}</style>${html}`)};Promise.all([...document.images].map(i=>i.decode())).then(()=>1)`);
  };
  await call("Emulation.setDeviceMetricsOverride", { width: 1200, height: 630, deviceScaleFactor: 1, mobile: false }); await ev(js + ";1");
  if (want("sea")) {
    const big = `[["claude",{x:1325,y:235,len:520,dir:[-1,.05],z:.5,roll:.72,deep:2.6}],["antigravity",{x:90,y:820,len:300,dir:[1,-.2],deep:5}],["codex",{x:1500,y:760,len:300,dir:[-1,-.1],deep:4}]]`;
    for (const hue of await ev("art.HUES")) for (const n of [true, false]) await save(`sea-${hue}-${n ? "night" : "day"}`, await ev(`art.water("${hue}",${n},1600,1000,${big},46,undefined,[0,70,1600,500])`), 60);
    const ids = await ev("art.ids"); for (let i = 0; i < ids.length; i++) await save("shark-" + ids[i], await ev(`art.shark(${i})`), 76);
    await save("giant", await ev("art.swarm()"), 74); console.log("底图和鱼好了");
  }
  // 分享图：一句话，底下是两块屏，鱼让开字和屏
  if (want("share")) {
    const icon = (await readFile(path.join(here, "../../media/icon.webp"))).toString("base64"), back = await ev(`art.water("abyss",true,1200,630,[["claude",{x:730,y:50,len:300,dir:[-1,.03]}],["codex",{x:1080,y:92,len:230,dir:[-1,0],deep:3}],["antigravity",{x:60,y:330,len:210,dir:[1,-.1],deep:5}]],30)`);
    for (const [l, line, size] of [["zh", "一句话，放出一群 AI。", 64], ["en", "One prompt. A whole shoal of agents.", 48]]) {
      await stage(1200, 630, back, l, `<style>h1{position:absolute;left:48px;top:86px;font-size:${size}px;line-height:1.1;letter-spacing:-.03em;font-weight:600;text-shadow:0 2px 26px #0a1a5a,0 0 8px #0a1a5a}p{position:absolute;left:50px;top:28px;display:flex;align-items:center;gap:12px;font-size:26px;font-weight:600}p img{width:38px;border-radius:9px}</style><p><img src="data:image/webp;base64,${icon}">${l === "zh" ? "群游 Shoal" : "Shoal"}</p><h1>${line}</h1>` + screens(await url(`team-${l}-black.webp`), await url(`iphone-${l}-black.webp`), { x: 48, y: 196, w: 860 }, { x: 860, y: 150, w: 270 }));
      const { data } = await call("Page.captureScreenshot", { format: "jpeg", quality: 88 }); await writeFile(path.join(out, `og-${l}.jpg`), Buffer.from(data, "base64"));
    }
  }
  // README 最上面那张：左边 Mac，右边 iPhone，后面是官网那片水
  if (want("hero")) for (const night of [true, false]) {
    const tone = night ? "black" : "white", back = await ev(`art.water("abyss",${night},1800,1160,[["claude",{x:1180,y:84,len:470,dir:[-1,.03]}],["codex",{x:330,y:78,len:330,dir:[1,.04],deep:3}],["antigravity",{x:250,y:1085,len:380,dir:[1,-.06],deep:2}],["grok",{x:1010,y:1090,len:330,dir:[-1,-.05],deep:2}]],40)`);
    for (const l of ["zh", "en"]) {
      await stage(1800, 1160, back, l, screens(await url(`team-${l}-${tone}.webp`), await url(`iphone-${l}-${tone}.webp`), { x: 56, y: 150, w: 1370 }, { x: 1330, y: 226, w: 400 }));
      const { data } = await call("Page.captureScreenshot", { format: "png" }), f = path.join(tmp, "hero.png"), to = path.join(shots, `hero-${l}-${tone}.webp`); await writeFile(f, Buffer.from(data, "base64"));
      for (let q = 84; q >= 40; q -= 4) { execFileSync("cwebp", ["-quiet", "-q", String(q), "-m", "6", "-sharp_yuv", f, "-o", to]); if ((await stat(to)).size <= 300_000) { console.log(path.basename(to), q); break; } }
    }
  }
  if (errors.length) console.log(errors);
}); } finally { await rm(tmp, { recursive: true, force: true }); }
