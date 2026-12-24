// 回复怎么排版：手机网页和 iPhone 共用这一套拆法。规矩照桌面的 app/src/md.ts，拆成块和字，不出标签，各端自己画。
// iPhone 那份（ios/Shoal/Core/Prose.swift）照这里写，两边都拿 product/mobile/prose.json 的样例对。

const ANSI_CSI = /(?:\u001b\[|\u009b)[0-?]*[ -/]*[@-~]/g;
const ANSI_OSC = /(?:\u001b\]|\u009d)[\s\S]*?(?:\u0007|\u001b\\|\u009c|$)/g;
const ANSI_DCS = /\u001b(?:P|X|\^|_)[\s\S]*?(?:\u001b\\|$)/g;
const ANSI_ESC = /\u001b(?:[@-_])/g;
const ANSI_RESIDUAL = /\[(?:\??\d{1,4}(?:;\d{0,4})*)[ABCDEFGHJKSTfhilmnsu]|\[(?:m|\?[0-9;]*[A-Za-z])/g;
const TERMINAL_CONTROLS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g;
/** 终端输出可能混着颜色、光标和标题控制序列，先去掉，免得露出半截英文日志。 */
export function cleanTerminalText(s: string): string {
  return s
    .replace(ANSI_OSC, "")
    .replace(ANSI_DCS, "")
    .replace(ANSI_CSI, "")
    .replace(ANSI_ESC, "")
    // 后台旧记录可能已经去掉 ESC，只剩下类似「[31m」的 SGR 片段。
    .replace(ANSI_RESIDUAL, "")
    .replace(/\r\n?/g, "\n")
    .replace(/[\u2028\u2029]/g, "\n")
    .replace(TERMINAL_CONTROLS, "");
}

/** 一串同样样子的字。b 粗，i 斜，d 删除线，c 代码；u 网址，h 是网址后面注明的主机名；f 电脑上的文件。 */
export type Span = { s: string; b?: true; i?: true; d?: true; c?: true; u?: string; h?: true; f?: string };
export type Block =
  | { t: "p"; x: Span[] }
  | { t: "h"; n: 1 | 2 | 3; x: Span[] }
  /** deep 第几层，从 0 起；n 是序号，没有就是圆点；tick 是打勾的清单。 */
  | { t: "li"; deep: number; n?: number; tick?: boolean; x: Span[] }
  | { t: "code"; lang?: string; s: string }
  | { t: "table"; head: Span[][]; rows: Span[][][] }
  | { t: "quote"; x: Block[] }
  | { t: "hr" };

/** 整段没有中日韩文字。这种回复里的弯引号和省略号用窄的，不占一个汉字宽。 */
export const latin = (s: string) => !/[\u2e80-\u9fff\uac00-\ud7af\uff00-\uffef]/.test(s);

/** 写成链接的地址：去掉 file://、行号和转码。 */
function local(u: string) {
  const p = u.replace(/^file:\/\//i, "").replace(/(?:#L\d+.*|:\d+(?::\d+)?)$/, "");
  try { return decodeURIComponent(p); } catch { return p; }
}
// 裸路径允许空格，但不跨中文句读、引号、下一条路径或 Markdown 边界。和桌面 references.ts 的 bareLocal 一样，只是这里的字没有转义过。
const BARE = /(^|[\s（「，。、；："'“(])((?:file:\/\/\/|~\/|\/(?!\/)|\.\.?\/)(?:(?! +(?:~?\/|\.\.?\/))[^\n\r\u0001，。：；、）】」"“”<>`|]){1,1500}?\.[a-z\d]{1,12}(?:#L\d+|:\d+(?::\d+)?)?)(?=$|[\s，。；、）】」),;!"”<>])/gim;
const ON: Record<string, "b" | "i" | "d"> = { "\u0002": "b", "\u0004": "i", "\u0006": "d" }, OFF: Record<string, "b" | "i" | "d"> = { "\u0003": "b", "\u0005": "i", "\u0007": "d" };

// 手机网页要在老一点的 Safari 上也能跑，正则里不用往回看的写法。
function inline(src: string): Span[] {
  // 认出来的先换成「\u0001 序号 \u0001」占着，后面的记号就碰不到它里面。粗、斜、删除线换成成对的控制字符，最后一遍扫过去。
  const held: Span[][] = [], put = (x: Span[]) => `\u0001${held.push(x) - 1}\u0001`;
  const scan = (s: string): Span[] => {
    const out: Span[] = [], on = { b: 0, i: 0, d: 0 };
    const add = (x: Span) => {
      const v: Span = { ...x, ...(on.b || x.b ? { b: true } : {}), ...(on.i || x.i ? { i: true } : {}), ...(on.d || x.d ? { d: true } : {}) }, last = out.at(-1);
      if (last && (["b", "i", "d", "c", "u", "h", "f"] as const).every((k) => last[k] === v[k])) last.s += v.s;
      else if (v.s) out.push(v);
    };
    for (const m of s.matchAll(/\u0001(\d+)\u0001|([\u0002-\u0007])|([^\u0001-\u0007]+)/g)) {
      if (m[1]) held[Number(m[1])]!.forEach(add);
      else if (m[3]) add({ s: m[3] });
      else if (ON[m[2]!]) on[ON[m[2]!]!]++;
      else on[OFF[m[2]!]!]--;
    }
    return out;
  };
  const link = (url: string, text: string, code?: true): string => {
    const x = code ? [{ s: text, c: code }] : scan(marks(text));
    if (url.includes("\u0001")) return put(x);
    if (/^https?:\/\//i.test(url)) {
      let u: URL;
      try { u = new URL(url); } catch { return put(x); }
      // 带账号密码的网址多半是在冒充别的站，只当文字
      if (u.username || u.password || !u.hostname) return put(x);
      const said = x.map((v) => v.s).join("");
      return put([...x.map((v) => ({ ...v, u: url })), ...(said === url || said === u.host ? [] : [{ s: u.host, u: url, h: true as const }])]);
    }
    return put(/^(?!file:\/\/\/)[a-z][a-z0-9+.-]*:|^\/\/|^#/i.test(url) ? x : x.map((v) => ({ ...v, f: local(url) })));
  };
  const marks = (s: string) => s
    .replace(/\*\*(?=\S)(.*?\S)\*\*/g, "\u0002$1\u0003").replace(/(^|[\s(（])__(?=\S)(.*?\S)__/g, "$1\u0002$2\u0003")
    .replace(/(^|[^*\w])\*(?=[^\s*])([^*\n]*?[^\s*])\*(?![*\w])/g, "$1\u0004$2\u0005").replace(/~~(.+?)~~/g, "\u0006$1\u0007");
  return scan(marks(src
    .replace(/(`+)(.+?)\1(?!`)/g, (_, _t, c: string) => /^(?:[./~]|[\w\u4e00-\u9fff-]+[./])[^\n|;*?=]*$/.test(c) && !/^\w+\s+-/.test(c) ? link(c, c.trim(), true) : put([{ s: c.trim(), c: true }]))
    .replace(/!?\[([^\]]*)\]\(<([^>\n]+)>\)/g, (_, a: string, u: string) => link(u, a || u))
    .replace(/!?\[([^\]]*)\]\(((?:[^()\s]|\([^()\s]*\))+)(?:\s+".*?")?\)/g, (_, a: string, u: string) => link(u, a || u))
    .replace(/!?\[([^\]]*)\]\(([^()\n]{1,1500}\.[\w]{1,10}(?:#L\d+)?)\)/g, (_, a: string, u: string) => link(u, a || u))
    .replace(/<(https?:\/\/[^\s]+?)>/gi, (_, u: string) => link(u, u))
    .replace(/\bhttps?:\/\/[^\s<>\u0001，。；、）】」』！？“”‘’"']+/gi, (raw) => {
      // 句末标点不属于地址。维基式的成对括号保留，括号包裹整条链接时只去掉外面那层。
      let end = raw.length, balance = 0;
      for (const c of raw) if (c === "(") balance++; else if (c === ")") balance--;
      for (; end > 0; end--) {
        const c = raw[end - 1]!;
        if (c === ")" && balance < 0) balance++;
        else if (!".,;:!?".includes(c)) break;
      }
      return link(raw.slice(0, end), raw.slice(0, end)) + raw.slice(end);
    })
    .replace(BARE, (_, before: string, u: string) => before + link(u, u))));
}

const LI = /^(\s*)([-*+•]|\d{1,3}[.)])\s+(.*)$/;
const cells = (l: string) => l.trim().replace(/^\||\|$/g, "").replace(/\\\|/g, "\u0008").split("|").map((c) => inline(c.trim().replaceAll("\u0008", "|")));

export function prose(src: string, level = 0): Block[] {
  const L = cleanTerminalText(src).split("\n"), out: Block[] = [];
  // 一层套一层引用没有尽头，到这个数就原样放着
  if (level > 16) return [{ t: "code", s: L.join("\n") }];
  let i = 0;
  const list = () => {
    const open: { at: number; ol: boolean; n: number }[] = [];
    let last: Extract<Block, { t: "li" }> | undefined;
    for (; i < L.length; i++) {
      const l = L[i]!, m = LI.exec(l);
      if (!m) {
        if (last && l.trim() && /^\s{2,}/.test(l)) { last.x.push({ s: "\n" }, ...inline(l.trim())); continue; }
        if (!l.trim() && LI.test(L[i + 1] ?? "")) continue;
        break;
      }
      const at = m[1]!.length, ol = /\d/.test(m[2]!), n = parseInt(m[2]!, 10) || 1;
      while (open.length > 1 && at < open.at(-1)!.at) open.pop();
      let top = open.at(-1);
      if (!top || (at > top.at + 1 && open.length < 20)) open.push(top = { at, ol, n });
      else if (top.ol !== ol) Object.assign(top, { ol, n });
      const box = /^\[([ xX])\]\s+(.*)$/.exec(m[3]!);
      last = { t: "li", deep: open.length - 1, ...(ol ? { n: top.n++ } : {}), ...(box ? { tick: box[1] !== " " } : {}), x: inline(box ? box[2]! : m[3]!) };
      out.push(last);
    }
  };
  while (i < L.length) {
    const l = L[i]!, fence = /^\s*(`{3,}|~{3,})\s*([\w+#.-]*)/.exec(l), head = /^(#{1,6})\s+(.+?)\s*#*$/.exec(l);
    if (!l.trim()) { i++; continue; }
    if (fence) {
      const body: string[] = [];
      for (i++; i < L.length && !L[i]!.trim().startsWith(fence[1]!); i++) body.push(L[i]!);
      i++;
      // 还在往外写的代码块，末尾那个换行画出来是一行空白
      out.push({ t: "code", ...(fence[2] ? { lang: fence[2] } : {}), s: body.join("\n").trimEnd() });
    } else if (head) { out.push({ t: "h", n: Math.min(3, head[1]!.length) as 1 | 2 | 3, x: inline(head[2]!) }); i++; }
    else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(l)) { out.push({ t: "hr" }); i++; }
    else if (/^\s*>/.test(l)) {
      const q: string[] = [];
      while (i < L.length && /^\s*>/.test(L[i]!)) q.push(L[i++]!.replace(/^\s*>\s?/, ""));
      out.push({ t: "quote", x: prose(q.join("\n"), level + 1) });
    } else if (LI.test(l)) list();
    else if (l.includes("|") && /^\s*\|?\s*:?-{2,}.*\|?/.test(L[i + 1] ?? "")) {
      const h = cells(l), rows: Span[][][] = [];
      for (i += 2; i < L.length && L[i]!.includes("|") && L[i]!.trim(); i++) { const r = cells(L[i]!); rows.push(h.map((_, k) => r[k] ?? [])); }
      out.push({ t: "table", head: h, rows });
    } else {
      const x: Span[] = [];
      for (let first = true; i < L.length && L[i]!.trim() && (first || (!/^\s*(`{3,}|~{3,}|>|#{1,6}\s)/.test(L[i]!) && !LI.test(L[i]!))); i++, first = false) {
        if (!first) x.push({ s: "\n" });
        x.push(...inline(L[i]!));
      }
      out.push({ t: "p", x });
    }
  }
  return out;
}
