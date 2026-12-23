// 收齐所有会显示出来的中文，看英文字典漏没漏。
// 手机网页自己带一份中英对照（phone/src/text.ts，类型管着，漏了编译不过），不在这里查。
// 规矩：中文原文就是钥匙。t("…") 直接查；别处写死的中文（分工名、状态）显示时再过 t()，所以也要在字典里。
// 模板字符串里不许夹中文：`共 ${n} 个` 没法查，要写成 t("共 {n} 个", { n })。
// node tools/i18n.mjs          报漏的、多的、占位符对不上的
// node tools/i18n.mjs --list   把漏的一行一条打出来，给人或模型翻
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), CJK = /[㐀-鿿　-〿＀-￯]/;
const walk = (d) => readdirSync(path.join(root, d), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (/dist|node_modules|test|shots/.test(e.name) ? [] : walk(path.join(d, e.name))) : [path.join(d, e.name)]));
const keys = new Map(), bad = [];
const add = (k, at) => { if (!keys.has(k)) keys.set(k, at); };
for (const f of ["app/src", "hub/src", "shell/src", "shared"].flatMap((d) => { try { return walk(d); } catch { return []; } }).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts") && !f.endsWith("shared/en.ts") && !f.endsWith("shell/src/web-parse.ts") /* 里面的中文是别家网页上的字，拿来认的，不显示 */ && !f.endsWith("hub/src/pool/dispatch.ts") /* 写给外面的 Claude 会话读的规则，不是界面文字 */)) {
  const src = ts.createSourceFile(f, readFileSync(path.join(root, f), "utf8"), ts.ScriptTarget.Latest, true);
  const at = (n) => `${f}:${src.getLineAndCharacterOfPosition(n.getStart()).line + 1}`;
  const quiet = (n) => { for (let p = n.parent; p; p = p.parent) if (ts.isCallExpression(p) && /^(console\.|log$|this\.log$)|(^|\.)o\.log$/.test(p.expression.getText())) return true; return false; };
  const see = (n) => {
    if (ts.isTaggedTemplateExpression(n)) return; // String.raw 里是整段脚本，不是给人看的字
    if ((ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) && CJK.test(n.text) && !quiet(n)) add(n.text, at(n));
    if (ts.isTemplateExpression(n)) for (const x of [n.head, ...n.templateSpans.map((s) => s.literal)]) if (CJK.test(x.text) && !quiet(n)) bad.push(`${at(n)} 模板里夹着中文：${x.text.trim().slice(0, 40)}`);
    ts.forEachChild(n, see);
  };
  see(src);
}
for (const f of ["app/index.html"]) {
  let h = ""; try { h = readFileSync(path.join(root, f), "utf8").replace(/<!--[\s\S]*?-->/g, ""); } catch { continue; }
  for (const m of h.matchAll(/data-t[ap]?="([^"]+)"/g)) add(m[1], f);
  for (const m of h.matchAll(/<(\w+)([^>]*)>([^<]*)/g)) if (!/^(title|script|style)$/.test(m[1]) && !/data-t[ap]?=/.test(m[2]) && CJK.test(m[2] + m[3])) bad.push(`${f} 写死的中文：${m[0].trim().slice(0, 60)}`);
}
const dictionary = async file => { const { build } = await import("esbuild"); const r = await build({ entryPoints: [path.join(root, file)], bundle: true, format: "esm", write: false }); return import(`data:text/javascript;base64,${Buffer.from(r.outputFiles[0].text).toString("base64")}`); };
const [{ EN: base }, { desktop }] = await Promise.all(["shared/en.ts", "product/en.ts"].map(dictionary));
for (const k of Object.keys(desktop)) if (Object.hasOwn(base, k)) bad.push("重复词条 " + k);
const EN = { ...base, ...desktop };
const slots = (s) => [...s.matchAll(/\{(\w+)(?::[^}]*)?\}/g)].map((m) => m[1]).sort().join();
const miss = [...keys].filter(([k]) => !(k in EN)), extra = Object.keys(EN).filter((k) => !keys.has(k)), off = Object.entries(EN).filter(([k, v]) => slots(k) !== slots(v)), left = Object.entries(EN).filter(([k, v]) => CJK.test(v) && k !== "中文") /* 语言的名字用它自己的字写 */;
if (process.argv.includes("--extra")) { for (const k of extra) console.log(JSON.stringify(k)); process.exit(0); }
if (process.argv.includes("--list")) { for (const [k, at] of miss) console.log(JSON.stringify([k, at])); process.exit(0); }
for (const b of bad) console.log(b); for (const [k, at] of miss.slice(0, 60)) console.log(`没翻 ${at} ${k}`); for (const [k] of off) console.log(`占位符对不上 ${k}`); for (const [k] of left) console.log(`英文里还有中文 ${k}`);
console.log(`${keys.size} 句，没翻 ${miss.length}，多余 ${extra.length}${extra.length ? `（${extra.slice(0, 5).join(" | ")}）` : ""}，写法不对 ${bad.length + off.length + left.length}`);
process.exit(miss.length + bad.length + off.length + left.length ? 1 : 0);
