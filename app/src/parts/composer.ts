import { type Mode, codexOnly } from "../../../product/contract";
import { t as tr } from "../../../product/i18n";
import { target, asking, stop } from "../act";
import { S, chief, type Pick, pickOf, keep, sub, talk, running, project, steps, EFFORT } from "../state";
import { canUltracode, quickTier } from "../../../product/speed";
import { workerBase as childBase } from "../pick";
import { $, esc, ic, logo } from "../bits";
import { chatView } from "./chat";
import { down, whyDown, ai, load, nameOfModel, member } from "../data";
import { boxAsk, scopeKey, routeState, startingMode, holding, draftTarget, draftId, written, drafts } from "./draft";
import { put } from "./chrome";
import { callName } from "../trace";
import { answering } from "./questions";
import { planButton } from "../plan";
import { colorOf } from "../water";
import { shoalMark } from "../shoal";
import { sending } from "./send";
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
export const editor = { expandedDraft: false };
export function resizeEditor(on: boolean) {
  const field = $<HTMLTextAreaElement>("#text");
  editor.expandedDraft = on;
  field.focus({ preventScroll: true });
  grow(field);
  drawBox();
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
  $("#ask").setAttribute("aria-busy", String(!!card && answering.has(card.id)));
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
    toHtml + carry + (holding() ? `<small class="aside">${tr("这里发出的是消息，不算回答上面的请求")}</small>` : ""),
  );
  $("#routeWarning").hidden = !no;
  put($("#routeWarning"), no ? esc(tr("{name} 当前不可用：{why}", { name: ai(me).name, why: no })) : "");
  routeState.lastTarget = draftTarget();
  const box = $("#box");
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
  $("#who").title = role.title;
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
  const contextTip = k
    ? tr("上下文用量 {n}%：当前对话上下文占用比例", { n: k.ctx })
    : tr("这个项目用掉的 token，按成员分开看");
  $("#use").title = contextTip;
  $("#use").setAttribute("aria-label", contextTip);
  put(
    $("#use"),
    k
      ? `<i class="ring" style="--p:${k.ctx}%"></i><span>${tr("上下文用量 {n}%", { n: k.ctx })}</span>`
      : `${ic("bars")}<span>${tr("项目用量")}</span>`,
  );
  text.placeholder =
    a && a.kind !== "choice"
      ? tr("输入说明并发送，将拒绝这次操作")
      : a
        ? tr("以上都不适用时，在此输入")
        : busy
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
  const sendLabel = halt ? tr("停止") : a && a.kind !== "choice" ? tr("拒绝并回复") : tr("发送");
  sendBtn.title = sendLabel + (halt ? "" : editor.expandedDraft ? "  ⌘ ↵" : "  ↵");
  put(sendBtn, halt ? `<i class="sq"></i>` : ic("up"));
  sendBtn.setAttribute("aria-label", sendLabel);
  $("#draftHelp").hidden = !editor.expandedDraft && !a;
  if (a)
    put(
      $("#draftHelp"),
      [
        written(drafts.get(a.project + "/" + a.talk)) ? tr("任务草稿已保留") : "",
        a.kind === "choice" ? tr("回复问题") : tr("拒绝并回复"),
      ]
        .filter(Boolean)
        .join(" · "),
    );
  else if (editor.expandedDraft) put($("#draftHelp"), tr("⌘ ↵ 发送"));
  put($("#files"), S.files.map(draftFileHtml).join(""));
  drawQueue();
}
/** 输入框跟着字长高，最多占窗口两成；不在写的时候收成两行，别挡着对话。底下的对话同时让出高度。 */
export const grow = (t: HTMLElement) => {
  const line = 24;
  t.style.height = "auto";
  // 不能在指针按下和松开之间缩短草稿，收件人和展开按钮会从指针下移走。
  const full = t.scrollHeight,
    h = editor.expandedDraft
      ? Math.max(92, Math.round(innerHeight * 0.4))
      : Math.min(full, Math.max(line * 3, Math.min(168, Math.round(innerHeight * 0.22))));
  t.style.height = `${h}px`;
  t.classList.toggle("more", full > h + 2);
  document.documentElement.style.setProperty("--grow", `${Math.max(0, h - 34)}px`);
};
