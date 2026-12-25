import { call, can, run } from "./api";
import { download } from "./transfer";
import { button, el, panel, row, small, t, toast, tool } from "./base";
import { ui } from "../gen";
import { pathName } from "./facts";
const picture = /\.(png|jpe?g|webp|heic|gif|avif|bmp|tiff?)$/i;
/** 电脑说「不在了」用的是这台手机选的语言；刚换过语言时可能还是另一种，两种都认。 */
const GONE = "文件已经不在了", gone = (said: string) => said === GONE || said === ui[GONE];
export function diff(talk: string, path: string, edit: boolean, back?: () => void) {
  const d = panel(t(edit ? "文件改动" : "查看原文"), back);
  d.append(el("b", "", pathName(path)));
  const actions = row();
  d.append(actions);
  if (can("files"))
    actions.append(button(t(window.shoalFar ? "存到这台 Mac" : "存到手机"), () => download(() => call("file.pick", { talk, path }))));
  if (edit)
    actions.append(button(t("查看原文"), () => diff(talk, path, false, () => diff(talk, path, true, back))));
  if (!can("files"))
    return;
  const wait = small(t("正在载入"));
  d.append(wait);
  run(async () => {
    let got;
    try { got = await call("desk.file", { talk, path, want: edit ? "diff" : picture.test(path) ? "image" : "text" }); }
    catch (e) {
      // 看不了的，电脑说的那句原样写在这儿，上面的「存到手机」还在；不在了的存也存不成，就不给
      const why = e instanceof Error && e.message || t("无法读取文件"), said = el("p", "unread", why);
      if (gone(why)) actions.remove();
      said.setAttribute("role", "status");
      return wait.replaceWith(said);
    }
    wait.remove();
    if (!d.isConnected)
      return;
    const { text, image, cut } = got;
    if (image?.startsWith("data:image/jpeg;base64,")) {
      d.append(Object.assign(el("img"), { src: image }));
      return;
    }
    if (cut)
      d.append(el("small", "sub", t("已截短，请到电脑上查看全文")));
    const lines = (text ?? "").split("\n"), code = el("pre", "source");
    code.dataset.scroll = "";
    lines.forEach((line, i) => code.append(el("div", line.startsWith("+") ? "add" : line.startsWith("-") ? "remove" : "", el("span", "", String(i + 1)), line)));
    let scale = 1, initial = 1, gap = 0;
    const zoom = (v: number) => { scale = Math.min(3, Math.max(.8, v)); code.style.fontSize = scale * .875 + "rem"; };
    const dist = (s: TouchList) => Math.hypot(s[0].clientX - s[1].clientX, s[0].clientY - s[1].clientY);
    code.ontouchstart = e => {
      if (e.touches.length === 2) {
        initial = scale;
        gap = dist(e.touches);
      }
    };
    code.ontouchmove = e => {
      if (gap && e.touches.length === 2) {
        e.preventDefault();
        zoom(initial * dist(e.touches) / gap);
      }
    };
    d.append(row(button(t("缩小字号"), () => zoom(scale - .15), "tool", "A−"), button(t("放大字号"), () => zoom(scale + .15), "tool", "A+"), tool("复制", "copy", async () => {
      try {
        await navigator.clipboard.writeText(lines.join("\n"));
        toast(t("已复制"));
      }
      catch {
        toast(t("请选中代码复制"));
      }
    })), code);
  });
}
