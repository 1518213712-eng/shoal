// 编译官网到 site/dist。中文直接写进页面，没有 JS 也读得到；英文另出一页 en/，分享出去才有英文的图。
import { cp, copyFile, mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { tmpdir } from "node:os";
import { changelog, published } from "./src/page/changelog.mjs";
import { build } from "esbuild";
import { buildLive } from "./src/live/build.mjs";
import { files as appShots, pocket } from "./src/page/pocket.mjs";

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, ".."), at = (...p) => path.join(here, ...p);
const goal = process.argv.includes("--out") ? path.resolve(process.argv[process.argv.indexOf("--out") + 1]) : at("dist");
// 先编在旁边，全部成了再换上去：中途失败时上一版还在
const out = path.join(root, "dist", `.site-${process.pid}`);
const releaseIndex = process.argv.indexOf("--release"), file = process.argv[releaseIndex + 1];
const releaseFile = releaseIndex >= 0 && file && !file.startsWith("--") ? path.resolve(file) : at("release.json");
const HOME = "https://1518213712-eng.github.io/shoal/";
const exists = (p) => stat(p).then(() => true, () => false);
const esc = (s) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;");
const loader = { ".png": "file", ".svg": "file", ".webp": "file", ".woff2": "file" };

if (path.basename(goal) !== "dist" && !goal.includes("site-look") && !goal.startsWith(tmpdir())) throw Error("输出目录不对 " + goal);
process.on("uncaughtException", async (e) => { console.error("没编成，上一版没动。第一条报错才是原因，最后停在：" + e.message); await new Promise((ok) => setTimeout(ok, 400)); await rm(out, { recursive: true, force: true, maxRetries: 5 }).catch(() => {}); process.exit(1); });
const release = JSON.parse(await readFile(releaseFile, "utf8")), page = await readFile(at("index.html"), "utf8");
const logs = published(JSON.parse(await readFile(at("changelog.json"), "utf8")), releaseIndex >= 0 ? release : null);
await rm(out, { recursive: true, force: true }); await mkdir(path.join(out, "img"), { recursive: true });
await build({ entryPoints: [at("src/main.ts")], outdir: out, entryNames: "main", bundle: true, format: "iife", target: ["chrome120", "safari17"], minify: true, legalComments: "none", logLevel: "warning", loader, assetNames: "img/[name]", publicPath: "" });

// 文案和颜色跟页面脚本用同一份，在这里先跑一遍取出来
const probe = path.join(tmpdir(), `shoal-words-${process.pid}.mjs`);
await build({ stdin: { contents: 'export {t,setLang,FAQ,KIN,SIX,BEATS} from "./i18n";export {sheet} from "./page/theme";export {HUES} from "../../shared/waters";export {LOG,clockOf} from "./page/night";export {VENDORS} from "./vendors"', resolveDir: at("src") }, outfile: probe, bundle: true, format: "esm", platform: "node", logLevel: "warning", loader: { ...loader, ".png": "empty", ".svg": "empty" } });
const { t, setLang, FAQ, KIN, SIX, BEATS, sheet, LOG, clockOf, VENDORS, HUES } = await import(pathToFileURL(probe).href); await rm(probe, { force: true });

const shots = await pocket();
const license = await readFile(path.join(root, "app/src/ascii-sharks/LICENSE"), "utf8");
function render(lang, log = false) {
  setLang(lang); const up = (lang === "en" ? "../" : "") + (log ? "../" : "");
  let html = page.replace('<html lang="zh-CN"', lang === "en" ? '<html lang="en" data-lang="en"' : '<html lang="zh-CN"').replace('data-root=""', `data-root="${up}"`);
  if (log) {
    html = html.slice(0, html.indexOf("</head>"))
      .replace("<html ", "<html data-log ")
      .replace(/(<title data-t=")[^"]+/, "$1更新日志 · 群游 Shoal")
      .replace(/(property="og:title" data-t-content=")[^"]+/, "$1更新日志 · 群游 Shoal")
      .replaceAll(/(description" data-t-content=")[^"]+/g, "$1查看群游每个公开版本的新增功能、改进和修复。")
      + `<meta property="og:url" content="${HOME}${lang === "en" ? "en/" : ""}changelog/">\n</head>\n`
      + changelog(logs, lang, t, esc);
  } else {
    html = html.replace("{{faq}}", () => FAQ.map(([q, a]) => `<details><summary data-t="${esc(q)}"></summary><p data-t="${esc(a)}"></p></details>`).join(""));
    // 没有 JS 时这几块也要有内容：六件事、夜里的经过、九家各是什么鱼
    html = html.replace("{{beats}}", () => BEATS.filter(([id]) => shots[id]).map(([id, a, b]) => `<div class="beat" data-beat="${id}"><div class="crop" data-from="${shots[id]}"><img data-app="${id}" src="${up}img/app-${id}-${lang}.webp" loading="lazy" alt="" data-t-alt="${esc(a)}"></div><b data-t="${esc(a)}"></b><span data-t="${esc(b)}"></span></div>`).join(""));
    html = html.replace(/(<div class="six"[^>]*>)<\/div>/, (_, a) => a + SIX.map(([, b, c]) => `<div><b data-t="${b}"></b><span data-t="${c}"></span></div>`).join("") + "</div>");
    html = html.replace('<ol class="log"></ol>', () => `<ol class="log">${LOG.map(([m, s]) => `<li><time>${clockOf(m)}</time><span data-t="${s}"></span></li>`).join("")}</ol>`);
    html = html.replace("{{noscript}}", () => VENDORS.map((v, i) => `${esc(t(v.name))} · ${esc(t(KIN[i][0]))}`).join("<br>") + (lang === "zh" ? "<br><a href=\"en/\">English</a>" : "<br><a href=\"../\">中文</a>"));
    for (const k of ["mac", "iphone"]) { const p = release[k]; if (!p?.version || !p.url) continue; html = html.replace(`data-meta="${k}"></small>`, () => `data-meta="${k}">${esc([p.version, p.size, t("{os} 以上", { os: p.minOS }), p.arch && t(p.arch)].filter(Boolean).join(" · "))}</small>`).replace(new RegExp(`(data-get="${k}"[^>]*?)href="[^"]*"`, "g"), (_, a) => `${a}href="${esc(p.url)}"`); }
  }
  html = html.replace(/data-t="([^"]*)"([^>]*)><\//g, (_, s, rest) => `data-t="${s}"${rest}>${esc(t(s.replaceAll("&quot;", '"').replaceAll("&amp;", "&")))}</`).replace(/data-t-content="([^"]*)"/g, (_, s) => `data-t-content="${s}" content="${esc(t(s))}"`).replace(/alt="" data-t-alt="([^"]*)"/g, (_, s) => `alt="${esc(t(s))}" data-t-alt="${s}"`);
  html = html.replace(/data-still="([^"]+)"/g, (_, n) => `data-still="${n}" src="${up}img/${n}-${lang}-night.webp" loading="lazy"`).replace('data-art="giant"', `data-art="giant" src="${up}img/giant.webp" loading="lazy"`);
  html = html.replace('id="phone-dev" data-w="414" data-h="868"><div class="slab"></div><div class="case"><div class="scr"><img class="still"', `id="phone-dev" data-w="414" data-h="868"><div class="slab"></div><div class="case"><div class="scr"><noscript><img src="${up}img/phone-ask-${lang}-night.webp" alt=""></noscript><img class="still"`);
  html = html.replace(/(id="mac"[\s\S]*?<div class="scr">)(<img class="still")/, (_, a, b) => `${a}<noscript><img src="${up}img/mac-ask-${lang}-night.webp" alt=""></noscript>${b}`);
  if (up) html = html.replaceAll(/(href|src)="(media\/|main\.|LICENSE|Noto)/g, `$1="${up}$2`);
  return html.replace("/*{{tints}}*/", sheet() + "\n" + HUES.flatMap((h) => ["night", "day"].map((n) => `[data-hue=${h}][data-theme=${n === "night" ? "black" : "white"}] .sea-still{background-image:url(${up}img/sea-${h}-${n}.webp)}`)).join("\n")).replace("/*{{release}}*/", () => `window.RELEASE=${JSON.stringify(release)};window.SHOTS=${JSON.stringify(shots)};`).replace("{{og}}", `${HOME}img/og-${lang}.jpg`).replace("</head>", `<!-- ascii-sharks license\n${license.replaceAll("--", "- -")}\n-->\n</head>`);
}
for (const lang of ["zh", "en"]) {
  const dir = lang === "en" ? path.join(out, "en") : out;
  await mkdir(path.join(dir, "changelog"), { recursive: true });
  await writeFile(path.join(dir, "index.html"), render(lang));
  await writeFile(path.join(dir, "changelog/index.html"), render(lang, true));
}

await cp(at("src/stills"), path.join(out, "img"), { recursive: true });
for (const f of await appShots()) await copyFile(f, path.join(out, "img", "app-" + path.basename(f)));
// 屏里那边出了同名的静图就用那边的
if (await exists(at("src/live/stills"))) for (const f of await readdir(at("src/live/stills"))) if (/\.(webp|png|jpg)$/.test(f)) { await copyFile(at("src/live/stills", f), path.join(out, "img", f.replace("mac-start-", "mac-typed-").replace("mac-end-", "mac-story-"))); }
// 开场那一刻手机上的画面还没单独出图，就先用聊天那张
for (const l of ["zh", "en"]) for (const n of ["night", "day"]) if (!(await exists(path.join(out, "img", `phone-start-${l}-${n}.webp`)))) await copyFile(path.join(out, "img", `phone-talk-${l}-${n}.webp`), path.join(out, "img", `phone-start-${l}-${n}.webp`));
await mkdir(path.join(out, "media/film"), { recursive: true }); await copyFile(at("media/icon.webp"), path.join(out, "media/icon.webp"));
let films = 0; for (const cut of ["wide", "tall"]) for (const l of ["zh", "en"]) for (const tail of [".mp4", ".vtt", "-poster.webp"]) { const f = `${cut}-${l}${tail}`; if (await exists(at("media/film", f))) { await copyFile(at("media/film", f), path.join(out, "media/film", f)); films += tail === ".mp4"; } }
await copyFile(path.join(root, "app/src/ascii-sharks/LICENSE"), path.join(out, "LICENSE-ascii-sharks.txt")); await copyFile(path.join(root, "app/fonts/JetBrainsMono-OFL.txt"), path.join(out, "JetBrainsMono-OFL.txt")); await copyFile(path.join(root, "app/fonts/ShoalSerif-OFL.txt"), path.join(out, "ShoalSerif-OFL.txt")); await copyFile(at("fonts/NotoSansSC-OFL.txt"), path.join(out, "NotoSansSC-OFL.txt"));
const live = await buildLive(out);
await rm(goal, { recursive: true, force: true }); await mkdir(path.dirname(goal), { recursive: true }); await rename(out, goal);
console.log(`site 已编到 ${path.relative(root, goal)}：短片 ${films}/4，屏里的真软件 ${live.files} 个文件`);
