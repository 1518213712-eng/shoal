import type { DeskCalls } from "../../../product/desk";
import { call, can, fetching, run } from "./api";
import { download } from "./transfer";
import { button, close, el, menu, option, panel, row, segments, t, toast, tool } from "./base";
import { ui } from "../gen";
import { pathName } from "./facts";
const picture = /\.(png|jpe?g|webp|heic|gif|avif|bmp|tiff?)$/i;
/** 电脑说「不在了」用的是这台手机选的语言；刚换过语言时可能还是另一种，两种都认。 */
const GONE = "文件已经不在了", gone = (said: string) => said === GONE || said === ui[GONE];
type Contents = DeskCalls["desk.file"][1];
let scale = 1;
/** 改动里的一行：头上那一格是加还是减，正文不带它。 */
export function changeLines(text: string) {
  const lines = text.replace(/\n$/, "").split("\n");
  return lines.map((line, i) => {
    const head = line.startsWith("--- ") && lines[i + 1]?.startsWith("+++ ") || line.startsWith("+++ ") && lines[i - 1]?.startsWith("--- ");
    if (head || line.startsWith("@@") || line.startsWith("\\ ")) return { kind: "spot", text: line } as const;
    const kind = line[0] === "+" ? "add" : line[0] === "-" ? "remove" : "same";
    return { kind, text: kind === "same" && line[0] !== " " ? line : line.slice(1) } as const;
  });
}
/** edit 时先看改动，能换到原文；不是改过的只有原文。 */
export function diff(talk: string, path: string, edit: boolean, back?: () => void, whole = !edit, got = new Map<boolean, Contents>()) {
  const again = () => diff(talk, path, edit, back, whole, got);
  const d = panel(t(edit ? "文件改动" : "查看原文"), back), name = el("b", "", pathName(path)), body = el("div", "contents"), tools = row();
  tools.classList.add("file-tools");
  const save = () => download(() => call("file.pick", { talk, path }));
  const keep = () => button(t(window.shoalFar ? "存到这台 Mac" : "存到手机"), save);
  const copy = () => run(async () => {
    try { await navigator.clipboard.writeText(got.get(whole)?.text ?? ""); }
    catch { return toast(t("请选中代码复制")); }
    close();
    toast(t("已复制"));
  });
  const more = tool("更多操作", "more", () => menu(pathName(path).split("/").pop()!, again).append(
    option(window.shoalFar ? "存到这台 Mac" : "存到手机", "down", save), ...(got.get(whole)?.text ? [option("复制", "copy", copy)] : [])));
  d.append(name);
  if (!can("files")) return;
  d.previousElementSibling!.append(more);
  const zoom = (v: number) => { scale = Math.min(3, Math.max(.8, v)); const code = body.querySelector<HTMLElement>(".source"); if (code) code.style.fontSize = scale * .875 + "rem"; };
  d.append(tools, body);
  function draw() {
    tools.replaceChildren(...(edit ? [segments(["改动", "原文"], whole ? "原文" : "改动", next => { whole = next === "原文"; draw(); })] : []));
    const have = got.get(whole);
    if (have) return show(have);
    const mine = whole;
    body.replaceChildren(fetching(async () => {
      try {
        const page = await call("desk.file", { talk, path, want: !mine ? "diff" : picture.test(path) ? "image" : "text" });
        got.set(mine, page);
        if (mine === whole && d.isConnected) show(page);
      }
      catch (e) {
        // 看不了的，电脑说的那句原样写在这儿，能存的给「存到手机」；不在了的存也存不成，就不给
        const why = e instanceof Error && e.message || t("无法读取文件");
        if (mine !== whole || !d.isConnected) return;
        if (!gone(why)) throw Error(why);
        const said = el("p", "unread", why);
        said.setAttribute("role", "status");
        more.remove();
        tools.remove();
        body.replaceChildren(said);
      }
    }, () => [keep()]));
  }
  function show({ text, image, cut }: Contents) {
    if (image?.startsWith("data:image/jpeg;base64,")) return body.replaceChildren(Object.assign(el("img"), { src: image, alt: pathName(path) }));
    if (!whole && !text?.trim()) return body.replaceChildren(el("p", "sub", t("没有留下改动内容，可以看原文")));
    const code = el("pre", "source");
    code.dataset.scroll = "";
    if (whole) (text ?? "").split("\n").forEach((line, i) => code.append(el("div", "", el("span", "", String(i + 1)), line)));
    else for (const { kind, text: line } of changeLines(text!)) {
      const sign = el("i", "", kind === "add" ? "+" : kind === "remove" ? "−" : "");
      if (kind === "add" || kind === "remove") { sign.setAttribute("role", "img"); sign.setAttribute("aria-label", t(kind === "add" ? "新增" : "删去")); }
      code.append(el("div", kind, sign, line || "\u200b"));
    }
    body.replaceChildren(...(cut ? [el("small", "sub", t("已截短，请到电脑上查看全文"))] : []), code);
    zoom(scale);
    tools.append(el("span", "grow"), button(t("缩小字号"), () => zoom(scale - .15), "tool", "A−"), button(t("放大字号"), () => zoom(scale + .15), "tool", "A+"));
    let initial = 1, gap = 0;
    const dist = (s: TouchList) => Math.hypot(s[0]!.clientX - s[1]!.clientX, s[0]!.clientY - s[1]!.clientY);
    code.ontouchstart = e => { if (e.touches.length === 2) { initial = scale; gap = dist(e.touches); } };
    code.ontouchmove = e => { if (gap && e.touches.length === 2) { e.preventDefault(); zoom(initial * dist(e.touches) / gap); } };
  }
  draw();
}
