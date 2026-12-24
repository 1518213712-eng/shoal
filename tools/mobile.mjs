import { readFile, writeFile, mkdir, rm } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { transform } from "esbuild";
import { look } from "./look.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = file => readFile(resolve(root, file), "utf8");
/** 图标两端一套：桌面 bits.ts 里的原样拿来，手机才有的写在 product/mobile/icons.json。都是 16 格的线条。 */
async function shapes() {
  const desk = (await read("app/src/bits.ts")).split("const P:")[1].split("};")[0], own = JSON.parse(await read("product/mobile/icons.json"));
  const all = Object.fromEntries([...desk.matchAll(/(\w+): "([^"]+)"/g)].map(m => [m[1], m[2]]));
  for (const key of Object.keys(own)) if (all[key]) throw Error("桌面已经有 " + key);
  return Object.assign(all, own);
}
export async function mobile(swift) {
  const json = async name => JSON.parse(await read("product/mobile/" + name + ".json"));
  const { code } = await transform(await read("shared/waters.ts"), { loader: "ts" });
  const { TINTS } = await import("data:text/javascript," + encodeURIComponent(code));
  const { remote, ui: common } = await json("words"), app = JSON.parse(await read(swift ? resolve(dirname(resolve(swift)), "../../words.json") : "ios/words.json")), ui = { ...common, ...app };
  // 两份词典各有人写，同一句话译成两样就停下来
  for (const key of Object.keys(app)) if (common[key] && common[key] !== app[key]) throw Error(key);
  const skin = look(TINTS), shape = await json("look"), icons = await shapes();
  const values = { tokens: await json("tokens"), pool: await json("pool"), look: { ...shape, ...skin }, icons, remote, ui, waters: TINTS };
  for (const [key, value] of Object.entries(remote.zh)) {
    const en = remote.en[key];
    if (!en || typeof value !== typeof en || Array.isArray(value) && value.length !== en.length) throw Error(key);
  }
  for (const [key, value] of Object.entries(ui)) if (!value || /\p{Script=Han}/u.test(value)) throw Error(key);
  const header = "// 由 tools/mobile.mjs 生成，请改 product/mobile 和 shared/waters.ts。\n";
  const line = ([key, value]) => "export const " + key + " = " + JSON.stringify(value, null, 2) + ";\n";
  // App 那份单独生成，不去碰网页这份：两边常常同时有人在改
  if (!swift) return writeFile(resolve(root, "phone/src/gen.ts"), header + Object.entries(values).map(line).join(""));
  await mkdir(dirname(resolve(swift)), { recursive: true });
  // App 用资源目录里的矢量图，名字前面加 ic-
  const box = resolve(dirname(resolve(swift)), "../Assets.xcassets/icons"), file = (name, text) => writeFile(resolve(box, name), text);
  await rm(box, { recursive: true, force: true });
  await mkdir(box, { recursive: true });
  await file("Contents.json", JSON.stringify({ info: { author: "xcode", version: 1 } }));
  for (const [key, d] of Object.entries(icons)) {
    await mkdir(resolve(box, `ic-${key}.imageset`));
    await file(`ic-${key}.imageset/ic-${key}.svg`, `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16"><path d="${d}" fill="none" stroke="#000" stroke-width="1.500" stroke-linecap="round" stroke-linejoin="round"/></svg>\n`);
    await file(`ic-${key}.imageset/Contents.json`, JSON.stringify({ images: [{ idiom: "universal", filename: `ic-${key}.svg` }], info: { author: "xcode", version: 1 }, properties: { "preserves-vector-representation": true, "template-rendering-intent": "template" } }));
  }
  const literal = value => value && typeof value === "object" && !Array.isArray(value)
    ? "[" + Object.entries(value).map(([k, v]) => JSON.stringify(k) + ": " + literal(v)).join(",\n") + "]"
    : JSON.stringify(value);
  const fields = (obj, pad) => Object.entries(obj).map(([k, v]) =>
    !Array.isArray(v) && typeof v === "object"
      ? pad + "enum " + k + " {\n" + fields(v, pad + "  ") + pad + "}\n"
      : pad + "static let `" + k + "` = " + literal(v) + "\n").join("");
  await writeFile(swift, header + "enum Mobile {\n" +
    fields({ tokens: values.tokens, pool: values.pool, look: shape, remote }, "  ") +
    // 嵌得深的字典不写类型，编译器要猜很久
    "  static let paint: [String: [String: [String: String]]] = " + literal(skin.paint) + "\n" +
    ["edge", "sky", "wash"].map(k => "  static let " + k + ": [String: [String: [String]]] = " + literal(skin[k]) + "\n").join("") +
    "  static let ui = " + literal(ui) + "\n  static let waters = " + literal(TINTS) + "\n}\n");
}
if (resolve(process.argv[1] ?? "") === fileURLToPath(import.meta.url))
  await mobile(process.argv[2] === "--swift" ? process.argv[3] : process.argv[2]);
