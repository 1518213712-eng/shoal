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
import { openPanel, repanel, where, openPop, np, resetPlanDraft, took } from "./panels";
import { $ } from "../bits";
import { boxAsk, waiting, openDraft, typing, draftId, saveDraft, routeState, restoreDraft } from "./draft";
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
import { say, PROJECTS, ai } from "../data";
import { planActions } from "./plan-actions";
import { describe, archiveProject, setGone } from "./menus";
import { revealEarlier, forgetLocalImage } from "../files";
import { syncChrome } from "./chrome";
import { tooSoon, ticked } from "../ask";
import { singleJob } from "../../../product/asks";
import { drawAsk, reply, answering } from "./questions";
import { requeue } from "./queue";
import { attach } from "./send";
import { openDeck } from "../deck";
import { openMotion, closeMotion } from "../motion";

const toggleSide = (key: string) => {
  S.open.has(key) ? S.open.delete(key) : S.open.add(key);
  drawSide();
};
let lastAsk = "",
  copied = 0;
async function copyText(value: string) {
  if (!value) return;
  try {
    await navigator.clipboard.writeText(value);
    toast(tr("已复制"));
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
  copyReply: (id) => void copyText(responseText(id)),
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
    $("#chat").scrollTop = $("#chat").scrollHeight;
    updateJump();
  },
  pond: () => {
    document.body.classList.toggle("show-pond");
    drawHead();
    drawTalk();
  },
  pauseWork: () => {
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
    if (a) see(a.talk);
  },
  new: () => {
    leave();
    S.draft = null;
    S.talk = null;
    S.sub = null;
    S.who = "split";
    S.to = "same";
    go();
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
  pending: () => {
    const asks = [...A.asks].sort((a, b) => a.at - b.at),
      ask = asks[asks.findIndex((x) => x.id === lastAsk) + 1] ?? asks[0];
    if (ask) {
      lastAsk = ask.id;
      see(ask.talk, singleJob(ask) ?? null);
    }
  },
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
  open: (id) => {
    S.open.has(id) ? S.open.delete(id) : S.open.add(id);
    chatView.stick = false;
    drawTalk();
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
  split: () => {
    if (S.who !== "split") {
      S.who = "split";
      resetPlanDraft();
    }
    go();
    repanel();
  },
  solo: (id) => {
    S.draft = null;
    S.who = "solo";
    if (S.solo !== id) S.next = null;
    S.solo = id;
    go();
    repanel();
  },
  /** 正写着别的，又想在这一条里写几句：草稿先收好，输入框让给它。 */
  mine: () => {
    const a = waiting();
    if (!a || boxAsk() || tooSoon()) return;
    openDraft([a.project, a.talk, a.id].join("/"));
    typing.handedAt = -Infinity;
    drawAsk();
    drawBox();
    $("#text").focus();
  },
  yes: () => reply({ do: "yes" }),
  no: () => reply({ do: "no" }),
  choose: (id) => reply({ do: "choose", picks: [id] }),
  always: (_, el) => {
    const a = asking();
    if (!a || a.kind === "choice" || tooSoon() || answering.has(a.id)) return;
    openPop(el, [
      {
        head: tr("允许 {name} 在「{project}」的当前和后续操作，无需逐步确认。可在设置中收回。", {
          name: ai(a.who).name,
          project: project().name,
        }),
        label: tr("取消"),
        do: () => {},
      },
      {
        label: tr("本项目始终允许"),
        do: () => {
          if (asking()?.id === a.id) reply({ do: "always" });
          else toast(tr("此请求已处理或已过期"));
        },
      },
    ]);
  },
  tick: (id) => {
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
