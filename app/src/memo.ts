// 项目的共同记忆：定下来的事和常用的文件。同一个项目里新开的每段对话都先读这些，不用重新讲一遍。
import { t } from "../../product/i18n";
import { call, shell } from "./live";
import { kb, load, say, type Memo } from "./data";
import { project, S } from "./state";
import { nav } from "./home";
import { esc, ic, pageHead, rewrite, toggle } from "./bits";

let host: HTMLElement | null = null, toast = (_: string, _u?: () => void) => {}, editing = false;
let failedFiles: string[] = [];
let draft = "", draftProject = "";
function filterMemo() {
  const input = host?.querySelector<HTMLInputElement>("#memo-search");
  if (!input || !host) return;
  const key = input.value.trim().toLowerCase();
  for (const list of host.querySelectorAll("#memo section ul")) {
    let count = 0;
    for (const row of list.querySelectorAll<HTMLElement>("li.memo")) {
      row.hidden = !!key && ![row.querySelector(".txt"), row.querySelector("small")].some(el => el?.textContent?.toLowerCase().includes(key));
      if (!row.hidden) count++;
    }
    const empty = list.querySelector<HTMLElement>(".memo-no-hit");
    if (empty) empty.hidden = !key || count > 0;
  }
}

export function redrawMemo(focus = "") {
  if (!host || editing) return;
  const p = project(), a = load(p), from = (m: Memo) => p.talks.find((k) => k.id === m.from && k.gone !== "deleted");
  const row = (m: Memo) => {
    const more = !m.file && m.name.length > 160;
    const open = S.open.has("memo:" + m.id);
    const k = from(m), by = k ? `<button type="button" data-m="from" data-id="${k.id}">${esc(t("来自「{name}」", { name: k.title }))}</button> · ${esc(m.when)}` : m.file || m.from ? esc(m.when) : esc(t("手动添加，{at}", { at: m.when }));
    return `<li class="memo${m.off ? " off" : ""}"><button type="button" class="txt" data-m="${m.file ? "file" : "edit"}" data-id="${m.id}" title="${m.file ? esc(m.text) : t("点击编辑")}">${m.file ? ic("file") : ""}<span class="${more && !open ? "folded" : ""}">${esc(m.name)}</span></button><small>${by}${more ? ` <button type="button" data-m="expand" data-id="${m.id}" aria-expanded="${open}">${open ? t("收起") : t("展开")}</button>` : ""}</small>${toggle(!m.off, "", `data-m="off" data-id="${m.id}"`, t("新对话携带此条"))}<button type="button" class="ib" data-m="del" data-id="${m.id}" aria-label="${t("删除此条")}">${ic("close")}</button></li>`;
  };
  const notes = p.memo.filter((m) => !m.file), files = p.memo.filter((m) => m.file);
  const noHit = `<li class="none memo-no-hit" hidden>${t("没有匹配的记录")}</li>`;
  rewrite(host, `<div class="sheet">${pageHead(S.side, t("共同记忆"), t("「{name}」的新对话会先读取以下内容，子 agent 同样可见", { name: p.name }), `<input type="search" id="memo-search" autocomplete="off" aria-label="${t("搜索记忆和文件")}" placeholder="${t("搜索记忆和文件")}">`)}
    <div class="load"><span class="strip" aria-hidden="true">${Array.from({ length: 60 }, (_, i) => `<i class="${i < Math.ceil(a.pct * 0.6) ? "y" : ""}" style="--d:${i * 10}ms"></i>`).join("")}</span><small>${a.pct ? esc(t("共 {list}，占新对话 {n}% 上下文", { list: kb(a.notes, a.files), n: a.pct })) : t("暂无已启用项")}</small></div>
    <section><div class="sh"><div><h3>${t("项目约定")}</h3></div>${toggle(p.keep, t("对话中要求记住时，由总控记录"), 'data-m="keep"')}</div>
      <form data-form="memo"><input id="memonew" type="text" autocomplete="off" aria-label="${t("添加记录")}" placeholder="${t("输入约定，例如：文案统一使用「你」，不用「您」")}"><button class="btn" type="submit">${t("添加")}</button></form>
      <ul>${notes.length ? notes.map(row).join("") + noHit : `<li class="none">${t("暂无记录。可手动添加，总控也会自动记录")}</li>`}</ul></section>
    <section><div class="sh"><div><h3>${t("文件")}</h3><p>${esc(t("项目文件夹 {path}", { path: p.path }))}</p></div>${shell ? `<span class="memo-file-actions"><button type="button" class="btn" data-m="add">${t("从本机添加")}</button>${failedFiles.length ? `<button type="button" class="btn" data-m="retry">${t("重试失败的 {n} 个", { n: failedFiles.length })}</button>` : ""}</span>` : ""}</div>
      <ul>${files.length ? files.map(row).join("") + noHit : `<li class="none">${t("暂无文件")}</li>`}</ul></section></div>`);
  filterMemo();
  if (focus) host.querySelector<HTMLElement>(focus)?.focus();
}
const set = (id: string, v: { text?: string; off?: boolean }) => call("memo.set", { project: project().id, id, ...v }).catch(say);
const short = (s: string) => (s.length > 14 ? `${s.slice(0, 14)}…` : s);
const base = (s: string) => s.split("/").at(-1) || s;
async function addFiles(files: string[]) {
  const p = project();
  const failed: string[] = [], added: string[] = [];
  for (const f of files) {
    if (p.memo.some((x) => x.file && x.text === f)) continue;
    try {
      await call("memo.add", { project: p.id, text: f, file: true });
      added.push(f);
    } catch {
      failed.push(f);
    }
  }
  failedFiles = failed;
  if (failed.length) {
    const names = failed.map(base).join(t("、"));
    toast(t("加入 {n} 个文件，以下文件未加入：{names}", { n: added.length, names }));
  } else if (added.length) {
    toast(t("新对话将携带 {n} 个文件", { n: added.length }));
  } else if (files.length) {
    toast(t("这些文件已经在共同记忆中"));
  }
  redrawMemo();
}
const click = (e: Event) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>("[data-m]"); if (!b || !host) return;
  const p = project(), id = b.dataset.id ?? "", m = p.memo.find((x) => x.id === id);
  switch (b.dataset.m) {
    case "keep": return void call("project.set", { id: p.id, keep: !p.keep }).catch(say);
    case "from": { const k = p.talks.find((x) => x.id === id); if (k) nav.talk(k); return; }
    case "add": return void shell?.pickFiles({ title: t("选择要加入共同记忆的文件"), at: p.raw?.path }).then((l) => addFiles(l)).catch(say);
    case "retry": return void addFiles(failedFiles.slice());
  }
  if (!m) return;
  if (b.dataset.m === "expand") {
    const key = "memo:" + id;
    if (!S.open.delete(key)) S.open.add(key);
    redrawMemo(`[data-m="expand"][data-id="${CSS.escape(id)}"]`);
    return;
  }
  if (b.dataset.m === "off") return void set(id, { off: !m.off });
  if (b.dataset.m === "del") return void call("memo.drop", { project: p.id, id }).then(() => toast(t("已删除「{name}」", { name: short(m.name) }), () => void call("memo.add", { project: p.id, text: m.text, ...(m.file ? { file: true } : {}) }).catch(say)), say);
  if (b.dataset.m !== "edit") return;
  const i = document.createElement("input"); i.className = "rename"; i.value = m.text; i.setAttribute("aria-label", t("编辑此条")); editing = true; b.replaceWith(i); i.focus();
  let over = false;
  const end = (ok: boolean) => { if (over) return; over = true; editing = false; const v = i.value.trim(); if (host) delete host.dataset.h; if (ok && v && v !== m.text) void set(id, { text: v }).then(() => redrawMemo()); redrawMemo(); };
  i.addEventListener("keydown", (k) => { k.stopPropagation(); if (k.key === "Enter" && !k.isComposing) end(true); if (k.key === "Escape") end(false); }); i.addEventListener("blur", () => end(true));
};
const submit = (e: Event) => {
  e.preventDefault(); e.stopPropagation();
  const i = host!.querySelector<HTMLInputElement>("#memonew")!, v = i.value.trim(); if (!v) return i.focus();
  i.value = ""; void call("memo.add", { project: project().id, text: v }).catch((x) => { i.value ||= v; say(x); }); i.focus();
};
export function openMemo(h: HTMLElement, say: typeof toast) { host = h; toast = say; editing = false; failedFiles = []; delete h.dataset.h; redrawMemo();
  const input = h.querySelector<HTMLInputElement>("#memonew");
  if (input && draftProject === project().id) input.value = draft;
  draftProject = project().id;
  h.addEventListener("input", filterMemo);
  h.addEventListener("click", click); h.addEventListener("submit", submit); }
export function closeMemo() { if (!host) return;
  draft = host.querySelector<HTMLInputElement>("#memonew")?.value ?? "";
  host.removeEventListener("input", filterMemo);
  host.removeEventListener("click", click); host.removeEventListener("submit", submit); delete host.dataset.h; host.innerHTML = ""; host = null; }
