// 手机的颜色和桌面是不是同一套：把桌面样式里的公式真算一遍，再和 look.mjs 逐条比。桌面改了颜色这里会红。
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { HUES, TINTS } from "../shared/waters";
import { look } from "./look.mjs";

const file = (name) => readFileSync(new URL(`../app/src/${name}.css`, import.meta.url), "utf8"), css = file("style"), note = file("composer");
const block = (head, css) => { const at = css.indexOf(`\n${head} {`); return at < 0 ? "" : css.slice(at, css.indexOf("\n}", at) > 0 && !css.slice(at, css.indexOf("}", at)).includes("\n  ") ? css.indexOf("}", at) : css.indexOf("\n}", at)); };
const vars = (head, from = css) => Object.fromEntries([...block(head, from).matchAll(/--([\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2]]));

/** 只认桌面用到的几种写法：#hex、rgba()、transparent、color-mix(in srgb, …)。结果是 [r, g, b, a]。 */
function color(s, env) {
  s = s.trim();
  if (s === "transparent") return [0, 0, 0, 0];
  if (s.startsWith("var(")) return color(env[s.slice(6, -1)], env);
  if (s.startsWith("#")) { const h = s.length === 4 ? "#" + [...s.slice(1)].map((c) => c + c).join("") : s; return [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)).concat(h.length > 7 ? parseInt(h.slice(7), 16) / 255 : 1); }
  if (s.startsWith("rgba(")) return s.slice(5, -1).split(",").map(Number);
  const [, a, b] = split(s.slice(10, -1)), m = /^(.*\S)\s+([\d.]+)%$/.exec(a), k = Number(m[2]) / 100, x = color(m[1], env), y = color(b, env), alpha = x[3] * k + y[3] * (1 - k);
  return [0, 1, 2].map((i) => (alpha ? (x[i] * x[3] * k + y[i] * y[3] * (1 - k)) / alpha : 0)).concat(alpha);
}
function split(s) { const out = []; let depth = 0, from = 0; [...s].forEach((c, i) => { if (c === "(") depth++; else if (c === ")") depth--; else if (c === "," && !depth) { out.push(s.slice(from, i).trim()); from = i + 1; } }); return [...out, s.slice(from).trim()]; }
const near = (a, b, why) => a.forEach((v, i) => expect(Math.abs(v - b[i]), `${why} 第 ${i} 位：桌面 ${b}，手机 ${a}`).toBeLessThan(i === 3 ? 0.006 : 1.6));

const got = look(TINTS), names = { line: "line", hover: "hover", on: "on", rail: "rail", sunk: "sunk", glass: "glass", thick: "thick", grain: "grain", pick: "pick", pickLine: "pick-line", ink: "ink", soft: "soft", faint: "faint", amber: "amber" };
test.each(HUES.flatMap((h) => [[h, "night"], [h, "day"]]))("%s %s 的颜色和桌面一样", (hue, when) => {
  const day = when === "day", tint = TINTS[hue][when], paint = got.paint[hue][when];
  const env = { ...vars(":root"), ...(hue === "reef" && !day ? vars(`[data-hue="reef"]:not([data-theme="white"])`) : {}), ...(day ? vars(`[data-theme="white"]`) : {}), ...(hue === "ink" ? vars(`[data-hue="ink"]`) : {}), ...(hue === "ink" && day ? vars(`[data-hue="ink"][data-theme="white"]`) : {}), ...Object.fromEntries(Object.entries({ ...tint, top: paint.top }).map(([k, v]) => [`w-${k}`, v])) };
  for (const [mine, theirs] of Object.entries(names)) near(color(paint[mine], env), color(`var(--${theirs})`, env), `${hue} ${when} ${mine}`);
  const stops = split(env.edge.slice(env.edge.indexOf("(") + 1, -1)).slice(1).map((s) => s.replace(/\)\s+[\d.]+%$/, ")").replace(/^(transparent|#\w+)\s+[\d.]+%$/, "$1"));
  expect(stops.length).toBe(got.edge[hue][when].length);
  stops.forEach((s, i) => { const want = color(s, env), mine = color(got.edge[hue][when][i], env); if (want[3] > 0) near(mine, want, `${hue} ${when} 边光 ${i}`); else expect(mine[3]).toBe(0); });
});
test.each(HUES.flatMap((h) => [[h, "night"], [h, "day"]]))("%s %s 你说的话和桌面一样", (hue, when) => {
  const day = when === "day", tint = TINTS[hue][when], paint = got.paint[hue][when], ink = hue === "ink";
  const env = { ...Object.fromEntries(Object.entries(tint).map(([k, v]) => ["w-" + k, v])), ...vars(":root", note), ...(day ? vars(`:root[data-theme="white"]`, note) : {}), ...(ink ? vars(`:root[data-hue="ink"]`, note) : {}), ...(ink && day ? vars(`:root[data-hue="ink"][data-theme="white"]`, note) : {}) };
  const rule = block("#work #talk .me:not(.left)", note);
  near(color(paint.bubble, env), color(/background: ([^;]+);/.exec(rule)[1], env), `${hue} ${when} 底`);
  near(color(paint.bubbleLine, env), color(/box-shadow: inset 0 0 0 1px ([^;]+);/.exec(rule)[1], env), `${hue} ${when} 边`);
});
test("字压在最浓的水上看得清", () => {
  const l = (h) => { const [r, g, b] = [1, 3, 5].map((i) => { const v = parseInt(h.slice(i, i + 2), 16) / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  for (const hue of HUES) for (const when of ["night", "day"]) { const p = got.paint[hue][when], at = l(p.top), on = (c) => { const x = l(c); return (Math.max(x, at) + 0.05) / (Math.min(x, at) + 0.05); }; expect(on(p.ink), `${hue} ${when} 正文`).toBeGreaterThan(7); expect(on(p.faint), `${hue} ${when} 小字`).toBeGreaterThan(4.5); }
});
