import { copyFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build as esbuild } from "esbuild";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const phoneSrc = path.join(rootDir, "phone", "src");
const phoneDist = path.join(rootDir, "phone", "dist");
const captureDir = path.join(rootDir, "shell", "capture");
const captureDist = path.join(captureDir, "dist");

export async function buildAll() {
  await mkdir(phoneDist, { recursive: true });
  await mkdir(captureDist, { recursive: true });

  await Promise.all([
    esbuild({
      entryPoints: [path.join(phoneSrc, "main.ts")],
      outfile: path.join(phoneDist, "phone.js"),
      bundle: true,
      format: "iife",
      platform: "browser",
      target: ["safari15", "chrome100"],
      loader: { ".png": "dataurl", ".svg": "dataurl" },
      minify: true,
      legalComments: "none",
    }),
    esbuild({
      entryPoints: [path.join(phoneSrc, "style.css")],
      outfile: path.join(phoneDist, "phone.css"),
      bundle: true,
      minify: true,
    }),
    ...["index.html", "manifest.webmanifest"].map((file) => copyFile(path.join(phoneSrc, file), path.join(phoneDist, file))),
    ...[180, 192, 512].map((size) => copyFile(path.join(phoneSrc, "icons", `icon-${size}.png`), path.join(phoneDist, `icon-${size}.png`))),
    esbuild({
      entryPoints: [path.join(captureDir, "capture.ts")],
      outfile: path.join(captureDist, "capture.js"),
      bundle: true,
      format: "iife",
      platform: "browser",
      target: ["chrome110"],
      minify: false,
    }),
  ]);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await buildAll();
  console.log("built phone/dist and shell/capture/dist");
}
