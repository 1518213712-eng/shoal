// 要你拿主意的时候。问你的那条鲨鱼会从池子里游到输入框来，停在问题旁边；
// 答案是一行一行的，指到哪行就亮哪行：方向键挪，回车就是它，也能直接按数字，或者在下面自己写。
import { singleJob } from "../../product/asks";
import type { Ask } from "../../product/contract";
import { t } from "../../product/i18n";
import { A } from "./live";
import { ai, tidy, type Talk } from "./data";
import { esc, logo } from "./bits";
import { project } from "./state";
import { callName } from "./trace";
import { colorOf } from "./water";

/** 问你的是池子里的哪条：派出去的活用那件活的鲨鱼，不然就是总控。 */
function taskOf(a: Ask, k?: Talk) {
  const id = singleJob(a);
  return id ? k?.subs.find(u => u.id === id) : undefined;
}
export const askerOf = (a: Ask, k?: Talk) => taskOf(a, k)?.who ?? a.who;
/** 多选：勾着的几项。换了一个问题就清掉。 */
export const ticked = { id: "", set: new Set<string>() };
interface Row { act: string; id?: string; name: string; more: string; best?: boolean; tick?: boolean }
const list = (l: Row[]) => `<div class="rows"><i class="glide" aria-hidden="true"></i>${l.map((r, i) => `<button type="button" data-act="${r.act}" data-id="${esc(r.id ?? "")}" class="${r.best ? "best" : ""}"${r.tick === undefined ? "" : ` role="checkbox" aria-checked="${r.tick}"`}><kbd>${i + 1}</kbd><span><b>${esc(r.name)}${r.best && r.act === "choose" ? `<em>${t("推荐")}</em>` : ""}</b>${r.more ? `<small>${esc(r.more)}</small>` : ""}</span>${r.tick === undefined ? "<i></i>" : `<i class="tick${r.tick ? " y" : ""}"></i>`}<i class="ret" aria-hidden="true">↵</i></button>`).join("")}</div>`;
/** 命令里的参数比命令本身浅一点，一眼先看到要跑的是什么。 */
const cmd = (s: string) => { const one = s.split("\n")[0]!, [bin, ...rest] = one.split(" "); return `<code><b>${esc(bin!)}</b>${rest.map((w) => (w.startsWith("-") ? ` <i>${esc(w)}</i>` : ` ${esc(w)}`)).join("")}</code>`; };
const what = (a: Ask) => (a.kind === "edit" ? `<code><b>${esc(tidy(a.title, project().raw?.path ?? ""))}</b></code>` : cmd(a.title));
const caller = (_a: Ask, id: string) => callName(id);
const verb = (a: Ask) => ({ run: t("请求运行此命令"), edit: t("请求修改此文件"), tool: t("请求使用此工具"), choice: "" })[a.kind];

/** 改动一行一行标出来：去掉的、加上的。别的照原样。 */
const diff = (s: string) => s.split("\n").map((l) => (/^\+(?!\+\+)/.test(l) ? `<ins>${esc(l)}</ins>` : /^-(?!--)/.test(l) ? `<del>${esc(l)}</del>` : esc(l))).join("\n");

/** 在总览和时间轴上只占一行，不挡住正在看的东西。 */
export function askLine(a: Ask, k?: Talk): string {
  const id = askerOf(a, k), who = `${logo(id, 20)}<b>${esc(caller(a, id))}</b>`, st = `style="--who:${colorOf(id)}"`;
  if (a.kind !== "choice") return `<div class="line" ${st}>${who}<span>${verb(a)}</span>${what(a)}<i class="grow"></i><button class="go" type="button" data-act="asker" data-id="${a.id}">${t("查看")}</button></div>`;
  const l = (a.options ?? []).slice(0, 3), short = !a.multi && l.length && l.every((o) => o.title.length < 14);
  return `<div class="line" ${st}>${who}<span>${esc(a.title)}</span><i class="grow"></i>${short ? [...l].sort((x, y) => Number(!!x.best) - Number(!!y.best)).map((o) => `<button type="button" class="${o.best ? "go" : ""}" data-act="choose" data-id="${esc(o.title)}">${esc(o.title)}</button>`).join("") : `<button class="go" type="button" data-act="asker" data-id="${a.id}">${t("查看")}</button>`}</div>`;
}
/** held：输入框里正写着别的，没让给这一条。想在这儿写几句，得自己点一下。 */
export function askHtml(a: Ask, k?: Talk, held = false): string {
  const id = askerOf(a, k), name = caller(a, id), job = taskOf(a, k), more = A.asks.filter((x) => x.talk === a.talk).length - 1;
  if (ticked.id !== a.id) { ticked.id = a.id; ticked.set.clear(); }
  const by = `<p class="by">${a.by ? `${logo(a.by, 14)}${esc(t("{name} 派发给", { name: ai(a.by).name }))}` : ""}${logo(id, 14)}<b>${esc(name)}</b>${job ? `<span>${esc(job.title)}</span>` : ""}${more > 0 ? `<em>${t("还有 {n} 项", { n: more })}</em>` : ""}</p>`;
  const full = [a.title.includes("\n") || a.title.length > 160 ? a.title : "", a.detail ?? "", a.extra ?? ""].filter(Boolean).join("\n\n");
  if (a.kind !== "choice") {
    // 动作区独立于可滚动的参数。命令和参数都展示原文，相同内容只列一次。
    const short = a.kind === "run" && a.detail?.startsWith(a.title + " ");
    const details = [...new Set([short ? "" : a.title, a.detail, a.extra].filter((x): x is string => !!x))].join("\n\n");
    return `<div class="ask permission" style="--who:${colorOf(id)}">
      <div class="permit-scroll" tabindex="0">
        <div class="q">${by}<h3>${verb(a)}</h3>${a.why ? `<p>${esc(a.why)}</p>` : ""}</div>
        <pre class="full1" dir="ltr">${a.kind === "edit" ? diff(details) : esc(details)}</pre>
      </div>${list([
        { act: "yes", name: t("允许一次"), more: t("下次仍会询问"), best: true },
        { act: "always", name: t("本项目始终允许"), more: t("查看授权范围") },
        { act: "no", name: t("拒绝"), more: t("将尝试其他方式继续") },
        ...(held ? [{ act: "mine", name: t("写明理由再拒绝"), more: t("正在写的草稿会先收好") }] : [])
      ])}</div>`;
  }
  const opt = a.options ?? [], own: Row[] = held ? [{ act: "mine", name: opt.length ? t("自己写回答") : t("写回答"), more: t("正在写的草稿会先收好") }] : [];
  return `<div class="ask" style="--who:${colorOf(id)}"><div class="q">${by}<h3>${esc(a.title)}</h3>${a.why ? `<p>${esc(a.why).replaceAll("\n", "<br>")}</p>` : ""}</div>${full ? `<pre class="full1" tabindex="0">${esc(full)}</pre>` : ""}${opt.length ? list([...opt.map((o) => ({ act: a.multi ? "tick" : "choose", id: o.title, name: o.title, more: o.why ?? "", ...(o.best ? { best: true } : {}), ...(a.multi ? { tick: ticked.set.has(o.title) } : {}) })), ...(a.multi ? [{ act: "picks", name: ticked.set.size ? t("确认已选 {n} 项", { n: ticked.set.size }) : t("均不选择"), more: "" }] : []), ...own]) : held ? list(own) : `<p class="free">${t("在下方输入回复")}</p>`}</div>`;
}
let move = (_: number) => false;
/** 输入框空着时，方向键和回车归这里管。 */
export const askKey = (k: string) => (k === "ArrowDown" ? move(1) : k === "ArrowUp" ? move(-1) : k === "Enter" ? move(0) : false);
export function wireAsk(el: HTMLElement, fresh: boolean) {
  if (fresh) since = performance.now();
  const box = el.querySelector<HTMLElement>(".rows"); const was = fresh ? -1 : at; move = () => false; if (!box) return;
  const g = box.querySelector<HTMLElement>(".glide")!, all = [...box.querySelectorAll<HTMLElement>("button")];
  let on = all[was] ?? box.querySelector<HTMLElement>(".best") ?? all[0]!;
  const go = (b: HTMLElement) => { on = b; at = all.indexOf(b); g.style.cssText = `opacity:1;top:${b.offsetTop}px;height:${b.offsetHeight}px`; for (const x of all) x.classList.toggle("on", x === b); };
  const permission = !!box.closest(".permission");
  if (!permission) {
    if (!fresh) go(on);
    requestAnimationFrame(() => box.isConnected && go(on));
  }
  let moved = false;
  // 刚弹出来那一下不认回车，免得把正在打的字当成同意
  move = (d) => {
    if (!box.isConnected) return false;
    if (d) {
      go(all[!moved && permission ? d > 0 ? 0 : all.length-1 : (all.indexOf(on)+d+all.length)%all.length]!);
      moved = true;
      on.scrollIntoView({block:"nearest",inline:"nearest"});
    } else if ((!permission || moved) && performance.now() - since > 600) on.click();
    return true;
  };
  const over = (e: Event) => { const b = (e.target as HTMLElement).closest<HTMLElement>(".rows button"); if (b && !permission) go(b); };
  box.addEventListener("pointerover", over); box.addEventListener("focusin", over);
}
let since = 0, at = -1;
/** 弹出来半秒内点的不算：常常是正要点别的东西。 */
export const tooSoon = () => performance.now() - since < 350;
