// 手机和网页的外观颜色：把桌面 app/src/style.css、tint.ts、water.ts 里的配方按每种水算成现成的色值，两端拿同一组。
// 配方改了要两边一起改，tools/look.test.mjs 会逐条和桌面的样式核对。
const parts = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const two = (n) => Math.round(n).toString(16).padStart(2, "0");
const mix = (a, b, k) => "#" + parts(a).map((v, i) => two(v + (parts(b)[i] - v) * k)).join("");
const clear = (hex, a) => hex + two(a * 255);
const luma = (hex) => { const [r, g, b] = parts(hex).map((n) => { const v = n / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };

/** 字能直接压在上面的、最浓的水色，和 tint.ts 的 shade 同一个算法。 */
function top(t, night) {
  let k = 0;
  while (k < 1) { const l = luma(mix(t.deep, t.mid, k + 0.02)); if (night ? l > 0.043 : l < 0.6) break; k += 0.02; }
  return mix(t.deep, t.mid, k);
}

function one(hue, night, tint) {
  const t = { ...tint, top: top(tint, night) }, ink = hue === "ink", reef = hue === "reef";
  const paint = night
    ? { top: t.top, ink: "#f3f5f8", soft: "#ced5dc", faint: "#aeb6c0", amber: "#ffd23f",
        line: clear(t.mid, 0.46), hover: clear(t.mid, 0.2), on: clear(t.mid, reef ? 0.26 : 0.34), rail: clear(t.mid, 0.82), sunk: clear(t.bg, 0.46),
        glass: clear(t.panel, 0.62), thick: clear(mix(t.panel, t.mid, 0.12), 0.9), grain: clear(t.lit, 0.24),
        rimTop: clear(t.lit, 0.26), rimLine: clear(t.mid, 0.3), rimLow: clear(t.mid, 0.4), drop: mix(t.bg, "#000000", 0.6),
        glint: clear(t.lit, 0.96), glintFar: clear(t.lit, 0.3), pick: clear(t.mid, reef ? 0.17 : 0.3), pickLine: clear(t.accent, 0.72), gap: clear(t.deep, 0.42), light: t.lit }
    : { top: t.top, ink: "#0d1014", soft: "#38414b", faint: "#49525d", amber: "#6f4000",
        line: clear(t.mid, 0.44), hover: clear(t.mid, 0.14), on: clear(t.mid, 0.24), rail: clear(t.mid, 0.74), sunk: clear(t.panel, 0.42),
        glass: clear(t.panel, 0.58), thick: clear(t.panel, 0.9), grain: clear(t.mid, 0.34),
        rimTop: "#ffffff", rimLine: clear("#ffffff", 0.6), rimLow: clear(t.mid, 0.3), drop: clear("#" + parts(t.mid).map((v, i) => two((v * 0.6 + [20, 20, 40][i] * 0.2) / 0.8)).join(""), 0.8),
        glint: clear(t.accent, 0.72), glintFar: clear(t.mid, 0.24), pick: clear(t.mid, 0.24), pickLine: clear(t.accent, 0.6), gap: clear(t.deep, 0.4), light: t.lit };
  // 「墨」照桌面原来的黑白，线和底不带颜色
  if (ink) Object.assign(paint, night
    ? { line: clear("#f0f3f6", 0.12), hover: clear("#f0f3f6", 0.08), on: clear("#f0f3f6", 0.14), rail: clear("#f0f3f6", 0.28), sunk: clear("#000000", 0.26), glass: clear("#161a20", 0.42), thick: clear("#161b22", 0.82), pick: clear("#f0f3f6", 0.13), pickLine: clear("#f0f3f6", 0.22), gap: clear("#08090b", 0.62), light: "#8fc7d6" }
    : { line: clear("#0d1014", 0.12), hover: clear("#0d1014", 0.05), on: clear("#0d1014", 0.09), rail: clear("#0d1014", 0.26), sunk: clear("#18304c", 0.045), glass: clear("#ffffff", 0.42), thick: clear("#ffffff", 0.86), pick: clear("#0d1014", 0.08), pickLine: clear("#0d1014", 0.16), gap: clear("#f8fafc", 0.72), light: "#336b85" });
  // 你说的话：桌面 composer.css 里那张便笺加一点水色，不透底
  const sheet = ink ? (night ? "#1c2528" : "#fffefa") : night ? mix(t.panel, t.mid, 0.14) : t.panel;
  Object.assign(paint, { bubble: mix(sheet, t.mid, 0.16), bubbleLine: ink ? (night ? "#ffffff1c" : "#3a35271c") : clear(t.mid, 0.4) });
  const edge = night
    ? [clear(t.lit, 0.7), clear(t.lit, 0.12), clear(t.lit, 0), clear(t.mid, 0.3), clear(t.lit, 0.42)]
    : ["#ffffff", clear("#ffffff", 0.4), clear(t.mid, 0.36), "#ffffff"];
  // 水面以上，从屏幕顶到水面，位置 0、0.6、1
  const sky = ink ? Array(3).fill(night ? "#0d1014" : "#ffffff") : night
    ? [t.bg, mix(t.bg, t.top, 0.75), mix(t.mid, t.lit, hue === "dawn" ? 0.52 : 0.16)]
    : [t.panel, mix(t.panel, t.lit, 0.16), mix(t.panel, t.lit, 0.72)];
  // 水面以下：前四个离水面 -6、3、24、46，后三个在全高的 0.34、0.76、1
  const wash = ink ? [0, 0, 0, 0, 0.34, 0.76, 1].map((k) => mix(night ? "#12161b" : "#ffffff", night ? "#050607" : "#e9eef3", k))
    : [mix(t.mid, t.lit, night ? 0.3 : 0.2), t.mid, mix(t.mid, t.top, 0.72), t.top, mix(t.top, t.deep, 0.2), t.deep, night ? mix(t.deep, t.bg, 0.45) : mix(t.deep, t.mid, 0.1)];
  return { paint, edge, sky, wash };
}

/** 每种水、深浅各一份：paint 是单个颜色，edge、sky、wash 是渐变的几个点。 */
export function look(tints) {
  const out = { paint: {}, edge: {}, sky: {}, wash: {} };
  for (const [hue, pair] of Object.entries(tints)) for (const when of ["night", "day"]) {
    const v = one(hue, when === "night", pair[when]);
    for (const k of Object.keys(out)) (out[k][hue] ??= {})[when] = v[k];
  }
  return out;
}
