import { type Mode, codexOnly } from "../../../product/contract";
import { t as tr } from "../../../product/i18n";
import { target, asking, queue, stop } from "../act";
import { S, chief, type Pick, pickOf, keep, sub, talk, running, project, steps, EFFORT } from "../state";
import { canUltracode, quickTier } from "../../../product/speed";
import { workerBase as childBase } from "../pick";
import { $, esc, ic, logo } from "../bits";
import { chatView } from "./chat";
import { down, whyDown, ai, load, nameOfModel, member } from "../data";
import { boxAsk, scopeKey, routeState, startingMode, draftTarget, draftId } from "./draft";
import { put } from "./chrome";
import { callName } from "../trace";
import { answering } from "./questions";
import { planButton } from "../plan";
import { colorOf } from "../water";
import { shoalMark } from "../shoal";
import { link } from "../live";
import { sending, fileSizes } from "./send";
import { draftFileHtml } from "../files";
import { drawQueue } from "./queue";

// ---------- 输入框 ----------
export const MODES = (): [Mode, string, string][] => [
  ["ask", tr("动手前问我"), tr("修改文件、运行命令前询问")],
  ["edits", tr("自动改文件"), tr("直接修改文件，运行命令前询问")],
  ["plan", tr("只出方案"), tr("只输出方案，不修改文件")],
  ["bypass", tr("全部自动"), tr("修改文件、运行命令均不询问")],
];
export const hintOf = (m: string) =>
  /fable|astra/.test(m)
    ? tr("能力最强，额度消耗最快")
    : /opus/.test(m)
      ? tr("复杂任务与总控")
      : /sonnet/.test(m)
        ? tr("日常开发")
        : /haiku|sol\b|flash|neon/.test(m)
          ? tr("响应快，适合轻量修改")
          : "";
/** 下一句话是谁来接。 */
export const who = () => {
  const to = target();
  if (to.kind === "same") return to.of!.boss;
  return S.who === "solo" ? S.solo : (S.draft?.boss ?? to.of?.boss ?? chief());
};
export const setPick = (o: Partial<Pick>) => {
  const id = who(),
    old = pickOf(id),
    pick = { ...old, ...o };
  if (pick.model !== old.model && codexOnly(old.effort) && !o.effort) pick.effort = "medium";
  if (pick.model !== old.model) {
    pick.fast = false;
    if (!canUltracode(childBase(id), pick.model)) pick.ultracode = false;
  }
  if (target().kind === "same") S.own = { talk: S.talk!, who: id, pick };
  else {
    S.next = { who: id, pick };
    S.picks[id] = { model: pick.model, effort: pick.effort, fast: pick.fast };
    keep();
  }
};
const shapes: Record<"stop" | "queue" | "send", [number, number][]> = {
  send: [[4,0],[3,1],[5,1],[2,2],[6,2],[1,3],[7,3],[4,1],[4,2],[4,3],[4,4],[4,5],[4,6],[4,7],[4,8],[4,0]],
  queue: [[6,1],[5,2],[7,2],[4,3],[8,3],[6,2],[6,3],[6,4],[6,5],[6,6],[6,7],[0,3],[1,3],[2,3],[0,6],[1,6]],
  stop: Array.from({ length: 16 }, (_, i) => [1 + i % 4 * 2, 1 + Math.floor(i / 4) * 2]),
};
let multilineShown = false;
let hintOwner = "";
export const editor = { expandedDraft: false };
export function resizeEditor(on: boolean) {
  const field = $<HTMLTextAreaElement>("#text");
  revealPaste();
  const box = $("#dock"), old = box.offsetHeight;
  editor.expandedDraft = on;
  const top = field.scrollTop;
  field.focus({ preventScroll: true });
  drawBox();
  grow(field);
  field.scrollTop = top;
  box.getAnimations().filter(a => a.id === "expand-draft").forEach(a => a.cancel());
  if (on && !box.classList.contains("hot") && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
    const clip = Math.max(0, box.offsetHeight - old);
    box.animate([{ clipPath: `inset(${clip}px 0 0 round 20px)` }, { clipPath: "inset(0 round 20px)" }],
      { id: "expand-draft", duration: 180, easing: getComputedStyle(box).getPropertyValue("--silk").trim() || "ease-out", fill: "backwards" });
  }
  if (chatView.stick) $("#chat").scrollTop = $("#chat").scrollHeight;
}
/** 总控接不了活的时候，先在输入框上说清楚。 */
export const stuck = (id: string) => (down(id) ? whyDown(id) : "");
export function drawBox() {
  const solo = S.who === "solo",
    u = sub(),
    ext = !!u && (!!u.job.ext || !!talk()?.raw.ses.find((x) => x.id === u.sid)?.ext),
    busy = running() && target().kind === "same",
    text = $<HTMLTextAreaElement>("#text"),
    typed = !!text.value.trim(),
    to = target(),
    me = who(),
    a = boxAsk(),
    card = S.talk ? asking() : undefined,
    p = project();
  if (pasted && (pasted.owner !== draftId || pasted.value !== text.value)) {
    pasted = undefined;
    revealPaste();
  }
  $("#raft").hidden = ext;
  $("#box").hidden = !!u || !p.id;
  $("#only").hidden = !u || ext;
  if (u && !ext)
    put(
      $("#only"),
      `${esc(tr("{a} 与 {b} 的对话，仅供查看", { a: ai(talk()!.boss).name, b: callName(u.who) }))}` +
        `<button type="button" data-act="talk" data-id="${S.talk}">${esc(tr("转到 {name} 对话", { name: ai(talk()!.boss).name }))}` +
        `</button>${u.state !== "done" ? `<button type="button" data-act="halt" data-id="${u.id}" data-t="${S.talk}">${esc(tr("停止这项任务"))}</button>` : ""}`,
    );
  // 只把权限还给原对话。收件人或项目改变时，新任务从询问模式开始。
  const key = scopeKey();
  if (key !== routeState.permissionScope) {
    routeState.permissionScope = key;
    S.mode = startingMode();
  }
  const no = p.id && !(to.of?.raw.quotaWait && to.of.boss === me) ? stuck(me) : "";
  if (a && editor.expandedDraft) {
    editor.expandedDraft = false;
    grow(text);
  }
  $("#recipient").hidden = !!a;
  $("#box").classList.toggle("replying", !!a);
  $("#ask").setAttribute("aria-busy", String(!!card && (!!card.saving || answering.has(card.id))));
  const dest = to.kind === "same" ? tr("继续当前对话") : tr("新对话");
  const destText =
    to.kind === "same" ? `<span class="dest-long">${dest}</span><span class="dest-brief">${tr("当前对话")}</span>` : dest;
  const toHtml = talk()
    ? `<button type="button" data-pop="to" aria-haspopup="menu" aria-label="${dest}"` +
      ` title="${dest}">${destText}${ic("down")}</button>`
    : `<span>${dest}</span>`;
  const carry =
    to.kind !== "same" && load(p).pct
      ? `<button type="button" class="bag" data-act="page" data-id="memo" aria-label="` +
        `${tr("携带共同记忆")}" title="${tr("携带共同记忆")}">${ic("book")}<span>${tr("共同记忆")}` +
        `</span></button>`
      : "";
  put(
    $("#to"),
    toHtml + carry,
  );
  $("#routeWarning").hidden = !no;
  put($("#routeWarning"), no ? esc(tr("{name} 当前不可用：{why}", { name: ai(me).name, why: no })) : "");
  routeState.lastTarget = draftTarget();
  const box = $("#box");
  $("#dock").style.setProperty("--speaker", colorOf(me));
  box.dataset.route = solo ? "solo" : "split";
  box.classList.toggle("expanded", editor.expandedDraft);
  const expand = $("#expandDraft"),
    expandLabel = editor.expandedDraft ? tr("收起输入框") : tr("放大输入框");
  expand.title = expandLabel;
  expand.setAttribute("aria-label", expandLabel);
  expand.setAttribute("aria-expanded", String(editor.expandedDraft));
  const arrows = editor.expandedDraft ? "M2 10h4v4M10 2v4h4M6 10l-4 4M10 6l4-4" : "M10 2h4v4M6 14H2v-4M14 2l-5 5M2 14l5-5";
  put(
    expand,
    `<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="${arrows}"/></svg>`,
  );
  const role = solo
    ? {
        html: `${logo(me, 18)}<b>${esc(ai(me).name)}</b><span class="delivery">${ic("user")}${tr("单独")}</span>${ic("down")}`,
        title: tr("由 {name} 独立处理，不经总控", { name: ai(me).name }),
      }
    : planButton();
  put($("#who"), role.html);
  $("#who").title = solo ? role.title : role.title + " · " + tr("按分工表派活");
  $("#who").setAttribute("aria-label", $("#who").title);
  const pick = pickOf(me),
    can = steps(me),
    at = can.indexOf(pick.effort);
  const model = nameOfModel(me, pick.model),
    effort = EFFORT(pick.effort);
  $("#model").title = [model, effort, pick.ultracode ? "ultracode" : ""].filter(Boolean).join(" · ");
  $("#model").setAttribute("aria-label", $("#model").title);
  $("#dock").classList.toggle("ultra-on", !!pick.ultracode && !a);
  put(
    $("#model"),
    `<span>${esc(model)}</span>${
      pick.effort === "persistent"
        ? '<b class="keep-level">∞<span> Persistent</span></b>'
        : can.length > 1
          ? `<i class="lv" aria-label="${tr("推理强度{e}", { e: effort })}">${can.map((_, i) => `<b class="${i <= at ? "y" : ""}"></b>`).join("")}` +
            `</i>`
          : ""
    }` +
      `${pick.ultracode ? `<em class="ultra-tag" style="--who:${colorOf(me)}">${shoalMark}<span>ultracode</span></em>` : ""}` +
      `${ic("down")}`,
  );
  const speed = $("#speed"),
    base = childBase(me),
    available = !!quickTier(base, pick.model);
  speed.hidden = !available && !pick.fast && !base?.models.some((m) => quickTier(base, m.id));
  speed.classList.toggle("on", !!pick.fast);
  speed.classList.toggle("off", !available && !pick.fast);
  speed.title = pick.fast
    ? tr("快速模式已开启")
    : available
      ? tr("回复速度") + " · " + tr("标准速度")
      : tr("快速模式") + " · " + tr("该模型没有可用的快速档");
  speed.setAttribute("aria-label", speed.title);
  put(
    speed,
    '<svg class="ic" viewBox="0 0 18 18" aria-hidden="true"><path d="M10.7 1.8 3 10h5.3l-1 6.2L15 7.7H9.8z"/></svg><span>' +
      tr("快速") +
      "</span>",
  );
  const [, permission, hint] = MODES().find((m) => m[0] === S.mode)!;
  $("#mode").title = permission + " · " + hint;
  $("#mode").setAttribute("aria-label", permission);
  put(
    $("#mode"),
    `<svg class="ic guard" viewBox="0 0 16 16" aria-hidden="true">` +
      `<path d="M8 1.5 14 4v3.5c0 3.5-3 5.8-6 7-3-1.2-6-3.5-6-7V4Z M5.5 8l1.6 1.5L10.5` +
      ` 6"/></svg><span>${permission}</span>`,
  );
  $("#mode").classList.toggle("hot", S.mode === "bypass");
  const k = to.kind === "same" ? talk() : null;
  const high = !!k && k.ctx >= 70;
  $("#use").classList.toggle("critical", !!k && k.ctx >= 90);
  $("#use").classList.toggle("near", high);
  const contextTip = k
    ? tr("上下文已用 {n}%，快满时会压缩早先的内容", { n: k.ctx })
    : tr("这个项目用掉的 token，按成员分开看");
  $("#use").title = contextTip;
  $("#use").setAttribute("aria-label", contextTip);
  put(
    $("#use"),
    k
      ? `<i class="ring" style="--p:${k.ctx}%"></i><span>${tr("上下文用量 {n}%", { n: k.ctx })}</span>`
      : `${ic("bars")}<span>${tr("项目用量")}</span>`,
  );
  text.placeholder = !link.on ? tr("后台未连接，先写草稿，连上后再发")
    : k?.raw.quotaWait ? tr("额度用完了，发送会重试")
    : card ? (card.kind === "choice" ? tr("补充消息不会回答上面的问题") : tr("补充消息不会批准或拒绝操作")) : busy
          ? tr("补充要求，或调整方向…")
          : to.kind === "same"
            ? tr("接着说…")
            : tr("向 {name} 描述你的任务", { name: ai(me).name });
  const halt = busy && !typed && !S.files.length && !a;
  const sendBtn = $<HTMLButtonElement>("#send"),
    pause = $("#pauseWork");
  pause.hidden = !busy || halt || !!a;
  pause.title = tr("停止");
  pause.setAttribute("aria-label", tr("停止"));
  sendBtn.type = halt ? "button" : "submit";
  sendBtn.onclick = halt
    ? () => {
        if (target().kind === "same" && running()) stop();
      }
    : null;
  sendBtn.classList.toggle("halt", halt);
  sendBtn.disabled =
    !halt && ((!typed && (!S.files.length || !!a)) || sending.has(draftId) || (a ? answering.has(a.id) : !member(me)));
  const queued = busy && !halt && !k?.raw.quotaWait;
  sendBtn.classList.toggle("queued", queued);
  const sendLabel = halt ? tr("停止") : !link.on ? tr("后台未连接，现在发不出")
    : sending.has(draftId) ? tr("正在发送") : !typed && !S.files.length ? tr("先写点什么")
    : queued ? tr("排队发送") : tr("发送");
  sendBtn.title = sendLabel + (halt || !link.on || sendBtn.disabled ? "" : editor.expandedDraft ? "  ⌘ ↵" : "  ↵");
  const shape = halt ? "stop" : queued ? "queue" : "send";
  if (shape !== sendBtn.dataset.shape) {
    sendBtn.dataset.shape = shape;
    const pixels = shapes[shape];
    if (!sendBtn.firstElementChild) sendBtn.innerHTML = pixels.map(() => "<i></i>").join("");
    pixels.forEach(([x, y], i) => {
      (sendBtn.children[i] as HTMLElement).style.transform = `translate(${x * 2}px,${y * 2}px)`;
    });
  }
  sendBtn.setAttribute("aria-label", sendLabel);
  const help = $("#draftHelp");
  if (!typed || hintOwner !== draftId) hintOwner = "";
  if (!multilineShown && !pasted && text.value.includes("\n") && !editor.expandedDraft) {
    multilineShown = true;
    hintOwner = draftId;
  }
  const note = !link.on && (typed || S.files.length) ? tr("后台未连接，现在发不出")
    : editor.expandedDraft
    ? tr("{n} 字 · ⌘ ↵ 发送", { n: Array.from(text.value).length.toLocaleString() })
    : queued && link.on ? tr("排在第 {n} 个", { n: queue().length + 1 })
    : hintOwner && hintOwner === draftId ? tr("↵ 发送 · ⇧↵ 换行") : "";
  help.hidden = !note;
  $("#box").classList.toggle("has-help", !!note);
  put(help, esc(note));
  sendBtn.setAttribute("aria-busy", String(sending.has(draftId)));
  if (put($("#files"), S.files.map(draftFileHtml).join(""))) {
    for (const button of document.querySelectorAll<HTMLElement>("#files [data-act=unfile]")) {
      const bytes = fileSizes.get(button.dataset.id!);
      if (bytes === undefined) continue;
      const size = document.createElement("small");
      size.textContent = bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.ceil(bytes / 1024)} KB`;
      button.before(size);
    }
  }
  drawQueue();
}
/** 输入框跟着字长高，最多占窗口四成；不在写的时候收成两行，别挡着对话。底下的对话同时让出高度。 */
export const grow = (t: HTMLElement) => {
  const line = 24;
  const top = t.scrollTop;
  t.style.height = "auto";
  // 不能在指针按下和松开之间缩短草稿，收件人和展开按钮会从指针下移走。
  const full = t.scrollHeight,
    h = editor.expandedDraft
      ? Math.max(92, Math.round(innerHeight * 0.52))
      : Math.min(full, Math.max(line * 3, Math.round(innerHeight * 0.4)));
  t.style.height = `${h}px`;
  if (top) t.scrollTop = top;
  t.classList.toggle("more", full > h + 2);
  document.documentElement.style.setProperty("--grow", `${Math.max(0, h - 34)}px`);
};

// 保留原生编辑历史，卡片只是同一个文本框的折叠视图。
const field = $<HTMLTextAreaElement>("#text");
const pasteCard = document.createElement("button");
pasteCard.type = "button";
pasteCard.className = "paste-card";
pasteCard.hidden = true;
field.before(pasteCard);
let pasted: { owner: string; value: string } | undefined;
function revealPaste() {
  if (pasteCard.hidden) return;
  pasted = undefined;
  pasteCard.hidden = true;
  grow(field);
}
pasteCard.onclick = () => {
  revealPaste();
  field.focus();
};
field.addEventListener("paste", e => {
  const data = e.clipboardData;
  if (!data || data.files.length || field.selectionEnd - field.selectionStart !== field.value.length) return;
  const value = data.getData("text/plain").replace(/\r\n?/g, "\n");
  if (value.length < 2000 && value.split("\n", 40).length < 40) return;
  pasted = { owner: draftId, value };
});
field.addEventListener("input", () => {
  if (pasted && pasted.owner === draftId && pasted.value === field.value) {
    pasteCard.textContent = tr("粘贴的文字 · {n} 字", { n: Array.from(field.value).length.toLocaleString() });
    pasteCard.hidden = false;
  } else revealPaste();
});
field.addEventListener("keydown", e => {
  if (!pasteCard.hidden && (e.key !== "Enter" || e.shiftKey)) revealPaste();
});
$("#box").addEventListener("click", e => {
  const target = e.target as HTMLElement;
  if (target.closest("button,textarea,a") || window.getSelection()?.toString()) return;
  revealPaste();
  field.focus({ preventScroll: true });
});

// 面板沿用全局的方向键和回车。这里补上鼠标打开后的当前项和连续输入定位。
let prefix = "", lastKey = 0;
$("#model").addEventListener("click", () => queueMicrotask(() => {
  prefix = "";
  const current = $("#pop.open [data-act=model].on") ?? $("#pop.open [data-act=model]");
  current?.focus({ preventScroll: true });
  current?.scrollIntoView({ block: "nearest" });
}));
$("#pop").addEventListener("keydown", e => {
  if (e.isComposing || e.keyCode === 229 || e.ctrlKey || e.metaKey || e.altKey || e.key.length !== 1) return;
  if (!(e.target as Element).matches("[data-act=model]")) return;
  const now = performance.now();
  prefix = (now - lastKey < 800 ? prefix : "") + e.key.toLowerCase();
  lastKey = now;
  const rows = [...document.querySelectorAll<HTMLElement>("#pop [data-act=model]")];
  const find = (s: string) => rows.find(b => b.querySelector("span")?.firstChild?.textContent?.toLowerCase().includes(s));
  let match = find(prefix);
  if (!match) {
    prefix = e.key.toLowerCase();
    match = find(prefix);
  }
  if (match) {
    e.preventDefault();
    match.focus();
  }
});

new ResizeObserver(([entry]) => {
  if (!entry) return;
  $("#raft").style.setProperty("--input-height", Math.round(entry.contentRect.height) + "px");
  // 等 main 的观察器写完 --raft-h，再跟到最新一行。上翻阅读时不动滚动位置。
  if (chatView.stick && S.talk) requestAnimationFrame(() => {
    if (chatView.stick && S.talk) $("#chat").scrollTop = $("#chat").scrollHeight;
  });
}).observe($("#box"));
