import { S, talk, project, pickOf, running, keep, type Page } from "../state";
import { drawSide, openShark, closeSideDrawer, openSideDrawer } from "./sidebar";
import { toast, undoNotice } from "./notice";
import { t as tr } from "../../../product/i18n";
import { threads, call, A, retryThread, shell } from "../live";
import { clearEfforts, flip, unslot } from "../table";
import { drawAll, go, place } from "./loop";
import { saveWelcomeStep, reopenWelcome } from "../welcome";
import { selectProject, setPage, leave, see } from "./pages";
import { showWelcome } from "./welcome";
import { openPanel, repanel, where, openPop, np, switchMode, took } from "./panels";
import { $, ic } from "../bits";
import { boxAsk, draftId, saveDraft, routeState, restoreDraft } from "./draft";
import { insertQuote } from "./quote";
import { sea, setThemeMode, redrawPage } from "./theme";
import { setPick, drawBox, who, resizeEditor, editor } from "./composer";
import { canUltracode } from "../../../product/speed";
import { workerBase as childBase } from "../pick";
import { taskSettingsMenu } from "./workers";
import { chatView, updateJump, drawTalk } from "./chat";
import { drawHead } from "./header";
import { loginTool } from "../settings";
import { target, stop, move, halt, resume, asking, unsay } from "../act";
import { closePop } from "../pop";
import { say, PROJECTS, ai, saveLanes } from "../data";
import { planActions } from "./plan-actions";
import { describe, archiveProject, setGone } from "./menus";
import { revealEarlier, forgetLocalImage } from "../files";
import { syncChrome } from "./chrome";
import { tooSoon, ticked } from "../ask";
import { singleJob } from "../../../product/asks";
import { revealAsk, drawAsk, reply, answering, flipAsk, editAnswer, cancelAnswer, submitAnswer } from "./questions";
import { requeue } from "./queue";
import { attach, fileSizes } from "./send";
import { openDeck } from "../deck";
import { openMotion, closeMotion } from "../motion";

const toggleSide = (key: string) => {
  S.open.has(key) ? S.open.delete(key) : S.open.add(key);
  drawSide();
};
let lastAsk = "",
  copied = 0;
export function showPending(list: typeof A.asks) {
  const asks = [...list].sort((a, b) => a.at - b.at),
    ask = asks[asks.findIndex((x) => x.id === lastAsk) + 1] ?? asks[0];
  if (ask) {
    lastAsk = ask.id;
    revealAsk(ask.id);
    see(ask.talk, singleJob(ask) ?? null);
  }
}
const original = new WeakMap<HTMLElement,{html:string;timer:number}>();
async function copyText(value: string, el?: HTMLElement) {
  if (!value) return;
  try {
    await navigator.clipboard.writeText(value);
    if (!el) return toast(tr("已复制"));
    const old = original.get(el);
    clearTimeout(old?.timer);
    const html = old?.html ?? el.innerHTML;
    el.innerHTML=ic("check");
    original.set(el,{html,timer:window.setTimeout(()=>{el.innerHTML=html; original.delete(el);},1200)});
  } catch {
    toast(tr("无法复制"));
  }
}
function responseText(id: string) {
  const k = talk();
  if (!k || S.sub) return "";
  const item = threads.get(k.id)?.findLast((i) => i.id === id);
  return item?.t === "say" ? item.text : "";
}
export const ACT: Record<string, (id: string, el: HTMLElement) => void> = {
  retryTable: () => { saveLanes(); go(); },
  clearEfforts: () => toast(tr("推理强度已改为由总控决定"), clearEfforts()),
  clearEffort: (_, el) => toast(tr("推理强度已改为由总控决定"), clearEfforts(el)),
  copyFolder: () => void copyText(project().raw?.path ?? project().path),
  todo: (id) => {
    if (id === "close") {
      try {
        localStorage.setItem("shark-welcome-todo-closed", "1");
      } catch {
        /* 私有窗口仅关闭当前显示 */
      }
      drawAll();
      return;
    }
    if (id === "connect") {
      saveWelcomeStep(1);
      reopenWelcome();
      if (S.page) setPage("");
      showWelcome(true);
      return;
    }
    if (id === "project") {
      openPanel(document.body, "newp");
      return;
    }
    if (id === "task") {
      $("#text")?.focus();
      return;
    }
    if (id === "phone") {
      setPage("pair");
      return;
    }
  },
  copyReply: (id,el) => void copyText(responseText(id),el),
  copyCode: (_,el) => void copyText(el.closest(".code-wrap")?.querySelector("code")?.textContent ?? "",el),
  quoteReply: (id) => {
    if (!boxAsk()) insertQuote(responseText(id));
  },
  nop: () => {},
  theme: (_, el) => sea(!S.night, el),
  dark: (_, el) => setThemeMode("dark", el),
  light: (_, el) => setThemeMode("light", el),
  model: (id) => {
    setPick({ model: id });
    drawBox();
    repanel();
  },
  ultra: () => {
    const id = who(),
      p = pickOf(id),
      on = !p.ultracode;
    if (on && !canUltracode(childBase(id), p.model)) return;
    setPick({ ultracode: on });
    drawBox();
    repanel();
  },
  latest: () => {
    chatView.stick = true;
    const chat = $("#chat");
    chat.scrollTo({top:chat.scrollHeight,behavior:matchMedia("(prefers-reduced-motion:reduce)").matches?"instant":"smooth"});
    updateJump();
  },
  pond: () => {
    document.body.classList.toggle("show-pond");
    drawHead();
    drawTalk();
  },
  pauseWork: () => {
    if (S.sub) {
      const button = $<HTMLButtonElement>('#only [data-act="halt"]');
      if (button?.dataset.id === S.sub && button.dataset.t === S.talk && !button.closest("[hidden]")) button.click();
      return;
    }
    if (target().kind === "same" && running()) stop();
  },
  expandDraft: () => {
    resizeEditor(!editor.expandedDraft);
  },
  project: selectProject,
  talk: (id) => see(id),
  copyCommand: async (_, el) => {
    if (!where?.terminal) return;
    try {
      await navigator.clipboard.writeText(where.terminal);
    } catch {
      return;
    }
    if (!el.isConnected) return;
    el.textContent = tr("已复制");
    clearTimeout(copied);
    copied = window.setTimeout(() => {
      el.textContent = tr("复制命令");
    }, 2000);
  },
  showTalk: (talk) => {
    closePop();
    void call("talk.show", { talk }).catch(() => {});
  },
  move: (id, el) => move(el.dataset.t!, id),
  halt: (id, el) => halt(el.dataset.t!, id),
  sub: (id, el) => see(el.dataset.t!, id, el.matches("#side .kid") ? `[data-job="${id}"]` : ""),
  workerSettings: (id, el) => {
    const t = talk(),
      u = t?.subs.find((x) => x.id === id);
    if (t && u) openPop(el, taskSettingsMenu(el, t, u));
  },
  shark: (id) => openShark(id),
  asker: (id) => {
    const a = A.asks.find((x) => x.id === id);
    if (a) { revealAsk(id); see(a.talk); }
  },
  branch: (id) => toggleSide("branch:" + id),
  new: () => {
    leave();
    document.body.classList.add("new-view");
    S.draft = null;
    S.talk = null;
    S.sub = null;
    S.who = "split";
    S.to = "same";
    go();
    // 首页可能恢复了上次未发出的文字，明确新建时分工仍从项目默认值开始。
    if (S.draft) {
      S.draft = null;
      go();
    }
    $("#text").focus();
  },
  ...planActions,
  npboss: (id) => {
    np.name = $<HTMLInputElement>("#npn")?.value ?? np.name;
    np.path ||= $<HTMLInputElement>("#npp")?.value.trim() ?? "";
    np.boss = id;
    repanel();
  },
  desc: () => describe(),
  unwait: () => {
    const k = talk();
    if (k?.raw.quotaWait) void call("talk.stop", { talk: k.id, waitOnly: true }).catch(say);
  },
  relogin: (id) => loginTool(id),
  recheck: (id) => { void call("talk.resume", { talk: id }).catch(say); },
  resume: () => {
    S.draft = null;
    S.to = "same";
    chatView.stick = true;
    resume();
  },
  unkeep: (id) => {
    void call("memo.drop", { project: project().id, id }).catch(say);
  },
  pending: () => showPending(A.asks),
  old: (id) => toggleSide("old:" + id),
  jobs: (id) => toggleSide("jobs:" + id),
  archiveProject: (id) => {
    const p = PROJECTS.find((x) => x.id === id);
    if (p && !p.quiet) archiveProject(p);
  },
  archiveTalk: (id) => {
    const t = project().talks.find((x) => x.id === id);
    if (t) setGone(t, "archived");
  },
  quiet: () => {
    S.open.has("quiet") ? S.open.delete("quiet") : S.open.add("quiet");
    drawSide();
  },
  retryThread: (id) => retryThread(id),
  olderItems: () => {
    const sc = $("#chat"),
      oldHeight = sc.scrollHeight,
      oldTop = sc.scrollTop;
    chatView.visibleItems += 120;
    chatView.stick = false;
    drawTalk();
    sc.scrollTop = oldTop + sc.scrollHeight - oldHeight;
  },
  earlierFiles: (id) => {
    revealEarlier(id);
    chatView.stick = false;
    drawTalk();
  },
  open: (id,button) => {
    const flow = button.closest(".stepflow");
    const row = flow?.querySelector<HTMLElement>("li[data-step]:last-child");
    const y = row?.getBoundingClientRect().top;
    S.open.has(id) ? S.open.delete(id) : S.open.add(id);
    chatView.stick = false;
    drawTalk();
    if (row && y !== undefined) {
      const after = flow?.querySelector("li[data-step]:last-child");
      if(after) $("#chat").scrollTop += after.getBoundingClientRect().top-y;
    }
  },
  pool: () => {
    S.pool = !S.pool;
    keep();
    syncChrome();
    go();
  },
  sidecol: () => {
    if (innerWidth <= 800) return;
    S.side = !S.side;
    keep();
    syncChrome();
    if (!S.side && document.activeElement?.closest("#side"))
      document.querySelector<HTMLElement>(".side-btn")?.focus({ preventScroll: true });
    place();
  },
  avatar: (id) => {
    const next = id === "b" ? "b" : "a";
    if (S.avatar === next) return;
    S.avatar = next;
    keep();
    syncChrome();
    go();
    redrawPage();
  },
  split: () => void changeDelivery("split"),
  solo: (id) => void changeDelivery("solo", id),
  prevAsk: () => flipAsk(-1),
  nextAsk: () => flipAsk(1),
  mine: () => editAnswer(),
  cancelAnswer: () => cancelAnswer(),
  sendAnswer: () => submitAnswer(),
  yes: () => reply({ do: "yes" }),
  no: () => editAnswer(),
  choose: (id) => reply({ do: "choose", picks: [id] }),
  always: (_, el) => confirmTrust(el, "always"),
  allowTalk: (_, el) => confirmTrust(el, "talk"),
  tick: (id) => {
    if (tooSoon()) return;
    ticked.set.has(id) ? ticked.set.delete(id) : ticked.set.add(id);
    drawAsk();
  },
  picks: () => reply(ticked.set.size ? { do: "choose", picks: [...ticked.set] } : { do: "no" }),
  attach: () => {
    const owner = draftId;
    if (shell)
      void shell
        .pickFiles({ title: tr("选择要附加的文件"), at: project().raw?.path })
        .then((files) => attach(files, owner));
  },
  unfile: (id) => {
    forgetLocalImage(id);
    fileSizes.delete(id);
    S.files = S.files.filter((f) => f !== id);
    saveDraft(draftId, $<HTMLTextAreaElement>("#text").value, S.files, routeState.lastTarget);
    drawBox();
  },
  unqueue: (id) => {
    const owner = draftId;
    void unsay(id).then((s) => {
      if (s) toast(tr("已撤回"), () => restoreDraft(owner, s.text, s.files));
    });
  },
  requeue,
  folder: () => {
    void shell
      ?.pickFolder({ title: tr("选择项目文件夹"), at: np.path ? np.path.split("/").slice(0, -1).join("/") : undefined })
      .then((x) => x && took(x));
  },
  undo: undoNotice,
  find: () => openDeck(),
  side: (_, el) => (document.body.classList.contains("sided") ? closeSideDrawer() : openSideDrawer(el)),
  page: (id) => setPage(S.page === id ? "" : (id as Page)),
  how: (id) => flip(id),
  unslot: (_, el) => {
    const name = ai(el.dataset.who!).name;
    toast(tr("已从该分类移除 {name}", { name }), unslot(el));
  },
  motion: () => {
    S.motion = !S.motion;
    $("#motion").hidden = !S.motion;
    if (S.motion) openMotion($("#motion"));
    else closeMotion();
  },
};

async function changeDelivery(mode: "split" | "solo", id?: string) {
  const owner = draftId, before = S.who, from = who();
  await switchMode(mode, id);
  if (owner !== draftId || S.who !== mode || (before === mode && from === who())) return;
  const name = ai(who()).name;
  toast(mode === "solo" ? tr("接下来由 {name} 单独处理", { name }) : tr("{name} 按分工表派活", { name }));
}

function confirmTrust(el: HTMLElement, scope: "talk" | "always") {
  const a = asking();
  if (!a?.area || a.saving || a.cut || a.kind === "choice" || tooSoon() || answering.has(a.id) || $("#ask").dataset.question !== a.id) return;
  const { name: project, path, id } = a.area;
  const name = ai(a.who).name;
  const title = A.talks.find(x => x.id === a.talk)?.title || a.talk;
  const head = scope === "talk"
    ? tr("仅在「{title}」这段对话中，允许 {name} 在项目「{project}」（{path}）内操作，含派出的任务。可在设置的「已授权免确认」中收回。", { title, name, project, path })
    : tr("允许 {name} 在项目「{project}」（{path}）的所有对话中操作。可在设置的「已授权免确认」中收回。", { name, project, path });
  openPop(el, [
    { head, label: tr("取消"), do: () => {} },
    { label: scope === "talk" ? tr("这段对话里都允许") : tr("本项目始终允许"), do: () => {
      const current = asking();
      if (current?.id === a.id && !current.cut && current.who === a.who && current.talk === a.talk &&
          current.area?.id === id && current.area.path === path) reply({ do: scope });
      else toast(tr("此请求已处理或已过期"));
    }},
  ]);
}
