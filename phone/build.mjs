import { mobile } from "../tools/mobile.mjs";
import { copyFile, mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build as esbuild } from "esbuild";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const phoneSrc = path.join(rootDir, "phone", "src");
const phoneDist = path.join(rootDir, "phone", "dist");
const captureDir = path.join(rootDir, "shell", "capture");
const captureDist = path.join(captureDir, "dist");

export async function buildAll(captureOut = captureDist) {
  await mobile();
  await mkdir(phoneDist, { recursive: true });
  if (captureOut) await mkdir(captureOut, { recursive: true });

  const css = (await readFile(path.join(rootDir, "app/src/fonts.css"), "utf8"))
    .match(/@font-face\s*\{[^}]+\}/g).filter(rule => !rule.includes("Shark Mono"))
    .join("\n").replaceAll("../fonts/slices/", "/f/");
  const slices = Array.from(css.matchAll(/"\/f\/([\w-]+\.woff2)"/g), m => m[1]);
  await mkdir(path.join(phoneDist, "f"), { recursive: true });
  await Promise.all([
    ...slices.map(file => copyFile(path.join(rootDir, "app/fonts/slices", file), path.join(phoneDist, "f", file))),
    esbuild({entryPoints:[path.join(phoneSrc,"sw.ts")],outfile:path.join(phoneDist,"sw.js"),bundle:true,minify:true,target:"safari15"}),
    esbuild({
      entryPoints: [path.join(phoneSrc, "main.ts")],
      define: { SHOAL_VERSION: JSON.stringify(JSON.parse(await readFile(path.join(rootDir, "package.json"), "utf8")).version) },
      outfile: path.join(phoneDist, "phone.js"),
      bundle: true,
      format: "iife",
      platform: "browser",
      target: ["safari15", "chrome100"],
      plugins: [{ name: "desktop-light", setup(build) {
        build.onResolve({ filter: /^\.\.\/\.\.\/\.\.\/app\/src\/deep\.ts\?raw$/ }, () =>
          ({ path: path.join(rootDir, "app/src/deep.ts"), namespace: "light" }));
        build.onLoad({ filter: /deep\.ts$/, namespace: "light" }, async ({ path }) =>
          ({ contents: await readFile(path, "utf8"), loader: "text" }));
      }}],
      loader: { ".png": "dataurl", ".svg": "dataurl" },
      minify: true,
      legalComments: "none",
    }),
    esbuild({
      stdin: { contents: (await readFile(path.join(phoneSrc, "style.css"), "utf8")) + (await readFile(path.join(phoneSrc, "look/look.css"), "utf8")) + css, resolveDir: phoneSrc, loader: "css" },
      external: ["/f/*"],
      outfile: path.join(phoneDist, "phone.css"),
      bundle: true,
      minify: true,
    }),
    ...["index.html", "manifest.webmanifest"].map((file) => copyFile(path.join(phoneSrc, file), path.join(phoneDist, file))),
    ...[180, 192, 512].map((size) => copyFile(path.join(phoneSrc, "icons", `icon-${size}.png`), path.join(phoneDist, `icon-${size}.png`))),
    captureOut && esbuild({
      entryPoints: [path.join(captureDir, "capture.ts")],
      outfile: path.join(captureOut, "capture.js"),
      bundle: true,
      format: "iife",
      platform: "browser",
      target: ["chrome110"],
      minify: false,
    }),
  ]);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await buildAll(null);
  console.log("built phone/dist");
}
