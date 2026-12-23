// 把一段 shell 拆成真正会执行的每条命令。只为分清一个名字是要起的程序，还是引号里、heredoc 里的文字。
// 遇到读不懂的写法就抛错，由用它的一方按从严的规则办，不猜。

export interface Word { text: string; quoted: boolean }
/** input：直接喂给它的文字，也就是 <<EOF 的正文和 <<< 后面那段。 */
export interface Cmd { words: Word[]; input: string[] }

/** 后面紧跟着一条命令的关键字。 */
export const LEAD = new Set(["if", "then", "elif", "else", "while", "until", "do", "!", "{"]);
const lost = () => new Error("unreadable shell");

/** body：src 是分隔词没加引号的 heredoc 正文，里面只有 $(…) 和反引号会执行。 */
export function commands(src: string, body = false): Cmd[] {
  const out: Cmd[] = [];
  let i = 0;

  /** $(which 名字) 放在命令的位置上，起的就是那个名字；别的留一个占位的字。 */
  const found = (l: Cmd[]): string => (/^(?:which|command|type|whence)$/.test(l[0]?.words[0]?.text ?? "") ? l[0]!.words.at(-1)!.text : "_");
  /** 停在 $ 或反引号上。里面的命令收进 out，原处留下它的结果。 */
  const expand = (): string => {
    if (src[i] === "`") {
      let inner = "";
      for (i++; src[i] !== "`"; i++) {
        if (src[i] === "\\" && /[`\\$]/.test(src[i + 1] ?? "")) i++;
        if (src[i] === undefined) throw lost();
        inner += src[i];
      }
      const l = commands(inner);
      i++; out.push(...l);
      return found(l);
    }
    // 算式里的 << 和 ( 不是 shell 的意思，少见，不值得单独认
    if (src.startsWith("$((", i)) throw lost();
    if (src.startsWith("$(", i)) { const n = out.length; i += 2; list(true); return found(out.slice(n)); }
    i++;
    return "$";
  };

  const quoted = (end?: string): string => {
    for (let s = ""; ;) {
      const c = src[i];
      if (c === end) { i++; return s; }
      if (c === undefined) throw lost();
      if (c === "$" || c === "`") { s += expand(); continue; }
      if (c === "\\") { const n = src[i + 1] ?? ""; s += n === "\n" ? "" : /[$`"\\]/.test(n) ? n : c + n; i += 2; continue; }
      s += c; i++;
    }
  };

  /** inner：在 $(…) 里，读到配对的右括号为止。 */
  const list = (inner: boolean): void => {
    let cmd: Cmd = { words: [], input: [] }, word: Word | undefined, depth = 0;
    /** 下一个词是重定向的对象，不是命令的词 */
    let next: "file" | "text" | "doc" | undefined;
    let tabs = false, test = false, array = false;
    const docs: { cmd: Cmd; end: string; tabs: boolean; plain: boolean }[] = [];
    const add = (text: string, q = false) => { word = { text: (word?.text ?? "") + text, quoted: q || !!word?.quoted }; };
    const endWord = () => {
      if (!word) return;
      const w = word, to = next; word = undefined; next = undefined;
      if (to === "doc") docs.push({ cmd, end: w.text, tabs, plain: w.quoted });
      else if (to === "text") cmd.input.push(w.text);
      else if (!to && !array) {
        const first = !w.quoted && cmd.words.every((x) => LEAD.has(x.text));
        if (first && w.text === "case") throw lost();
        if (first && w.text === "[[") test = true;
        if (!w.quoted && w.text === "]]") test = false;
        cmd.words.push(w);
      }
    };
    const endCmd = () => {
      endWord(); if (next) throw lost();
      if (cmd.words.length) out.push(cmd);
      cmd = { words: [], input: [] };
    };
    const bodies = () => {
      for (const d of docs.splice(0)) {
        const rest = src.slice(i), m = new RegExp(`^${d.tabs ? "\\t*" : ""}${d.end.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "m").exec(rest);
        if (!m) throw lost();
        const text = rest.slice(0, m.index);
        i += m.index + m[0].length;
        d.cmd.input.push(text); if (!d.plain) out.push(...commands(text, true));
      }
    };

    for (;;) {
      const c = src[i];
      if (c === undefined) {
        if (inner || depth || test || array) throw lost();
        endCmd(); if (docs.length) throw lost();
        return;
      }
      if (c === "\\") { if (src[i + 1] !== "\n") add(src[i + 1] ?? "", true); i += 2; continue; }
      if (c === "'") { const e = src.indexOf("'", i + 1); if (e < 0) throw lost(); add(src.slice(i + 1, e), true); i = e + 1; continue; }
      if (c === '"') { i++; add(quoted('"'), true); continue; }
      if (c === "$" && src[i + 1] === '"') { i++; continue; }
      if (c === "$" && src[i + 1] === "'") {
        const m = /^\$'((?:[^'\\]|\\[\s\S])*)'/.exec(src.slice(i)); if (!m) throw lost();
        add(m[1]!.replace(/\\([\s\S])/g, (_, x: string) => (x === "n" ? "\n" : x)), true); i += m[0].length; continue;
      }
      if (c === "$" || c === "`") { add(expand()); continue; }
      if (c === " " || c === "\t") { endWord(); i++; continue; }
      if (c === "#" && !word) { const e = src.indexOf("\n", i); i = e < 0 ? src.length : e; continue; }
      // [[ … ]] 里的 | & ( ) < > 是判断的一部分，不分隔命令
      if (test) {
        if (word?.text === "]]") { endWord(); continue; }
        if (c === "\n") endWord(); else add(c);
        i++; continue;
      }
      if (c === "<" || c === ">" || (c === "&" && src[i + 1] === ">")) {
        if (src[i + 1] === "(") { i += 2; list(true); add("_"); continue; }
        if (word && !word.quoted && /^(?:\d+|\{\w+\})$/.test(word.text)) word = undefined; else endWord();
        const op = /^(?:<<<|<<-?|&>>?|[<>]&|>>|>\||<>|[<>])/.exec(src.slice(i, i + 3))![0];
        i += op.length; tabs = op === "<<-"; next = op === "<<<" ? "text" : op.startsWith("<<") ? "doc" : "file";
        continue;
      }
      if (c === "(") {
        i++;
        // 名字=(甲 乙 丙)：括号里是一串值
        if (word && !word.quoted && /^\w+\+?=$/.test(word.text)) { endWord(); array = true; continue; }
        if (src[i] === "(") throw lost();
        endCmd(); depth++; continue;
      }
      if (c === ")") {
        i++;
        if (array) { endWord(); array = false; continue; }
        endCmd();
        if (depth) { depth--; continue; }
        if (!inner || docs.length) throw lost();
        return;
      }
      if (c === "\n") { i++; if (array) endWord(); else { endCmd(); bodies(); } continue; }
      if (c === ";" || c === "|" || c === "&") { endCmd(); i++; continue; }
      add(c); i++;
    }
  };

  if (body) quoted(); else list(false);
  return out;
}
