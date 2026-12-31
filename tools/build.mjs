// 编译界面、手机网页、采集窗口、后台和外壳。--watch 时界面边改边编，--app 只编界面。
import { copyFile, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build, context } from "esbuild";
import { buildAll as buildPhone } from "../phone/build.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), at = (...p) => path.join(root, ...p), watch = process.argv.includes("--watch"), only = process.argv.includes("--app");

async function page() {
  const images = at("app/dist/img");
  await mkdir(images, { recursive: true });
  for (const file of ["ShoalSerif-OFL.txt", "JetBrainsMono-OFL.txt"]) {
    await copyFile(at("app/fonts", file), at("app/dist", file));
  }
  const license = (await readFile(at("app/src/ascii-sharks/LICENSE"), "utf8")).replaceAll("--", "- -");
  const build = process.env.SHARK_BUILD;
  if (build && !/^\d{8}\.\d{4}$/.test(build)) throw Error("构建号须采用年月日.时分");
  const { version } = JSON.parse(await readFile(at("package.json"), "utf8"));
  const stamp = `<meta name="shoal-version" content="${version}">` + (build ? `<meta name="shoal-build" content="${build}">` : "");
  const html = await readFile(at("app/index.html"), "utf8");
  await writeFile(at("app/dist/index.html"), html.replace("</head>", stamp + "</head>").replace("/*LICENSE*/", () => license));
}
const appFonts = {
  name: "app-fonts",
  setup(builder) {
    // 以本轮实际产物为准，监听重建时也清掉已撤下的字体。
    builder.onEnd(async ({ errors, metafile }) => {
      if (errors.length || !metafile) return;
      const images = at("app/dist/img");
      const outputs = new Set(Object.keys(metafile.outputs).map(file => path.resolve(file)));
      for (const file of await readdir(images)) {
        const asset = path.join(images, file);
        if (file.endsWith(".woff2") && !outputs.has(asset)) await rm(asset, { force: true });
      }
    });
  },
};
const app = {
  plugins: [appFonts], metafile: true,
  entryPoints: [at("app/src/main.ts")], outdir: at("app/dist"), entryNames: "main", bundle: true, format: "iife", platform: "browser", target: ["chrome130"], minify: !watch, legalComments: "none", logLevel: "warning",
  loader: { ".png": "dataurl", ".svg": "dataurl", ".webp": "file", ".woff2": "file" }, assetNames: "img/[name]", publicPath: "/",
};
/** 后台打成一个文件，装进应用里时不用带 node_modules。 */
const hub = { entryPoints: [at("hub/src/index.ts")], outfile: at("hub/dist/hub.mjs"), bundle: true, format: "esm", platform: "node", target: ["node22"], logLevel: "warning", banner: { js: 'import { createRequire as __r } from "node:module"; const require = __r(import.meta.url);' } };
const shell = { entryPoints: [at("shell/src/main.ts"), at("shell/src/preload.ts"), at("shell/src/far-pre.ts"), at("shell/src/eye.ts")], outdir: at("shell/dist"), bundle: true, format: "cjs", outExtension: { ".js": ".cjs" }, platform: "node", target: ["node22"], external: ["electron"], logLevel: "warning" };

await page(); if (!only) await buildPhone();
if (only) await build(app); else if (watch) { const c = await context(app); await c.watch(); console.log("app: watching"); } else { await build(app); await build(hub); await copyFile(at("hub/src/engine/mcp.cjs"), at("hub/dist/mcp.cjs")); await build(shell); console.log("built app, phone, capture, hub, shell"); }
