import {
  draftId,
  draftFor,
  saveDraft,
  routeState,
  boxAsk,
  typing,
  draftTarget,
  waiting,
  restoreDraft,
  written,
  inBox,
  carry,
  beginSend,
  draftFiles,
} from "./draft";
import { S, project } from "../state";
import { $ } from "../bits";
import { drawBox, grow, who, editor } from "./composer";
import { link, shell } from "../live";
import { toast } from "./notice";
import { t as tr } from "../../../product/i18n";
import { rememberLocalImage, forgetLocalImage } from "../files";
import { say, provOf, member } from "../data";
import { colorOf, pool, splash, pulses } from "../water";
import { calm } from "./chrome";
import { scatter } from "../atoms";
import { chatView } from "./chat";

import { target, send } from "../act";
import { go } from "./loop";

export const fileSizes = new Map<string, number>();
function preview(path: string, file: File) {
  rememberLocalImage(path, file);
  fileSizes.set(path, file.size);
}
export const attach = (l: string[], owner = draftId) => {
  if (owner !== draftId) {
    const d = draftFor(owner);
    d.files = [...new Set([...d.files, ...l.filter(Boolean)])];
    saveDraft(owner, d.text, d.files, d.route ?? routeState.lastTarget);
    return;
  }
  for (const f of l) if (f && !S.files.includes(f)) S.files.push(f);
  saveDraft(draftId, $<HTMLTextAreaElement>("#text").value, S.files, routeState.lastTarget);
  drawBox();
  $("#text").focus();
};
addEventListener("resize", () => {
  if (!$("#box").hidden) grow($("#text"));
});
// 文件拖进来、图贴进来，都当附件（技能页自己接管拖放文件夹）
addEventListener("dragover", (e) => {
  if (S.page === "skills") return;
  if (e.dataTransfer?.types.includes("Files")) {
    e.preventDefault();
    if (S.page || S.sub || $("#box").hidden) return;
    addEventListener("blur", clearDrop, { once: true });
    document.body.dataset.dropHere = tr("松手放进这段对话");
    $("#dock").classList.add("take");
  }
});
addEventListener("dragleave", (e) => {
  if (!e.relatedTarget) clearDrop();
});
function clearDrop() {
  if (!document.body?.dataset.dropHere) return;
  delete document.body.dataset.dropHere;
  $("#dock").classList.remove("take");
}
addEventListener("dragend", clearDrop);
addEventListener("drop", (e) => {
  clearDrop();
  if (S.page === "skills") return;
  const l = [...(e.dataTransfer?.files ?? [])];
  if (!l.length) return;
  e.preventDefault();
  if (S.page || S.sub || $("#box").hidden || !shell || !project().id) return;
  if ([...(e.dataTransfer?.items ?? [])].some(item => item.webkitGetAsEntry()?.isDirectory))
    return toast(tr("不能附加文件夹，请选择里面的文件"));
  if (boxAsk()) return toast(tr("先回答当前问题，再发送附件"));
  const paths: string[] = [];
  for (const f of l) {
    const at = shell.pathOf(f);
    if (at) {
      preview(at, f);
      paths.push(at);
    }
  }
  attach(paths);
});
$("#text").addEventListener("paste", (e) => {
  const l = [...((e as ClipboardEvent).clipboardData?.files ?? [])];
  if (!l.length || !shell) return;
  e.preventDefault();
  if (boxAsk()) return toast(tr("先回答当前问题，再发送附件"));
  const owner = draftId;
  for (const f of l) {
    const at = shell.pathOf(f);
    if (at) {
      preview(at, f);
      attach([at]);
    } else if (!/^image\/(png|jpeg|gif|webp)$/.test(f.type)) toast(tr("不支持该图片格式"));
    else if (f.size > 20 << 20) toast(tr("图片超过 20 MB，无法附加"));
    else
      void f
        .arrayBuffer()
        .then((b) => shell!.keepImage(b, f.type))
        .then((x) => {
          preview(x, f);
          attach([x], owner);
        }, say);
  }
});
export const sending = new Set<string>();
/** 发出去的样子：从输入框扫出一圈声呐，这句话碎成格子游到接活的那条身上。池子收着、减弱动效时只有前一半。 */
function launch(field: HTMLTextAreaElement, boss: string) {
  const d = $("#dock").getBoundingClientRect(),
    color = colorOf(boss),
    shark = () => pool.get(boss) ?? pool.get(provOf(boss));
  splash(d.left + d.width * 0.5, d.top, color, 1100, true);
  if (calm.matches || !S.pool || innerWidth <= 800) return;
  scatter(
    field,
    () => {
      const s = shark();
      return s ? { x: s.nodes[0]!, y: s.nodes[1]! } : null;
    },
    getComputedStyle(field).color,
    color,
    (at) => {
      const s = shark();
      if (s) pulses.set(s.key, 0);
      splash(at.x, at.y, color, 240);
    },
  );
}
export function submit() {
  const t = $<HTMLTextAreaElement>("#text"),
    original = t.value,
    v = original.trim(),
    a = boxAsk();
  if (sending.has(draftId)) return;
  if (!v && !S.files.length) return;
  if (!link.on) {
    drawBox();
    return;
  }
  if (a && S.files.length) return toast(tr("先回答当前问题，再发送附件"));
  chatView.stick = true;
  typing.typedAt = performance.now();
  if (draftId.split("/")[2]) return;
  const problem = project().raw?.diskProblem;
  if (problem) return toast(problem);
  if (!member(who())) return toast(tr("请重新选择收件人"));
  if (target().kind === "same") S.draft = null;
  const owner = draftId,
    route = draftTarget(),
    f = S.files,
    boss = who(),
    aside = !!waiting();
  const { retry, finish } = beginSend(boss);
  launch(t, boss);
  editor.expandedDraft = false;
  S.files = [];
  t.value = "";
  grow(t);
  sending.add(owner);
  drawBox();
  void send(v, f, aside, retry.sid).then((ok) => {
    sending.delete(owner);
    finish(ok);
    if (!ok) restoreDraft(owner, original, f, route, retry);
    else {
      const keep = draftFiles();
      for (const x of f) if (!keep.has(x)) {
        forgetLocalImage(x);
        fileSizes.delete(x);
      }
      // 第一句发出去就进了新对话，紧接着敲的字也带进去
      const now = project().id + "/" + (S.talk ?? "");
      if (draftId === owner && now !== owner && written(inBox())) carry(now);
    }
    go();
  });
}
