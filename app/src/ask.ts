// 要你拿主意的时候。问你的那条鲨鱼会从池子里游到输入框来，停在问题旁边；
// 答案是一行一行的，指到哪行就亮哪行：方向键挪，回车就是它，也能直接按数字，或者在下面自己写。
import { singleJob } from "../../product/asks";
import type { Ask } from "../../product/contract";
import { t } from "../../product/i18n";
import { A } from "./live";
import { pendingHere } from "./act";
import { ai, tidy, type Talk } from "./data";
import { esc, logo } from "./bits";
import { callName } from "./trace";
import { colorOf } from "./water";

/** 问你的是池子里的哪条：派出去的活用那件活的鲨鱼，不然就是总控。 */
function taskOf(a: Ask, k?: Talk) {
  const id = singleJob(a);
  return id ? k?.subs.find(u => u.id === id) : undefined;
}
export const askerOf = (a: Ask, k?: Talk) => taskOf(a, k)?.who ?? a.who;
/** 多选：勾着的几项。每个未结束的问题各自保存。 */
export const ticked = { id: "", set: new Set<string>() };
const selections = new Map<string, Set<string>>();
interface Row { act: string; id?: string; name: string; more: string; project?: string; best?: boolean; tick?: boolean }
function hint(r: Row) {
  if (r.project === undefined) return r.more ? `<small>${esc(r.more)}</small>` : "";
  const [before, after] = r.more.split("{name}");
  return `<small class="scope" title="${esc(before + r.project + after)}">${esc(before)}<bdi>${esc(r.project)}</bdi>${esc(after)}</small>`;
}
const list = (l: Row[]) => `<div class="rows"><i class="glide" aria-hidden="true"></i>${l.map((r, i) => `<button type="button" data-act="${r.act}" data-id="${esc(r.id ?? "")}" class="${r.best ? "best" : ""}"${r.tick === undefined ? "" : ` role="checkbox" aria-checked="${r.tick}"`}><kbd>${i + 1}</kbd><span><b>${esc(r.name)}${r.best && r.act === "choose" ? `<em>${t("推荐")}</em>` : ""}</b>${hint(r)}</span>${r.tick === undefined ? "<i></i>" : `<i class="tick${r.tick ? " y" : ""}"></i>`}<i class="ret" aria-hidden="true">↵</i></button>`).join("")}</div>`;
/** 命令里的参数比命令本身浅一点，一眼先看到要跑的是什么。 */
const cmd = (s: string) => { const one = s.split("\n")[0]!, [bin, ...rest] = one.split(" "); return `<code><b>${esc(bin!)}</b>${rest.map((w) => (w.startsWith("-") ? ` <i>${esc(w)}</i>` : ` ${esc(w)}`)).join("")}</code>`; };
const what = (a: Ask) => (a.kind === "edit" ? `<code><b>${esc(tidy(a.title, a.area?.path ?? ""))}</b></code>` : cmd(a.title));
const caller = (_a: Ask, id: string) => callName(id);
const verb = (a: Ask) => ({ run: t("请求运行此命令"), edit: t("请求修改此文件"), tool: t("请求使用此工具"), choice: "" })[a.kind];

/** 改动一行一行标出来：去掉的、加上的。别的照原样。 */
const diff = (s: string) => s.split("\n").map((l) => (/^\+(?!\+\+)/.test(l) ? `<ins>${esc(l)}</ins>` : /^-(?!--)/.test(l) ? `<del>${esc(l)}</del>` : esc(l))).join("\n");

export const savingLabel = (a: Ask) => a.saving === "always" ? t("正在保存：本项目始终允许")
  : a.saving === "talk" ? t("正在保存：这段对话里都允许") : "";

/** 在总览和时间轴上只占一行，不挡住正在看的东西。 */
export function askLine(a: Ask, k?: Talk): string {
  const id = askerOf(a, k), who = `${logo(id, 20)}<b>${esc(caller(a, id))}</b>`, st = `style="--who:${colorOf(id)}"`;
  if (a.kind !== "choice") return `<div class="line" ${st}>${who}<span>${savingLabel(a) || verb(a)}</span>${what(a)}<i class="grow"></i><button class="go" type="button" data-act="asker" data-id="${a.id}">${t("查看")}</button></div>`;
  const l = (a.options ?? []).slice(0, 3), short = !a.multi && l.length && l.every((o) => o.title.length < 14);
  return `<div class="line" ${st}>${who}<span>${esc(a.title)}</span><i class="grow"></i>${short ? [...l].sort((x, y) => Number(!!x.best) - Number(!!y.best)).map((o) => `<button type="button" class="${o.best ? "go" : ""}" data-act="choose" data-id="${esc(o.title)}">${esc(o.title)}</button>`).join("") : `<button class="go" type="button" data-act="asker" data-id="${a.id}">${t("查看")}</button>`}</div>`;
}
export function askHtml(a: Ask, k?: Talk, error = ""): string {
  const id = askerOf(a, k), name = caller(a, id), job = taskOf(a, k), pages = pendingHere();
  const page = pages.length > 1 ? `<span class="ask-pages"><button type="button" data-act="prevAsk" aria-label="${t("上一项")}">‹</button>${t("{i}／{n}", { i: pages.indexOf(a) + 1, n: pages.length })}<button type="button" data-act="nextAsk" aria-label="${t("下一项")}">›</button></span>` : "";
  for (const key of selections.keys()) if (!A.asks.some(x => x.id === key)) selections.delete(key);
  ticked.id = a.id;
  ticked.set = selections.get(a.id) ?? new Set();
  if (a.multi) selections.set(a.id, ticked.set);
  const by = `<p class="by"><strong>${a.kind === "choice" ? t("等你回答") : t("等你确认")}</strong>${a.by ? `${logo(a.by, 14)}${esc(t("{name} 派发给", { name: ai(a.by).name }))}` : ""}${logo(id, 14)}<b>${esc(name)}</b>${job ? `<span>${esc(job.title)}</span>` : ""}${page}</p>`;
  const full = [a.title.includes("\n") || a.title.length > 160 ? a.title : "", a.detail ?? "", a.extra ?? ""].filter(Boolean).join("\n\n");
  if (a.kind !== "choice") {
    // 动作区独立于可滚动的参数。命令和参数都展示原文，相同内容只列一次。
    const short = a.kind === "run" && a.detail?.startsWith(a.title + " ");
    const details = [...new Set([short ? "" : a.title, a.detail, a.extra].filter((x): x is string => !!x))].join("\n\n");
    const folder = a.area && a.area.name + " · " + a.area.path;
    const command = a.kind === "run" && details.length > 96
      ? `<details class="command"><summary><code dir="ltr">${esc(details.slice(0, 48))}…${esc(details.slice(-32))}</code><span>${a.cut ? t("展开已收到的部分") : t("查看完整命令")}</span><b>${t("收起")}</b></summary><pre class="full1" dir="ltr">${esc(details)}</pre></details>`
      : `<pre class="full1" dir="ltr">${a.kind === "edit" ? diff(details) : esc(details)}</pre>`;
    return `<div class="ask permission" style="--who:${colorOf(id)}">
      <div class="permit-scroll" tabindex="0">
        <div class="q">${by}<h3>${verb(a)}</h3>${a.why ? `<p>${esc(a.why)}</p>` : ""}</div>
        ${folder ? `<div class="ask-folder" title="${esc(folder)}">${t("项目文件夹")} · <bdi>${esc(folder)}</bdi></div>` : ""}
        ${command}
      </div>
      ${a.cut ? `<p class="ask-warning">${t("后面还有 {n} 字没显示", { n:a.cut })}</p>` : ""}
      <p class="ask-warning ask-saving" role="status" hidden></p>
      ${error ? `<p class="ask-warning" role="alert">${esc(error)}</p>` : ""}
      ${list([
        { act: "yes", name: t("允许一次"), more: t("下次仍会询问") },
        ...(a.area && !a.cut ? [
          { act: "allowTalk", name: t("这段对话里都允许"), more: t("只管这段对话") },
          { act: "always", name: t("本项目始终允许"), more: t("管「{name}」整个项目"), project: a.area.name },
        ] : []),
        { act: "no", name: t("拒绝"), more: t("将尝试其他方式继续") },
      ])}</div>`;
  }
  const opt = a.options ?? [], own: Row[] = [{ act:"mine", name:opt.length ? t("自己写回答") : t("写回答"), more:"" }];
  return `<div class="ask" style="--who:${colorOf(id)}"><div class="q">${by}<h3>${esc(a.title)}</h3>${a.why ? `<p>${esc(a.why).replaceAll("\n", "<br>")}</p>` : ""}</div>${full ? `<pre class="full1" tabindex="0">${esc(full)}</pre>` : ""}${error ? `<p class="ask-warning" role="alert">${esc(error)}</p>` : ""}${opt.length ? list([...opt.map((o) => ({ act: a.multi ? "tick" : "choose", id: o.title, name: o.title, more: o.why ?? "", ...(o.best ? { best: true } : {}), ...(a.multi ? { tick: ticked.set.has(o.title) } : {}) })), ...(a.multi ? [{ act: "picks", name: ticked.set.size ? t("选好了 · {n} 项", { n: ticked.set.size }) : t("均不选择"), more: "" }] : []), ...own]) : list(own)}</div>`;
}
let move = (_: number) => false;
/** 仅在卡片内用上下键移动，回车由获得焦点的按钮处理。 */
export const askKey = (k: string) => (k === "ArrowDown" ? move(1) : k === "ArrowUp" ? move(-1) : false);
export function guardAsk(el: HTMLElement) {
  since = performance.now();
  const card = el.querySelector(".ask");
  if (card) {
    card.classList.add("guarded");
    window.setTimeout(() => card.classList.remove("guarded"),400);
  }
}
export function wireAsk(el: HTMLElement, fresh: boolean) {
  if (fresh) guardAsk(el);
  const box = el.querySelector<HTMLElement>(".rows"); const was = fresh ? -1 : at; move = () => false; if (!box) return;
  const g = box.querySelector<HTMLElement>(".glide")!, all = [...box.querySelectorAll<HTMLElement>("button")];
  let on = all[was] ?? box.querySelector<HTMLElement>(".best") ?? all[0]!;
  const go = (b: HTMLElement) => { on = b; at = all.indexOf(b); g.style.cssText = `opacity:1;top:${b.offsetTop}px;height:${b.offsetHeight}px`; for (const x of all) x.classList.toggle("on", x === b); };
  const permission = !!box.closest(".permission");
  if (!permission) {
    if (!fresh) go(on);
    requestAnimationFrame(() => box.isConnected && go(on));
  }

  move = (d) => {
    if (!box.isConnected) return false;
    const current = all.indexOf(document.activeElement as HTMLElement);
    on = all[current < 0 ? d > 0 ? 0 : all.length-1 : (current+d+all.length)%all.length]!;
    on.focus({preventScroll:true});
    on.scrollIntoView({block:"nearest",inline:"nearest"});
    return true;
  };
  const over = (e: Event) => { const b = (e.target as HTMLElement).closest<HTMLElement>(".rows button"); if (b && (!permission || e.type === "focusin")) go(b); };
  box.addEventListener("pointerover", over); box.addEventListener("focusin", over);
}
let since = 0, at = -1;
/** 弹出来400 毫秒内点的不算：常常是正要点别的东西。 */
export const tooSoon = () => performance.now() - since < 400;
