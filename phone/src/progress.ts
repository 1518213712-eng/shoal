import type {
  PhoneDetail,
  PhoneJob,
  PhoneState,
  PhoneStep,
  PhoneTalk,
} from "../../shared/remote";
import { applyFaceIcon, createFaceIcon } from "./icons";
import type { TextPack } from "./text";

export interface ProgressCallbacks {
  onWatch: (talkId: string | null) => void;
  onGoApprove: (talk: PhoneTalk | PhoneDetail) => boolean;
  onOpenChange: (open: boolean) => void;
}

interface JobRowRefs {
  key: string;
  el: HTMLDivElement;
  icon: HTMLImageElement;
  titleEl: HTMLSpanElement;
  markEl: HTMLSpanElement;
}

interface TalkEntryRefs {
  id: string;
  project: string;
  el: HTMLDivElement;
  mainRow: HTMLButtonElement;
  icon: HTMLImageElement;
  titleEl: HTMLDivElement;
  stateWrap: HTMLDivElement;
  timeEl: HTMLSpanElement;
  jobsWrap: HTMLDivElement;
  jobRows: JobRowRefs[];
  moreEl: HTMLDivElement;
  leavingTimer: number | null;
}

interface ProjectGroupRefs {
  name: string;
  el: HTMLDivElement;
  headingEl: HTMLDivElement;
  listEl: HTMLDivElement;
}

interface DetailStepRefs {
  el: HTMLDivElement;
  textEl: HTMLSpanElement;
  markEl: HTMLSpanElement;
  sig: string;
}

interface DetailJobRefs {
  el: HTMLDivElement;
  icon: HTMLImageElement;
  titleEl: HTMLSpanElement;
  markEl: HTMLSpanElement;
  resultEl: HTMLDivElement;
}

const SVG_NS = "http://www.w3.org/2000/svg";
const CLOSE_DRAG_THRESHOLD_PX = 80;
const SHEET_CLOSE_MS = 200;
const VIEW_PUSH_MS = 220;
const ROW_LEAVE_MS = 160;

function fmtTemplate(tpl: string, vars: Record<string, string | number>): string {
  return tpl.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ""));
}

export function formatDuration(sinceMs: number, nowMs: number): string {
  const totalSec = Math.max(0, Math.floor((nowMs - sinceMs) / 1000));
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const mm = String(mins).padStart(2, "0");
  const ss = String(secs).padStart(2, "0");
  if (hours > 0) {
    return `${hours}:${mm}:${ss}`;
  }
  return `${mm}:${ss}`;
}

export function formatRelativeTime(sinceMs: number, nowMs: number, t: TextPack): string {
  const diffSec = Math.max(0, Math.floor((nowMs - sinceMs) / 1000));
  if (diffSec < 60) return t.timeJustNow;
  if (diffSec < 3600) {
    return fmtTemplate(t.timeMinutesAgo, { n: Math.floor(diffSec / 60) });
  }
  if (diffSec < 86_400) {
    return fmtTemplate(t.timeHoursAgo, { n: Math.floor(diffSec / 3600) });
  }
  if (diffSec < 172_800) {
    return t.timeYesterday;
  }
  return fmtTemplate(t.timeDaysAgo, { n: Math.floor(diffSec / 86_400) });
}

function verbLabel(verb: string, t: TextPack): string {
  switch (verb) {
    case "read":
      return t.verbRead;
    case "edit":
      return t.verbEdit;
    case "run":
      return t.verbRun;
    case "search":
      return t.verbSearch;
    case "web":
      return t.verbWeb;
    case "think":
      return t.verbThink;
    case "tool":
      return t.verbTool;
    default:
      return verb;
  }
}

function createCheckSvg(): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 12 12");
  svg.setAttribute("fill", "none");
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add("mark-svg", "mark-done");
  const path = document.createElementNS(SVG_NS, "path");
  path.setAttribute("d", "M2.2 6.3L4.8 8.9L9.8 3.4");
  path.setAttribute("stroke", "currentColor");
  path.setAttribute("stroke-width", "1.5");
  path.setAttribute("stroke-linecap", "square");
  svg.append(path);
  return svg;
}

function createCrossSvg(): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 12 12");
  svg.setAttribute("fill", "none");
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add("mark-svg", "mark-cut");
  const path = document.createElementNS(SVG_NS, "path");
  path.setAttribute("d", "M3 3L9 9M9 3L3 9");
  path.setAttribute("stroke", "currentColor");
  path.setAttribute("stroke-width", "1.5");
  path.setAttribute("stroke-linecap", "square");
  svg.append(path);
  return svg;
}

type MarkKind = "work" | "ask" | "done" | "cut";

function syncStatusMark(container: HTMLElement, kind: MarkKind): void {
  if (container.dataset.mark === kind) return;
  container.dataset.mark = kind;
  container.textContent = "";
  if (kind === "work") {
    const spin = document.createElement("span");
    spin.className = "mark-spin";
    container.append(spin);
  } else if (kind === "ask") {
    const dot = document.createElement("span");
    dot.className = "mark-ask-dot";
    container.append(dot);
  } else if (kind === "done") {
    container.append(createCheckSvg());
  } else {
    container.append(createCrossSvg());
  }
}

function stepToMark(ok: boolean | undefined): MarkKind {
  if (ok === undefined) return "work";
  return ok ? "done" : "cut";
}

function renderTalkStatusLine(
  container: HTMLElement,
  talk: Pick<PhoneTalk, "state" | "now" | "end">,
  t: TextPack,
): void {
  const sig = `${talk.state}|${talk.now ?? ""}|${talk.end ?? ""}|${t.thinking}|${t.stateDone}`;
  if (container.dataset.sig === sig) return;
  container.dataset.sig = sig;
  container.textContent = "";

  if (talk.state === "work") {
    const dot = document.createElement("span");
    dot.className = "breath-dot";
    dot.setAttribute("aria-hidden", "true");
    const txt = document.createElement("span");
    txt.className = "talk-sub-text";
    txt.textContent = talk.now || t.thinking;
    container.append(dot, txt);
    return;
  }

  if (talk.state === "ask") {
    const prefix = document.createElement("span");
    prefix.className = "talk-prefix-ask";
    prefix.textContent = talk.now ? t.prefixAsk : t.askLabel;
    container.append(prefix);
    if (talk.now) {
      const txt = document.createElement("span");
      txt.className = "talk-sub-text";
      txt.textContent = talk.now;
      container.append(txt);
    }
    return;
  }

  if (talk.state === "cut") {
    const txt = document.createElement("span");
    txt.className = "talk-sub-text";
    txt.textContent = talk.now ? `${t.prefixCut}${talk.now}` : t.stateCutFallback;
    container.append(txt);
    return;
  }

  const txt = document.createElement("span");
  txt.className = "talk-sub-text";
  txt.textContent = talk.end || t.stateDone;
  container.append(txt);
}

function reducedMotion(): boolean {
  try {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}

export class ProgressController {
  private readonly cb: ProgressCallbacks;
  private t: TextPack;

  // 底栏入口元素
  private readonly btnProgress: HTMLButtonElement;
  private readonly btnLabelEl: HTMLSpanElement;
  private readonly btnDotEl: HTMLSpanElement;
  private readonly btnCountEl: HTMLSpanElement;

  // 面板骨架元素
  private readonly layerEl: HTMLDivElement;
  private readonly backdropEl: HTMLDivElement;
  private readonly sheetEl: HTMLElement;
  private readonly dragZoneEl: HTMLDivElement;
  private readonly headListEl: HTMLDivElement;
  private readonly headingEl: HTMLHeadingElement;
  private readonly summaryEl: HTMLSpanElement;
  private readonly btnCloseList: HTMLButtonElement;
  private readonly headDetailEl: HTMLDivElement;
  private readonly btnBack: HTMLButtonElement;
  private readonly backLabelEl: HTMLSpanElement;
  private readonly detailTitleEl: HTMLDivElement;
  private readonly btnCloseDetail: HTMLButtonElement;
  private readonly listViewEl: HTMLDivElement;
  private readonly detailViewEl: HTMLDivElement;

  // 列表就地更新缓存
  private readonly groupsContainer: HTMLDivElement;
  private readonly emptyEl: HTMLDivElement;
  private readonly groups: Map<string, ProjectGroupRefs> = new Map();
  private readonly entries: Map<string, TalkEntryRefs> = new Map();
  private hasRenderedListOnce = false;

  // 详情就地更新引用
  private readonly detailBossIcon: HTMLImageElement;
  private readonly detailBossMeta: HTMLDivElement;
  private readonly detailStateLine: HTMLDivElement;
  private readonly detailTimerEl: HTMLSpanElement;
  private readonly stepsSection: HTMLDivElement;
  private readonly stepsHeadingEl: HTMLDivElement;
  private readonly stepsListEl: HTMLDivElement;
  private detailStepRows: DetailStepRefs[] = [];
  private renderedDetailId: string | null = null;
  private renderedStepSigs: Set<string> = new Set();

  private readonly jobsSection: HTMLDivElement;
  private readonly jobsHeadingEl: HTMLDivElement;
  private readonly jobsListEl: HTMLDivElement;
  private detailJobRows: DetailJobRefs[] = [];

  private readonly lastSection: HTMLDivElement;
  private readonly lastHeadingEl: HTMLDivElement;
  private readonly lastTextEl: HTMLDivElement;

  private readonly approveWrap: HTMLDivElement;
  private readonly btnGoApprove: HTMLButtonElement;

  // 状态
  private openState = false;
  private closingTimer: number | null = null;
  private viewAnimTimer: number | null = null;
  private clockTimer: number | null = null;
  private activeTalkId: string | null = null;
  private talks: PhoneTalk[] = [];
  private detail: PhoneDetail | null = null;
  private suppressClickUntil = 0;

  constructor(t: TextPack, cb: ProgressCallbacks) {
    this.t = t;
    this.cb = cb;

    this.btnProgress = this.must<HTMLButtonElement>("btn-progress");
    this.btnLabelEl = this.must<HTMLSpanElement>("progress-label");
    this.btnDotEl = this.must<HTMLSpanElement>("progress-dot");
    this.btnCountEl = this.must<HTMLSpanElement>("progress-count");

    this.layerEl = this.must<HTMLDivElement>("progress-layer");
    this.backdropEl = this.must<HTMLDivElement>("progress-backdrop");
    this.sheetEl = this.must<HTMLElement>("progress-sheet");
    this.dragZoneEl = this.must<HTMLDivElement>("progress-drag-zone");
    this.headListEl = this.must<HTMLDivElement>("progress-head-list");
    this.headingEl = this.must<HTMLHeadingElement>("progress-heading");
    this.summaryEl = this.must<HTMLSpanElement>("progress-summary");
    this.btnCloseList = this.must<HTMLButtonElement>("btn-progress-close");
    this.headDetailEl = this.must<HTMLDivElement>("progress-head-detail");
    this.btnBack = this.must<HTMLButtonElement>("btn-progress-back");
    this.backLabelEl = this.must<HTMLSpanElement>("progress-back-label");
    this.detailTitleEl = this.must<HTMLDivElement>("progress-detail-title");
    this.btnCloseDetail = this.must<HTMLButtonElement>("btn-progress-close-detail");
    this.listViewEl = this.must<HTMLDivElement>("progress-list-view");
    this.detailViewEl = this.must<HTMLDivElement>("progress-detail-view");

    // 构建列表容器
    this.emptyEl = document.createElement("div");
    this.emptyEl.className = "progress-empty";
    this.groupsContainer = document.createElement("div");
    this.groupsContainer.className = "progress-groups";
    this.listViewEl.append(this.emptyEl, this.groupsContainer);

    // 构建详情骨架
    const hero = document.createElement("div");
    hero.className = "detail-block detail-hero";
    const heroTop = document.createElement("div");
    heroTop.className = "detail-hero-top";
    this.detailBossIcon = createFaceIcon("", "ai-icon ai-icon-lg");
    this.detailBossMeta = document.createElement("div");
    this.detailBossMeta.className = "detail-boss-meta";
    heroTop.append(this.detailBossIcon, this.detailBossMeta);

    const heroBottom = document.createElement("div");
    heroBottom.className = "detail-hero-status";
    this.detailStateLine = document.createElement("div");
    this.detailStateLine.className = "talk-sub";
    this.detailTimerEl = document.createElement("span");
    this.detailTimerEl.className = "talk-time";
    heroBottom.append(this.detailStateLine, this.detailTimerEl);
    hero.append(heroTop, heroBottom);

    this.stepsSection = document.createElement("div");
    this.stepsSection.className = "detail-block";
    this.stepsHeadingEl = document.createElement("div");
    this.stepsHeadingEl.className = "detail-section-title";
    this.stepsListEl = document.createElement("div");
    this.stepsListEl.className = "detail-steps";
    this.stepsSection.append(this.stepsHeadingEl, this.stepsListEl);

    this.jobsSection = document.createElement("div");
    this.jobsSection.className = "detail-block";
    this.jobsHeadingEl = document.createElement("div");
    this.jobsHeadingEl.className = "detail-section-title";
    this.jobsListEl = document.createElement("div");
    this.jobsListEl.className = "detail-jobs";
    this.jobsSection.append(this.jobsHeadingEl, this.jobsListEl);

    this.lastSection = document.createElement("div");
    this.lastSection.className = "detail-block";
    this.lastHeadingEl = document.createElement("div");
    this.lastHeadingEl.className = "detail-section-title";
    this.lastTextEl = document.createElement("div");
    this.lastTextEl.className = "detail-last-text";
    this.lastSection.append(this.lastHeadingEl, this.lastTextEl);

    this.approveWrap = document.createElement("div");
    this.approveWrap.className = "detail-approve-wrap";
    this.btnGoApprove = document.createElement("button");
    this.btnGoApprove.type = "button";
    this.btnGoApprove.className = "detail-approve-btn";
    this.approveWrap.append(this.btnGoApprove);

    this.detailViewEl.append(
      hero,
      this.stepsSection,
      this.jobsSection,
      this.lastSection,
      this.approveWrap,
    );

    this.applyStaticText();
    this.bindEvents();
  }

  private must<T extends HTMLElement>(id: string): T {
    const el = document.getElementById(id);
    if (!el) throw new Error(`missing element #${id}`);
    return el as T;
  }

  isOpen(): boolean {
    return this.openState;
  }

  setTextPack(t: TextPack): void {
    if (this.t === t) return;
    this.t = t;
    this.applyStaticText();
    // 清空缓存的状态行签名以触发语言刷新
    for (const entry of this.entries.values()) {
      delete entry.stateWrap.dataset.sig;
    }
    delete this.detailStateLine.dataset.sig;
    this.renderButton();
    this.renderHeader();
    this.renderList(false);
    if (this.activeTalkId) {
      this.renderDetail(false);
    }
  }

  update(talks: PhoneTalk[], detail: PhoneDetail | null): void {
    if (this.talks === talks && this.detail === detail) return;
    this.talks = talks;
    this.detail = detail;
    this.renderButton();
    this.renderHeader();
    this.renderList(this.openState && this.hasRenderedListOnce);
    if (this.activeTalkId) {
      this.renderDetail(true);
    }
    this.syncClock();
  }

  open(): void {
    if (this.openState) return;
    if (this.closingTimer !== null) {
      window.clearTimeout(this.closingTimer);
      this.closingTimer = null;
    }
    this.openState = true;
    this.btnProgress.setAttribute("aria-expanded", "true");
    this.resetToListImmediate();
    this.renderHeader();
    this.renderList(false);
    this.hasRenderedListOnce = true;

    this.layerEl.hidden = false;
    this.sheetEl.style.transform = "";
    this.sheetEl.style.transition = "";
    this.backdropEl.style.opacity = "";
    this.backdropEl.style.transition = "";

    // 下一帧切到 data-open="true" 触发上滑动画
    this.layerEl.dataset.open = "false";
    void this.sheetEl.offsetHeight;
    this.layerEl.dataset.open = "true";

    this.syncClock();
    this.cb.onOpenChange(true);
  }

  close(): void {
    if (!this.openState) return;
    this.openState = false;
    this.btnProgress.setAttribute("aria-expanded", "false");

    // 关面板时发 {t:"watch", talk: null}
    this.activeTalkId = null;
    this.renderedDetailId = null;
    this.renderedStepSigs.clear();
    this.cb.onWatch(null);

    this.sheetEl.style.transform = "";
    this.sheetEl.style.transition = "";
    this.backdropEl.style.opacity = "";
    this.backdropEl.style.transition = "";
    this.layerEl.dataset.open = "false";

    this.syncClock();
    this.cb.onOpenChange(false);

    if (this.closingTimer !== null) {
      window.clearTimeout(this.closingTimer);
    }
    const waitMs = reducedMotion() ? 160 : SHEET_CLOSE_MS;
    this.closingTimer = window.setTimeout(() => {
      this.closingTimer = null;
      if (!this.openState) {
        this.layerEl.hidden = true;
        this.resetToListImmediate();
      }
    }, waitMs + 20);
  }

  toggle(): void {
    if (this.openState) this.close();
    else this.open();
  }

  private applyStaticText(): void {
    this.btnLabelEl.textContent = this.t.progress;
    this.headingEl.textContent = this.t.progress;
    this.btnCloseList.textContent = this.t.closeSheet;
    this.btnCloseDetail.textContent = this.t.closeSheet;
    this.backLabelEl.textContent = this.t.progress;
    this.emptyEl.textContent = this.t.emptyTalks;
    this.stepsHeadingEl.textContent = this.t.sectionSteps;
    this.jobsHeadingEl.textContent = this.t.sectionJobs;
    this.lastHeadingEl.textContent = this.t.sectionLastReply;
    this.btnGoApprove.textContent = this.t.goToApprove;
  }

  private bindEvents(): void {
    this.btnProgress.addEventListener("click", () => {
      this.toggle();
    });

    // 遮罩：拦截所有触摸，防止穿透到电脑画面，点击直接关闭面板
    this.backdropEl.addEventListener(
      "touchstart",
      (e) => {
        e.stopPropagation();
      },
      { passive: true },
    );
    this.backdropEl.addEventListener(
      "touchmove",
      (e) => {
        e.preventDefault();
        e.stopPropagation();
      },
      { passive: false },
    );
    this.backdropEl.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.close();
    });

    // 面板内触摸也不冒泡到外层
    this.sheetEl.addEventListener(
      "touchstart",
      (e) => {
        e.stopPropagation();
      },
      { passive: true },
    );

    this.btnCloseList.addEventListener("click", () => {
      if (performance.now() < this.suppressClickUntil) return;
      this.close();
    });

    this.btnCloseDetail.addEventListener("click", () => {
      if (performance.now() < this.suppressClickUntil) return;
      this.close();
    });

    this.btnBack.addEventListener("click", () => {
      if (performance.now() < this.suppressClickUntil) return;
      this.backToList();
    });

    this.btnGoApprove.addEventListener("click", () => {
      const target = this.currentDetailOrTalk();
      if (!target) return;
      if (this.cb.onGoApprove(target)) this.close();
      else this.btnGoApprove.textContent = this.t.askOnMac;
    });

    this.bindHeaderDragToClose();
  }

  private bindHeaderDragToClose(): void {
    let tracking = false;
    let dragging = false;
    let startX = 0;
    let startY = 0;
    let deltaY = 0;
    // 横屏时面板从右边滑出，往右拖收起；竖屏从下面出，往下拖收起（和 style.css 的横屏那段一致）
    let side = false;
    const sideQuery = window.matchMedia("(orientation: landscape) and (max-height: 500px)");

    this.dragZoneEl.addEventListener(
      "touchstart",
      (e) => {
        if (!this.openState || e.touches.length !== 1) return;
        const t = e.touches[0]!;
        tracking = true;
        dragging = false;
        startX = t.clientX;
        startY = t.clientY;
        deltaY = 0;
        side = sideQuery.matches;
      },
      { passive: true },
    );

    this.dragZoneEl.addEventListener(
      "touchmove",
      (e) => {
        if (!tracking || e.touches.length !== 1) return;
        const t = e.touches[0]!;
        const dx = side ? t.clientY - startY : t.clientX - startX;
        const dy = side ? t.clientX - startX : t.clientY - startY;

        if (!dragging) {
          if (dy > 8 && dy > Math.abs(dx)) {
            dragging = true;
            if (!reducedMotion()) {
              this.sheetEl.style.transition = "none";
              this.backdropEl.style.transition = "none";
            }
          } else if (Math.abs(dx) > 10 || dy < -10) {
            tracking = false;
            return;
          } else {
            return;
          }
        }

        e.preventDefault();
        deltaY = Math.max(0, dy);
        if (!reducedMotion()) {
          this.sheetEl.style.transform = side ? `translate3d(${Math.round(deltaY)}px, 0, 0)` : `translate3d(0, ${Math.round(deltaY)}px, 0)`;
          const ratio = Math.max(0, 1 - deltaY / 280);
          this.backdropEl.style.opacity = ratio.toFixed(3);
        }
      },
      { passive: false },
    );

    const finish = () => {
      if (!tracking) return;
      tracking = false;
      if (!dragging) return;
      dragging = false;
      this.suppressClickUntil = performance.now() + 320;

      this.sheetEl.style.transition = "";
      this.backdropEl.style.transition = "";

      if (deltaY > CLOSE_DRAG_THRESHOLD_PX) {
        this.close();
      } else {
        this.sheetEl.style.transform = "";
        this.backdropEl.style.opacity = "";
      }
    };

    this.dragZoneEl.addEventListener("touchend", finish);
    this.dragZoneEl.addEventListener("touchcancel", finish);
  }

  private renderButton(): void {
    let workCount = 0;
    let hasAsk = false;
    for (const talk of this.talks) {
      if (talk.state === "work") workCount++;
      if (talk.state === "ask" || talk.jobs.some((j) => j.state === "ask")) {
        hasAsk = true;
      }
    }

    if (workCount === 0 && !hasAsk) {
      this.btnDotEl.hidden = true;
      this.btnCountEl.hidden = true;
      this.btnCountEl.textContent = "";
      this.btnProgress.dataset.state = "idle";
      return;
    }

    this.btnDotEl.hidden = false;
    this.btnDotEl.dataset.mode = hasAsk ? "ask" : "work";
    this.btnProgress.dataset.state = hasAsk ? "ask" : "work";

    if (workCount > 0) {
      this.btnCountEl.hidden = false;
      this.btnCountEl.textContent = String(workCount);
    } else {
      this.btnCountEl.hidden = true;
      this.btnCountEl.textContent = "";
    }
  }

  private renderHeader(): void {
    const inDetail = this.activeTalkId !== null;
    this.headListEl.hidden = inDetail;
    this.headDetailEl.hidden = !inDetail;

    let workCount = 0;
    let askCount = 0;
    for (const talk of this.talks) {
      if (talk.state === "work") workCount++;
      else if (talk.state === "ask") askCount++;
    }

    if (this.talks.length === 0) {
      this.summaryEl.textContent = "";
    } else {
      const parts: string[] = [];
      if (workCount > 0) parts.push(fmtTemplate(this.t.summaryWorking, { n: workCount }));
      if (askCount > 0) parts.push(fmtTemplate(this.t.summaryAsking, { n: askCount }));
      this.summaryEl.textContent = parts.length > 0 ? parts.join(" · ") : this.t.summaryAllDone;
    }

    if (inDetail) {
      const cur = this.currentDetailOrTalk();
      if (cur && this.detailTitleEl.textContent !== cur.title) {
        this.detailTitleEl.textContent = cur.title;
      }
    }
  }

  private renderList(animateDiff: boolean): void {
    const nowMs = Date.now();
    const isEmpty = this.talks.length === 0;
    this.emptyEl.hidden = !isEmpty;
    this.groupsContainer.hidden = isEmpty;

    // 按项目分组，组的先后按组里最靠前那段对话的先后
    const orderedGroups: { name: string; list: PhoneTalk[] }[] = [];
    const groupByName = new Map<string, { name: string; list: PhoneTalk[] }>();
    const incomingIds = new Set<string>();

    for (const talk of this.talks) {
      incomingIds.add(talk.id);
      let g = groupByName.get(talk.project);
      if (!g) {
        g = { name: talk.project, list: [] };
        groupByName.set(talk.project, g);
        orderedGroups.push(g);
      }
      g.list.push(talk);
    }

    // 处理消失的对话行（淡出后移除）
    for (const [id, entry] of this.entries) {
      if (!incomingIds.has(id)) {
        if (animateDiff && !isEmpty) {
          if (entry.leavingTimer === null) {
            entry.el.classList.remove("is-entering");
            entry.el.classList.add("is-leaving");
            entry.leavingTimer = window.setTimeout(() => {
              entry.el.remove();
              this.entries.delete(id);
              this.cleanupEmptyGroups(groupByName);
            }, ROW_LEAVE_MS);
          }
        } else {
          if (entry.leavingTimer !== null) window.clearTimeout(entry.leavingTimer);
          entry.el.remove();
          this.entries.delete(id);
        }
      }
    }

    // 按顺序就地更新项目组与对话行
    let prevGroupNode: HTMLElement | null = null;
    for (const g of orderedGroups) {
      let gRef = this.groups.get(g.name);
      if (!gRef) {
        const el = document.createElement("div");
        el.className = "project-group";
        const headingEl = document.createElement("div");
        headingEl.className = "project-heading";
        headingEl.textContent = g.name;
        headingEl.title = g.name;
        const listEl = document.createElement("div");
        listEl.className = "project-talks";
        el.append(headingEl, listEl);
        gRef = { name: g.name, el, headingEl, listEl };
        this.groups.set(g.name, gRef);
      } else if (gRef.headingEl.textContent !== g.name) {
        gRef.headingEl.textContent = g.name;
        gRef.headingEl.title = g.name;
      }

      this.placeInOrder(this.groupsContainer, gRef.el, prevGroupNode);
      prevGroupNode = gRef.el;

      let prevEntryNode: HTMLElement | null = null;
      for (const talk of g.list) {
        let entry = this.entries.get(talk.id);
        const isNew = !entry;
        if (!entry) {
          entry = this.createTalkEntry(talk);
          this.entries.set(talk.id, entry);
          if (animateDiff) {
            entry.el.classList.add("is-entering");
          }
        } else {
          if (entry.leavingTimer !== null) {
            window.clearTimeout(entry.leavingTimer);
            entry.leavingTimer = null;
            entry.el.classList.remove("is-leaving");
          }
          entry.project = talk.project;
        }

        this.syncTalkEntry(entry, talk, nowMs);
        this.placeInOrder(gRef.listEl, entry.el, prevEntryNode);
        prevEntryNode = entry.el;

        if (isNew && animateDiff) {
          const createdEl = entry.el;
          window.setTimeout(() => createdEl.classList.remove("is-entering"), 200);
        }
      }
    }

    this.cleanupEmptyGroups(groupByName);
  }

  private cleanupEmptyGroups(activeGroups: Map<string, unknown>): void {
    for (const [name, gRef] of this.groups) {
      if (!activeGroups.has(name) && gRef.listEl.childElementCount === 0) {
        gRef.el.remove();
        this.groups.delete(name);
      }
    }
  }

  private placeInOrder(parent: HTMLElement, child: HTMLElement, after: HTMLElement | null): void {
    const expected = after ? after.nextElementSibling : parent.firstElementChild;
    if (expected === child) return;
    parent.insertBefore(child, expected ?? null);
  }

  private createTalkEntry(talk: PhoneTalk): TalkEntryRefs {
    const el = document.createElement("div");
    el.className = "talk-entry";

    const mainRow = document.createElement("button");
    mainRow.type = "button";
    mainRow.className = "talk-row";

    const icon = createFaceIcon(talk.face, "ai-icon ai-icon-lg");

    const mid = document.createElement("div");
    mid.className = "talk-mid";
    const titleEl = document.createElement("div");
    titleEl.className = "talk-title";
    const stateWrap = document.createElement("div");
    stateWrap.className = "talk-sub";
    mid.append(titleEl, stateWrap);

    const timeEl = document.createElement("span");
    timeEl.className = "talk-time";

    mainRow.append(icon, mid, timeEl);

    const jobsWrap = document.createElement("div");
    jobsWrap.className = "talk-jobs";
    jobsWrap.hidden = true;

    const moreEl = document.createElement("div");
    moreEl.className = "talk-jobs-more";
    moreEl.hidden = true;

    el.append(mainRow, jobsWrap, moreEl);

    const id = talk.id;
    el.addEventListener("click", () => {
      this.openDetail(id);
    });

    return {
      id,
      project: talk.project,
      el,
      mainRow,
      icon,
      titleEl,
      stateWrap,
      timeEl,
      jobsWrap,
      jobRows: [],
      moreEl,
      leavingTimer: null,
    };
  }

  private syncTalkEntry(entry: TalkEntryRefs, talk: PhoneTalk, nowMs: number): void {
    entry.el.dataset.state = talk.state;
    applyFaceIcon(entry.icon, talk.face);
    if (entry.titleEl.textContent !== talk.title) {
      entry.titleEl.textContent = talk.title;
      entry.titleEl.title = talk.title;
    }
    renderTalkStatusLine(entry.stateWrap, talk, this.t);

    entry.timeEl.dataset.state = talk.state;
    entry.timeEl.dataset.since = String(talk.since);
    const nextTime =
      talk.state === "work"
        ? formatDuration(talk.since, nowMs)
        : formatRelativeTime(talk.since, nowMs, this.t);
    if (entry.timeEl.textContent !== nextTime) {
      entry.timeEl.textContent = nextTime;
    }

    // 只有正在做或等人点头的那段才列活；做完的不列活
    const showJobs = (talk.state === "work" || talk.state === "ask") && talk.jobs.length > 0;
    entry.jobsWrap.hidden = !showJobs;
    if (showJobs) {
      this.syncInlineJobs(entry, talk.jobs);
    }

    const showMore =
      (talk.state === "work" || talk.state === "ask") &&
      typeof talk.more === "number" &&
      talk.more > 0;
    entry.moreEl.hidden = !showMore;
    if (showMore) {
      const moreTxt = fmtTemplate(this.t.moreJobs, { n: talk.more! });
      if (entry.moreEl.textContent !== moreTxt) {
        entry.moreEl.textContent = moreTxt;
      }
    }
  }

  private syncInlineJobs(entry: TalkEntryRefs, jobs: PhoneJob[]): void {
    while (entry.jobRows.length > jobs.length) {
      const removed = entry.jobRows.pop()!;
      removed.el.remove();
    }

    for (let i = 0; i < jobs.length; i++) {
      const job = jobs[i]!;
      let row = entry.jobRows[i];
      if (!row) {
        const el = document.createElement("div");
        el.className = "job-row";
        const icon = createFaceIcon(job.face, "ai-icon ai-icon-sm");
        const titleEl = document.createElement("span");
        titleEl.className = "job-title";
        const markEl = document.createElement("span");
        markEl.className = "status-mark";
        el.append(icon, titleEl, markEl);
        entry.jobsWrap.append(el);
        row = { key: `${job.who}:${i}`, el, icon, titleEl, markEl };
        entry.jobRows.push(row);
      }

      applyFaceIcon(row.icon, job.face);
      if (row.titleEl.textContent !== job.title) {
        row.titleEl.textContent = job.title;
        row.titleEl.title = job.title;
      }
      syncStatusMark(row.markEl, job.state);
    }
  }

  private openDetail(talkId: string): void {
    if (this.activeTalkId === talkId) return;
    this.activeTalkId = talkId;
    this.renderedDetailId = null;
    this.renderedStepSigs.clear();

    this.cb.onWatch(talkId);
    this.renderHeader();
    this.renderDetail(false);
    this.detailViewEl.scrollTop = 0;

    this.transitionViews("to-detail");
    this.syncClock();
  }

  private backToList(): void {
    if (this.activeTalkId === null) return;
    this.activeTalkId = null;
    this.renderedDetailId = null;
    this.renderedStepSigs.clear();

    this.cb.onWatch(null);
    this.renderHeader();
    this.transitionViews("to-list");
    this.syncClock();
  }

  private resetToListImmediate(): void {
    if (this.viewAnimTimer !== null) {
      window.clearTimeout(this.viewAnimTimer);
      this.viewAnimTimer = null;
    }
    this.activeTalkId = null;
    this.renderedDetailId = null;
    this.renderedStepSigs.clear();
    this.listViewEl.hidden = false;
    this.detailViewEl.hidden = true;
    this.listViewEl.classList.remove(
      "view-enter-from-right",
      "view-enter-from-left",
      "view-exit-to-left",
      "view-exit-to-right",
    );
    this.detailViewEl.classList.remove(
      "view-enter-from-right",
      "view-enter-from-left",
      "view-exit-to-left",
      "view-exit-to-right",
    );
  }

  private transitionViews(dir: "to-detail" | "to-list"): void {
    if (this.viewAnimTimer !== null) {
      window.clearTimeout(this.viewAnimTimer);
      this.viewAnimTimer = null;
    }

    const incoming = dir === "to-detail" ? this.detailViewEl : this.listViewEl;
    const outgoing = dir === "to-detail" ? this.listViewEl : this.detailViewEl;
    const enterCls = dir === "to-detail" ? "view-enter-from-right" : "view-enter-from-left";
    const exitCls = dir === "to-detail" ? "view-exit-to-left" : "view-exit-to-right";

    incoming.classList.remove(
      "view-enter-from-right",
      "view-enter-from-left",
      "view-exit-to-left",
      "view-exit-to-right",
    );
    outgoing.classList.remove(
      "view-enter-from-right",
      "view-enter-from-left",
      "view-exit-to-left",
      "view-exit-to-right",
    );

    incoming.hidden = false;
    outgoing.hidden = false;
    incoming.classList.add(enterCls);
    outgoing.classList.add(exitCls);

    this.viewAnimTimer = window.setTimeout(() => {
      this.viewAnimTimer = null;
      outgoing.hidden = true;
      incoming.classList.remove(enterCls);
      outgoing.classList.remove(exitCls);
    }, VIEW_PUSH_MS + 20);
  }

  private currentDetailOrTalk(): PhoneDetail | PhoneTalk | null {
    if (!this.activeTalkId) return null;
    if (this.detail && this.detail.id === this.activeTalkId) {
      return this.detail;
    }
    return this.talks.find((t) => t.id === this.activeTalkId) ?? null;
  }

  private renderDetail(animateNewStep: boolean): void {
    const cur = this.currentDetailOrTalk();
    if (!cur) return;

    const fullDetail = this.detail && this.detail.id === cur.id ? this.detail : null;
    const isSameTalk = this.renderedDetailId === cur.id;
    const nowMs = Date.now();

    if (this.detailTitleEl.textContent !== cur.title) {
      this.detailTitleEl.textContent = cur.title;
      this.detailTitleEl.title = cur.title;
    }

    // 第一块：总控图标 + {boss} · {model} + 状态行（work 时右边计时）
    applyFaceIcon(this.detailBossIcon, cur.face);
    const metaText = cur.model ? `${cur.boss} · ${cur.model}` : cur.boss;
    if (this.detailBossMeta.textContent !== metaText) {
      this.detailBossMeta.textContent = metaText;
    }
    renderTalkStatusLine(this.detailStateLine, cur, this.t);

    this.detailTimerEl.dataset.state = cur.state;
    this.detailTimerEl.dataset.since = String(cur.since);
    if (cur.state === "work") {
      this.detailTimerEl.hidden = false;
      this.detailTimerEl.textContent = formatDuration(cur.since, nowMs);
    } else {
      this.detailTimerEl.hidden = true;
      this.detailTimerEl.textContent = "";
    }

    // 第二块：最近几步
    const steps: PhoneStep[] = fullDetail ? fullDetail.steps : [];
    if (steps.length === 0) {
      this.stepsSection.hidden = true;
    } else {
      this.stepsSection.hidden = false;
      this.syncDetailSteps(steps, animateNewStep && isSameTalk && this.renderedStepSigs.size > 0);
    }

    // 第三块：派出去的活（在 detail 到达前，可先用列表自带的 jobs 占位）
    const allJobs: (PhoneJob & { result?: string })[] = fullDetail ? fullDetail.all : cur.jobs;
    if (allJobs.length === 0) {
      this.jobsSection.hidden = true;
    } else {
      this.jobsSection.hidden = false;
      this.syncDetailJobs(allJobs);
    }

    // 第四块：最后的回复
    const lastText = fullDetail?.last ?? "";
    if (!lastText) {
      this.lastSection.hidden = true;
      this.lastTextEl.textContent = "";
    } else {
      this.lastSection.hidden = false;
      if (this.lastTextEl.textContent !== lastText) {
        this.lastTextEl.textContent = lastText;
      }
    }

    // 底部「去批准」按钮
    this.approveWrap.hidden = cur.state !== "ask";
    this.btnGoApprove.textContent = this.t.goToApprove;

    if (fullDetail) {
      this.renderedDetailId = cur.id;
    }
  }

  private syncDetailSteps(steps: PhoneStep[], allowStepAnim: boolean): void {
    while (this.detailStepRows.length > steps.length) {
      const removed = this.detailStepRows.pop()!;
      removed.el.remove();
    }

    const nextSigs = new Set<string>();
    for (let i = 0; i < steps.length; i++) {
      const step = steps[i]!;
      const sig = `${step.verb}:${step.what}`;
      nextSigs.add(sig);

      let row = this.detailStepRows[i];
      if (!row) {
        const el = document.createElement("div");
        el.className = "step-row";
        const textEl = document.createElement("span");
        textEl.className = "step-text";
        const markEl = document.createElement("span");
        markEl.className = "status-mark";
        el.append(textEl, markEl);
        this.stepsListEl.append(el);
        row = { el, textEl, markEl, sig: "" };
        this.detailStepRows.push(row);
      }

      const vLabel = verbLabel(step.verb, this.t);
      const lineText = step.what ? `${vLabel} ${step.what}` : vLabel;
      if (row.textEl.textContent !== lineText) {
        row.textEl.textContent = lineText;
        row.textEl.title = lineText;
      }
      syncStatusMark(row.markEl, stepToMark(step.ok));

      const isBrandNew = allowStepAnim && !this.renderedStepSigs.has(sig) && i === steps.length - 1;
      row.sig = sig;
      if (isBrandNew) {
        row.el.classList.remove("is-new");
        void row.el.offsetWidth;
        row.el.classList.add("is-new");
      }
    }

    this.renderedStepSigs = nextSigs;
  }

  private syncDetailJobs(jobs: (PhoneJob & { result?: string })[]): void {
    while (this.detailJobRows.length > jobs.length) {
      const removed = this.detailJobRows.pop()!;
      removed.el.remove();
    }

    for (let i = 0; i < jobs.length; i++) {
      const job = jobs[i]!;
      let row = this.detailJobRows[i];
      if (!row) {
        const el = document.createElement("div");
        el.className = "detail-job-item";
        const top = document.createElement("div");
        top.className = "detail-job-top";
        const icon = createFaceIcon(job.face, "ai-icon ai-icon-sm");
        const titleEl = document.createElement("span");
        titleEl.className = "detail-job-title";
        const markEl = document.createElement("span");
        markEl.className = "status-mark";
        top.append(icon, titleEl, markEl);

        const resultEl = document.createElement("div");
        resultEl.className = "detail-job-result";
        resultEl.hidden = true;

        el.append(top, resultEl);
        this.jobsListEl.append(el);
        row = { el, icon, titleEl, markEl, resultEl };
        this.detailJobRows.push(row);
      }

      applyFaceIcon(row.icon, job.face);
      if (row.titleEl.textContent !== job.title) {
        row.titleEl.textContent = job.title;
        row.titleEl.title = job.title;
      }
      syncStatusMark(row.markEl, job.state);

      const showResult = job.state === "done" && Boolean(job.result);
      row.resultEl.hidden = !showResult;
      if (showResult && row.resultEl.textContent !== job.result!) {
        row.resultEl.textContent = job.result!;
        row.resultEl.title = job.result!;
      }
    }
  }

  private syncClock(): void {
    const hasRunning = this.talks.some((t) => t.state === "work");
    const needTick = this.openState && (hasRunning || this.talks.length > 0);
    if (!needTick) {
      if (this.clockTimer !== null) {
        window.clearInterval(this.clockTimer);
        this.clockTimer = null;
      }
      return;
    }
    if (this.clockTimer !== null) return;
    this.clockTimer = window.setInterval(() => {
      if (!this.openState) return;
      const nowMs = Date.now();
      for (const entry of this.entries.values()) {
        const since = Number(entry.timeEl.dataset.since || "0");
        if (!since) continue;
        const st = entry.timeEl.dataset.state as PhoneState | undefined;
        const txt =
          st === "work"
            ? formatDuration(since, nowMs)
            : formatRelativeTime(since, nowMs, this.t);
        if (entry.timeEl.textContent !== txt) {
          entry.timeEl.textContent = txt;
        }
      }
      if (this.activeTalkId && !this.detailTimerEl.hidden) {
        const since = Number(this.detailTimerEl.dataset.since || "0");
        if (since > 0) {
          const txt = formatDuration(since, nowMs);
          if (this.detailTimerEl.textContent !== txt) {
            this.detailTimerEl.textContent = txt;
          }
        }
      }
    }, 1000);
  }
}
