// 改文案用的。界面上的字散在代码各处，中文原文同时是英文词典的键，手改容易漏一头。
//   node tools/copy.mjs dump > strings.json     每句一条：{ id, zh, en, at }，手机网页的多一个 key
//   node tools/copy.mjs apply changes.json      changes 是 [{ id, zh, en? }]：把那一句换成新的中文；en 给了就一起换英文
// 只动字符串本身，别的代码一个字不碰。占位符（{name} 这类）对不上的不改，报出来。
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), CJK = /[㐀-鿿　-〿＀-￯]/, at = (...p) => path.join(root, ...p);
const walk = (d) => readdirSync(at(d), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (/dist|node_modules|test|shots/.test(e.name) ? [] : walk(path.join(d, e.name))) : [path.join(d, e.name)]));
const files = ["app/src", "hub/src", "shell/src", "shared"].flatMap(walk).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts") && !f.endsWith("shared/en.ts"));
const parse = (f) => ts.createSourceFile(f, readFileSync(at(f), "utf8"), ts.ScriptTarget.Latest, true);
const slots = (s) => [...s.matchAll(/\{(\w+)(?::[^}]*)?\}/g)].map((m) => m[1]).sort().join();
/** 一个文件里所有带中文的字符串：不算日志里的、String.raw 里的。 */
function texts(src) {
  const out = [], quiet = (n) => { for (let p = n.parent; p; p = p.parent) if (ts.isCallExpression(p) && /^(console\.|log$|o\.log$|this\.log$)/.test(p.expression.getText())) return true; return false; };
  const see = (n) => { if (ts.isTaggedTemplateExpression(n)) return; if ((ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) && CJK.test(n.text) && !quiet(n)) out.push(n); ts.forEachChild(n, see); };
  see(src); return out;
}
/** 把一批字符串节点换成新的字，引号照旧。从后往前换，位置才不乱。 */
function rewrite(f, src, edits) {
  let s = src.getFullText();
  for (const [n, v] of edits.sort((a, b) => b[0].getStart() - a[0].getStart())) { const q = s[n.getStart()], body = v.replaceAll("\\", "\\\\").replaceAll(q, `\\${q}`).replaceAll("\n", "\\n"); s = s.slice(0, n.getStart()) + q + (q === "`" ? body.replaceAll("${", "\\${") : body) + q + s.slice(n.getEnd()); }
  writeFileSync(at(f), s);
}
const { EN } = await import("../shared/en.ts").catch(async () => { const { build } = await import("esbuild"); const r = await build({ entryPoints: [at("shared/en.ts")], bundle: true, format: "esm", write: false }); return import(`data:text/javascript;base64,${Buffer.from(r.outputFiles[0].text).toString("base64")}`); });
/** 手机网页那份：zh、en 两个对象，按键名对着。 */
function phone() {
  const f = "phone/src/text.ts", src = parse(f), packs = {};
  const see = (n) => { if (ts.isPropertyAssignment(n) && ts.isObjectLiteralExpression(n.initializer) && /^(zh|en)$/.test(n.name.getText())) { packs[n.name.getText()] = Object.fromEntries(n.initializer.properties.filter((p) => ts.isPropertyAssignment(p) && (ts.isStringLiteral(p.initializer) || ts.isNoSubstitutionTemplateLiteral(p.initializer))).map((p) => [p.name.getText(), p.initializer])); return; } ts.forEachChild(n, see); };
  see(src); return { f, src, zh: packs.zh ?? {}, en: packs.en ?? {} };
}

const mode = process.argv[2];
if (mode === "dump") {
  const seen = new Map();
  for (const f of files) { const src = parse(f); for (const n of texts(src)) if (!seen.has(n.text)) seen.set(n.text, `${f}:${src.getLineAndCharacterOfPosition(n.getStart()).line + 1}`); }
  const p = phone(), out = [...seen].filter(([k]) => k in EN).map(([zh, where], i) => ({ id: `a${i + 1}`, zh, en: EN[zh], at: where }));
  for (const [key, n] of Object.entries(p.zh)) out.push({ id: `p-${key}`, zh: n.text, en: p.en[key]?.text ?? "", at: `${p.f}:${p.src.getLineAndCharacterOfPosition(n.getStart()).line + 1}`, key });
  console.log(JSON.stringify(out, null, 1));
} else if (mode === "apply") {
  const changes = JSON.parse(readFileSync(path.resolve(process.argv[3]), "utf8")), was = JSON.parse(readFileSync(path.resolve(process.argv[4] ?? at("strings.json")), "utf8")), byId = new Map(was.map((x) => [x.id, x]));
  const app = new Map(), ph = []; let skipped = 0;
  for (const c of changes) {
    const o = byId.get(c.id), zh = typeof c.zh === "string" ? c.zh.trim() : "";
    if (!o || !zh || (zh === o.zh && !c.en)) { skipped++; continue; }
    if (slots(zh) !== slots(o.zh) || (c.en && slots(c.en) !== slots(o.zh)) || /[!！]/.test(zh) !== /[!！]/.test(o.zh) && /[!！]/.test(zh)) { console.log(`没改（占位符对不上或者加了感叹号）：${o.zh} → ${zh}`); skipped++; continue; }
    if (o.key) ph.push([o.key, zh, c.en]); else if (zh !== o.zh && zh in EN && EN[zh] !== (c.en ?? o.en)) { console.log(`没改（新的这句已经有了，英文却不一样）：${o.zh} → ${zh}`); skipped++; } else app.set(o.zh, { zh, en: c.en ?? o.en });
  }
  let n = 0;
  for (const f of files) { const src = parse(f), edits = texts(src).filter((x) => app.has(x.text) && app.get(x.text).zh !== x.text).map((x) => [x, app.get(x.text).zh]); if (edits.length) { rewrite(f, src, edits); n += edits.length; } }
  // 词典：键换成新的中文，英文给了新的就换
  { const f = "shared/en.ts", src = parse(f), edits = []; const see = (x) => { if (ts.isPropertyAssignment(x) && (ts.isStringLiteral(x.name) || ts.isNoSubstitutionTemplateLiteral(x.name)) && app.has(x.name.text)) { const c = app.get(x.name.text); if (c.zh !== x.name.text) edits.push([x.name, c.zh]); if (c.en !== x.initializer.text) edits.push([x.initializer, c.en]); } ts.forEachChild(x, see); }; see(src); if (edits.length) rewrite(f, src, edits); }
  // 两句改成了同一句：词典里会有两条一样的键，留第一条
  { const f = at("shared/en.ts"), seen = new Set(), keep = readFileSync(f, "utf8").split("\n").filter((l) => { const m = /^\s*("(?:[^"\\]|\\.)*"):/.exec(l); if (!m) return true; if (seen.has(m[1])) return false; seen.add(m[1]); return true; }); writeFileSync(f, keep.join("\n")); }
  { const p = phone(), edits = []; for (const [key, zh, en] of ph) { if (p.zh[key] && p.zh[key].text !== zh) edits.push([p.zh[key], zh]); if (en && p.en[key] && p.en[key].text !== en) edits.push([p.en[key], en]); } if (edits.length) { rewrite(p.f, p.src, edits); n += edits.length; } }
  console.log(`改了 ${n} 处，跳过 ${skipped} 条`);
} else console.log("用法：node tools/copy.mjs dump | apply <changes.json> [strings.json]");
