// 把两块屏打进 <out>/live/：mac.html、phone.html 是真界面，live.js 是总导演，zh.json、en.json 是录像。
// 不改 app/ 和 phone/ 的源码；要换掉的只有「怎么连后台」「碰磁盘和进程」那几处，都在打包时换。
import { cp, copyFile, mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, "../../.."), at = (...p) => path.join(here, ...p), top = (...p) => path.join(root, ...p);
const target = ["chrome120", "safari17"], common = { bundle: true, minify: true, legalComments: "none", logLevel: "warning", target };
const files = async (dir) => (await readdir(dir).catch(() => [])).filter((f) => !f.startsWith("."));

/** 后台的换算代码引到的、只有 Node 里才有的东西，都指到 stub.ts。 */
const inside = { name: "in-memory", setup(b) {
  b.onResolve({ filter: /^(\.\/store|\.\.\/pool\/store)$/ }, a =>
    path.resolve(a.resolveDir, a.path) === top("hub/src/pool/store") ? { path: at("stub.ts") } : undefined);
  b.onResolve({ filter: /^(node:.*|\.\.\/carry(\/files|\/link)?|\.\.\/power\/actions|\.\.\/language|\.\/desk-files)$/ }, (a) => a.importer.includes(`${path.sep}hub${path.sep}`) ? { path: at("stub.ts") } : undefined);
} };
/** 手机网页：连电脑那一层换成 frame/client.ts；水的光照文件和 phone/build.mjs 一样按文字读。 */
const phone = { name: "phone", setup(b) {
  b.onResolve({ filter: /(^|\/)client$/ }, (a) => a.importer.includes(`${path.sep}phone${path.sep}src`) ? { path: at("frame/client.ts") } : undefined);
  b.onResolve({ filter: /app\/src\/deep\.ts\?raw$/ }, () => ({ path: top("app/src/deep.ts"), namespace: "light" }));
  b.onLoad({ filter: /deep\.ts$/, namespace: "light" }, async (a) => ({ contents: await readFile(a.path, "utf8"), loader: "text" }));
} };
/** 大图换成压小的那份，尺寸在屏里看不出差别。 */
const small = { name: "small", setup(b) { b.onLoad({ filter: /\.webp$/ }, async (a) => { const f = at("img", path.basename(a.path)); return { contents: await readFile(await stat(f).then(() => f, () => a.path)), loader: "file" }; }); } };
/** 正文字体只带录像里用到的字；界面字体本来就是找系统里装的，这里不找，人人看到的一样。 */
const FACES = `@font-face{font-family:"Shark Serif";font-weight:400 500;font-display:block;src:url("f/serif-400.woff2") format("woff2")}@font-face{font-family:"Shark Serif";font-weight:600 700;font-display:block;src:url("f/serif-600.woff2") format("woff2")}@font-face{font-family:"Shark Mono";font-weight:100 800;font-display:block;src:url("f/mono.woff2") format("woff2")}`;
const fonts = { name: "fonts", setup(b) {
  b.onLoad({ filter: /app\/src\/fonts\.css$/ }, () => ({ contents: FACES, loader: "css" }));
  b.onResolve({ filter: /^f\/.*woff2$/ }, (a) => ({ path: a.path, external: true }));
} };

/** 打好了才换上去：界面的源码正改到一半时，不把上一份好的抹掉。 */
export async function buildLive(out) {
  const dir = path.join(out, "live"), tmp = path.join(out, `.live-${process.pid}`);
  try { const r = await pack(tmp); await rm(dir, { recursive: true, force: true }); await rename(tmp, dir); return r; } finally { await rm(tmp, { recursive: true, force: true }); }
}
async function pack(dir) {
  const put = (f, s) => writeFile(path.join(dir, f), s);
  await mkdir(path.join(dir, "f"), { recursive: true });
  const shots = (await files(at("shots"))).filter((f) => f.endsWith(".webp"));
  const system = await readFile(at("frame/system.css"), "utf8");
  await Promise.all([
    build({ ...common, entryPoints: [at("frame/boot.ts")], outfile: path.join(dir, "boot.js"), format: "iife" }),
    build({ ...common, entryPoints: [at("brain.ts")], outfile: path.join(dir, "live.js"), format: "esm", inject: [at("globals.ts")], plugins: [inside], define: { SHOTS: JSON.stringify(shots.map((f) => f.slice(0, -5))) } }),
    build({ ...common, entryPoints: [at("frame/mac.ts")], outdir: dir, entryNames: "mac", format: "iife", plugins: [small, fonts], loader: { ".png": "dataurl", ".svg": "dataurl", ".woff2": "file" }, assetNames: "img/[name]" }),
    build({ ...common, entryPoints: [at("frame/phone.ts")], outdir: dir, entryNames: "phone", format: "iife", plugins: [phone], loader: { ".png": "dataurl", ".svg": "dataurl" } }),
    (async () => {
      const css = (await readFile(top("phone/src/style.css"), "utf8")) + (await readFile(top("phone/src/look/look.css"), "utf8")) + FACES.replace(/@font-face\{font-family:"Shark Mono".*$/, "");
      // 状态栏和底部横条由我们画，给它们让的位置也得由我们说：浏览器只在真手机全屏时才报
      const r = await build({ ...common, stdin: { contents: css.replace(/env\(safe-area-inset-(\w+)(,\s*0px)?\)/g, "var(--live-$1,0px)") + system, resolveDir: top("phone/src"), loader: "css" }, plugins: [fonts], write: false, outfile: "x.css" });
      await put("phone.css", r.outputFiles[0].text);
    })(),
    ...["zh", "en"].map(async (l) => put(`${l}.json`, JSON.stringify(JSON.parse(await readFile(at(`${l}.json`), "utf8"))))),
    ...(await files(at("fonts"))).map((f) => copyFile(at("fonts", f), path.join(dir, "f", f))),
    shots.length && cp(at("shots"), path.join(dir, "shots"), { recursive: true }),
  ]);
  await put("mac.css", (await readFile(path.join(dir, "mac.css"), "utf8")) + system);
  const license = await readFile(top("app/src/ascii-sharks/LICENSE"), "utf8");
  const mac = (await readFile(top("app/index.html"), "utf8")).replace("/main.css", "mac.css").replace(/<link rel="icon"[^>]*>/, '<script src="boot.js"></script>').replace("/main.js", "mac.js").replace("/*LICENSE*/", () => license);
  const web = (await readFile(top("phone/src/index.html"), "utf8")).replace(/\s*<link rel="(manifest|apple-touch-icon)"[^>]*>/g, "").replace(/<link rel="stylesheet"[^>]*>/, '<link rel="stylesheet" href="phone.css"><script src="boot.js"></script>').replace(/src="[./]*phone\.js"/, 'src="phone.js"');
  if (!mac.includes("mac.js") || !mac.includes("boot.js") || !web.includes("phone.js") || !web.includes("boot.js")) throw Error("界面的 HTML 变了，屏里的真软件接不上");
  await put("mac.html", mac); await put("phone.html", web);
  let count = 0, bytes = 0;
  const walk = async (d) => { for (const e of await readdir(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) await walk(p); else { count++; bytes += (await stat(p)).size; } } };
  await walk(dir); return { files: count, bytes };
}
