// 进度面板：哪几段在做、做到哪、谁在等你。点一段就地展开成详情，返回时还在原来的位置。
import type { PhoneDetail, PhoneState, PhoneStep, PhoneTalk } from "../../shared/remote";
import { block, dropLayer, pushLayer } from "./feel";
import { colorOf } from "./fish";
import { applyFaceIcon, createFaceIcon, resolveFace } from "./icons";
import { Sheet } from "./sheet";
import type { TextPack } from "./text";
import { calm } from "./theme";

export interface ProgressCallbacks {
  onWatch: (talkId: string | null) => void;
  /** 这段在等的那条，手机上批得了吗。 */
  canApprove: (talk: PhoneTalk | PhoneDetail) => boolean;
  onGoApprove: (talk: PhoneTalk | PhoneDetail) => boolean;
  onOpenChange: (open: boolean) => void;
  sideways: () => boolean;
}

const fill = (tpl: string, n: number): string => tpl.replace("{n}", String(n));

export function formatDuration(sinceMs: number, nowMs: number): string {
  const s = Math.max(0, Math.floor((nowMs - sinceMs) / 1000)), two = (n: number) => String(n).padStart(2, "0");
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return h ? `${h}:${two(m)}:${two(s % 60)}` : `${two(m)}:${two(s % 60)}`;
}

export function formatRelativeTime(sinceMs: number, nowMs: number, t: TextPack): string {
  const s = Math.max(0, Math.floor((nowMs - sinceMs) / 1000));
  if (s < 60) return t.timeJustNow;
  if (s < 3600) return fill(t.timeMinutesAgo, Math.floor(s / 60));
  if (s < 86_400) return fill(t.timeHoursAgo, Math.floor(s / 3600));
  return s < 172_800 ? t.timeYesterday : fill(t.timeDaysAgo, Math.floor(s / 86_400));
}

const RANK: Record<PhoneState, number> = { ask: 0, work: 1, cut: 2, done: 2 };
/** 派出去的活在等人，这一段也算在等你。 */
export const stateOf = (talk: PhoneTalk): PhoneState => (talk.state !== "ask" && talk.jobs.some((j) => j.state === "ask") ? "ask" : talk.state);
/** 等你的排最前，再是正在做的，其余按电脑给的先后。 */
export const inOrder = (talks: readonly PhoneTalk[]): PhoneTalk[] => talks.map((talk, i) => ({ talk, i })).sort((a, b) => RANK[stateOf(a.talk)] - RANK[stateOf(b.talk)] || a.i - b.i).map((x) => x.talk);

const make = (tag: string, cls: string, ...kids: (Node | string)[]): HTMLElement => {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (tag === "button") (el as HTMLButtonElement).type = "button";
  el.append(...kids);
  return el;
};
const say = (el: HTMLElement, text: string): void => { if (el.textContent !== text) el.textContent = text; };
const byId = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

type MarkKind = "work" | "ask" | "done" | "cut";
const PATHS: Partial<Record<MarkKind, string>> = { done: "M2.2 6.3 4.8 8.9 9.8 3.4", cut: "M3 3l6 6M9 3 3 9" };
function mark(el: HTMLElement, kind: MarkKind): void {
  if (el.dataset.mark === kind) return;
  el.dataset.mark = kind;
  el.replaceChildren();
  const d = PATHS[kind];
  if (!d) return;
  const ns = "http://www.w3.org/2000/svg", svg = document.createElementNS(ns, "svg"), path = document.createElementNS(ns, "path");
  svg.setAttribute("viewBox", "0 0 12 12");
  svg.setAttribute("aria-hidden", "true");
  path.setAttribute("d", d);
  svg.append(path);
  el.append(svg);
}

/** 同一批行就地更新，多的删、少的加。 */
function rows<T>(box: HTMLElement, list: readonly T[], create: () => HTMLElement, sync: (el: HTMLElement, x: T, fresh: boolean) => void): void {
  while (box.childElementCount > list.length) box.lastElementChild!.remove();
  list.forEach((x, i) => {
    let el = box.children[i] as HTMLElement | undefined;
    const fresh = !el;
    if (!el) { el = create(); box.append(el); }
    sync(el, x, fresh);
  });
}

interface Row { id: string; el: HTMLElement; main: HTMLButtonElement; icon: HTMLImageElement; project: HTMLElement; title: HTMLElement; sub: HTMLElement; time: HTMLElement; jobs: HTMLElement; more: HTMLElement }

export class ProgressController {
  private readonly btn = byId<HTMLButtonElement>("btn-progress");
  private readonly btnLabel = byId("progress-label");
  private readonly btnDot = byId("progress-dot");
  private readonly btnCount = byId("progress-count");
  private readonly heading = byId("progress-heading");
  private readonly summary = byId("progress-summary");
  private readonly back = byId<HTMLButtonElement>("btn-progress-back");
  private readonly shut = byId<HTMLButtonElement>("btn-progress-close");
  private readonly list = byId("progress-list-view");
  private readonly view = byId("progress-detail-view");
  private readonly sheet: Sheet;

  private readonly empty = make("div", "progress-empty", make("div", "empty-water"), make("b", ""), make("p", ""));
  private readonly zones = (["ask", "work", "rest"] as const).map((kind) => { const h = make("h3", "zone-title"), box = make("div", "zone-list"), el = make("section", "zone", h, box); el.dataset.kind = kind; return { kind, el, h, box }; });
  private readonly entries = new Map<string, Row>();

  private readonly d = {
    page: make("div", "detail"), icon: createFaceIcon("", "ai-icon ai-icon-lg"), project: make("span", "talk-project"), time: make("span", "talk-time"), title: make("h2", "detail-title"),
    boss: make("p", "detail-boss"), sub: make("p", "talk-sub"), trail: make("div", "trail", make("i", "")), go: make("button", "detail-go") as HTMLButtonElement,
    stepsHead: make("h3", "zone-title"), steps: make("div", "detail-steps"), jobsHead: make("h3", "zone-title"), jobs: make("div", "detail-jobs"), lastHead: make("h3", "zone-title"), last: make("div", "detail-last"),
  };

  private talks: PhoneTalk[] = [];
  private detail: PhoneDetail | null = null;
  private active: string | null = null;
  private lost = false;
  private clock = 0;
  private morph: { clip: Animation; body: Animation; closing: boolean } | null = null;
  private stepsSeen = "";

  constructor(private t: TextPack, private readonly cb: ProgressCallbacks) {
    this.list.append(this.empty, ...this.zones.map((z) => z.el));
    const d = this.d, top = make("div", "detail-top", make("div", "talk-over", d.icon, d.project, d.time), d.title, d.boss, d.sub, d.trail, d.go);
    d.page.append(top, d.stepsHead, d.steps, d.jobsHead, d.jobs, d.lastHead, d.last);
    this.view.append(d.page);
    this.sheet = new Sheet(byId("progress-layer"), byId("progress-sheet"), byId("progress-backdrop"), () => (this.active ? this.view : this.list), (open) => this.toggled(open), cb.sideways);
    document.addEventListener("visibilitychange", () => this.tick());
    this.btn.addEventListener("click", () => (this.sheet.isOpen() ? this.sheet.close() : this.open()));
    this.shut.addEventListener("click", () => this.sheet.close());
    this.back.addEventListener("click", () => this.leave());
    d.go.addEventListener("click", () => {
      const talk = this.current();
      if (talk && this.cb.onGoApprove(talk)) this.sheet.close();
    });
    this.words();
  }

  isOpen(): boolean { return this.sheet.isOpen(); }
  close(): void { this.sheet.close(); }
  setTextPack(t: TextPack): void { this.t = t; this.words(); this.draw(); }

  update(talks: PhoneTalk[], detail: PhoneDetail | null, lost: boolean): void {
    if (this.talks === talks && this.detail === detail && this.lost === lost) return;
    this.talks = talks; this.detail = detail; this.lost = lost;
    // 正看着的那段从列表里没了（太久、被删了）：回列表，不对着一页不会再变的旧内容
    if (this.active && !lost && !talks.some((x) => x.id === this.active)) this.leave();
    this.draw();
  }
  /** 请求变了，「去处理」能不能点要跟着变。 */
  refresh(): void { if (this.active) this.drawDetail(); }

  private open(): void {
    this.reset();
    this.sheet.open();
  }
  private toggled(open: boolean): void {
    this.btn.setAttribute("aria-expanded", String(open));
    if (open) this.draw();
    else if (this.active) { dropLayer(this.leaveByBack); this.active = null; this.cb.onWatch(null); }
    this.tick();
    this.cb.onOpenChange(open);
  }
  private reset(): void {
    this.endMorph();
    this.active = null;
    this.view.hidden = true;
    block(this.list, false);
    this.list.scrollTop = 0;
    this.head();
  }

  private words(): void {
    const t = this.t, d = this.d;
    say(this.btnLabel, t.progress); say(this.shut, t.closeSheet);
    this.back.setAttribute("aria-label", t.backToList);
    say(this.empty.children[1] as HTMLElement, t.emptyTitle); say(this.empty.children[2] as HTMLElement, t.emptyTalks);
    for (const z of this.zones) say(z.h, z.kind === "ask" ? t.zoneAsk : z.kind === "work" ? t.zoneWork : t.zoneRest);
    say(d.stepsHead, t.sectionSteps); say(d.jobsHead, t.sectionJobs); say(d.lastHead, t.sectionLastReply);
  }

  private draw(): void {
    const work = this.talks.filter((x) => stateOf(x) === "work").length, ask = this.talks.filter((x) => stateOf(x) === "ask").length;
    this.btnDot.hidden = !ask;
    this.btnCount.hidden = !work;
    say(this.btnCount, work ? String(work) : "");
    this.btn.dataset.state = ask ? "ask" : work ? "work" : "idle";
    const parts = [ask ? fill(this.t.summaryAsking, ask) : "", work ? fill(this.t.summaryWorking, work) : ""].filter(Boolean);
    say(this.summary, this.lost ? this.t.summaryLost : !this.talks.length ? "" : parts.join(" · ") || this.t.summaryAllDone);
    // 没打开就不建那些行：连着的时候每秒都会来一次
    if (!this.sheet.isOpen()) return;
    this.head();
    this.drawList();
    if (this.active) this.drawDetail();
    this.tick();
  }

  private head(): void {
    const inside = !!this.active;
    this.back.hidden = !inside;
    say(this.heading, inside ? this.t.detailHead : this.t.progress);
    this.summary.hidden = inside && !this.lost;
  }

  private drawList(): void {
    const now = Date.now(), talks = inOrder(this.talks), keep = new Set(talks.map((x) => x.id));
    this.empty.hidden = talks.length > 0;
    for (const [id, r] of this.entries) if (!keep.has(id)) { r.el.remove(); this.entries.delete(id); }
    const top = this.list.scrollTop;
    for (const z of this.zones) {
      const own = talks.filter((x) => { const s = stateOf(x); return z.kind === "rest" ? s === "done" || s === "cut" : s === z.kind; });
      z.el.hidden = !own.length;
      own.forEach((talk, i) => {
        let r = this.entries.get(talk.id);
        if (!r) this.entries.set(talk.id, (r = this.row(talk.id)));
        this.sync(r, talk, now);
        if (z.box.children[i] !== r.el) z.box.insertBefore(r.el, z.box.children[i] ?? null);
      });
    }
    if (this.list.scrollTop !== top) this.list.scrollTop = top;
  }

  private row(id: string): Row {
    const icon = createFaceIcon("", "ai-icon ai-icon-lg"), project = make("span", "talk-project"), time = make("span", "talk-time"), title = make("span", "talk-title"), sub = make("span", "talk-sub");
    const main = make("button", "talk-main", make("span", "talk-over", icon, project, time), title, sub, make("span", "trail", make("i", ""))) as HTMLButtonElement;
    const jobs = make("div", "talk-jobs"), more = make("p", "talk-more"), el = make("div", "talk", main, jobs, more);
    main.addEventListener("click", () => this.enter(id));
    return { id, el, main, icon, project, title, sub, time, jobs, more };
  }

  private sync(r: Row, talk: PhoneTalk, now: number): void {
    const live = talk.state === "work" || talk.state === "ask";
    r.el.dataset.state = talk.state;
    r.el.style.setProperty("--who", colorOf(resolveFace(talk.face).key));
    applyFaceIcon(r.icon, talk.face);
    say(r.project, talk.project); say(r.title, talk.title);
    this.line(r.sub, talk);
    this.stamp(r.time, talk, now);
    // 做完的不列活
    r.jobs.hidden = !live || !talk.jobs.length;
    if (live) this.jobs(r.jobs, talk.jobs);
    r.more.hidden = !live || !talk.more;
    if (talk.more) say(r.more, fill(this.t.moreJobs, talk.more));
  }

  private line(el: HTMLElement, talk: PhoneTalk): void {
    const t = this.t;
    el.dataset.state = talk.state;
    say(el, talk.state === "work" ? talk.now || t.thinking : talk.state === "ask" ? talk.now || t.askLabel : talk.state === "cut" ? (talk.now ? t.prefixCut + talk.now : t.stateCutFallback) : talk.end || t.stateDone);
  }
  private stamp(el: HTMLElement, talk: PhoneTalk, now: number): void {
    say(el, talk.state === "work" ? formatDuration(talk.since, now) : formatRelativeTime(talk.since, now, this.t));
  }
  private jobs(box: HTMLElement, list: PhoneDetail["all"]): void {
    rows(box, list, () => make("div", "job", createFaceIcon("", "ai-icon ai-icon-sm"), make("span", "job-title"), make("span", "mark"), make("p", "job-result")), (el, j) => {
      const [icon, title, m, result] = el.children as unknown as [HTMLImageElement, HTMLElement, HTMLElement, HTMLElement];
      el.style.setProperty("--who", colorOf(resolveFace(j.face).key));
      applyFaceIcon(icon, j.face);
      say(title, j.title);
      mark(m, j.state);
      const text = j.state === "done" ? j.result ?? "" : "";
      result.hidden = !text;
      say(result, text);
    });
  }

  private current(): PhoneTalk | PhoneDetail | null {
    if (!this.active) return null;
    // 详情半秒推一次，列表一秒推一次：以详情为准，还没到就先用列表里那份垫着
    return this.detail?.id === this.active ? this.detail : this.talks.find((x) => x.id === this.active) ?? null;
  }

  private drawDetail(): void {
    const talk = this.current(), d = this.d, now = Date.now();
    if (!talk) return;
    const full = this.detail?.id === talk.id ? this.detail : null, steps: PhoneStep[] = full?.steps ?? [], all = full?.all ?? talk.jobs;
    d.page.dataset.state = talk.state;
    d.page.style.setProperty("--who", colorOf(resolveFace(talk.face).key));
    applyFaceIcon(d.icon, talk.face);
    say(d.project, talk.project); say(d.title, talk.title);
    say(d.boss, talk.model ? `${talk.boss} · ${talk.model}` : talk.boss);
    this.line(d.sub, talk);
    this.stamp(d.time, talk, now);
    const asks = stateOf(talk) === "ask", can = asks && this.cb.canApprove(talk);
    d.go.hidden = !asks;
    d.go.disabled = !can;
    say(d.go, can ? this.t.goToApprove : this.t.askOnMac);
    d.stepsHead.hidden = d.steps.hidden = !steps.length;
    const sig = steps.map((s) => s.verb + s.what).join("|"), moved = !!this.stepsSeen && sig !== this.stepsSeen;
    this.stepsSeen = sig;
    const verbs: Record<string, string> = { read: this.t.verbRead, edit: this.t.verbEdit, run: this.t.verbRun, search: this.t.verbSearch, web: this.t.verbWeb, think: this.t.verbThink, tool: this.t.verbTool };
    rows(d.steps, steps, () => make("div", "step", make("span", "step-verb"), make("span", "step-what"), make("span", "mark")), (el, s) => {
      const [verb, what, m] = el.children as unknown as [HTMLElement, HTMLElement, HTMLElement];
      say(verb, verbs[s.verb] ?? s.verb); say(what, s.what);
      mark(m, s.ok === undefined ? "work" : s.ok ? "done" : "cut");
    });
    if (moved && !calm()) d.steps.lastElementChild?.animate([{ opacity: 0, transform: "translateY(8px)" }, { opacity: 1, transform: "none" }], { duration: 200, easing: "cubic-bezier(.22,1,.36,1)" });
    d.jobsHead.hidden = d.jobs.hidden = !all.length;
    this.jobs(d.jobs, all);
    d.lastHead.hidden = d.last.hidden = !full?.last;
    say(d.last, full?.last ?? "");
  }

  private enter(id: string): void {
    if (this.active === id) return;
    this.endMorph();
    this.active = id;
    this.stepsSeen = "";
    this.cb.onWatch(id);
    this.view.hidden = false;
    this.view.scrollTop = 0;
    this.drawDetail();
    this.head();
    block(this.view, false);
    pushLayer(this.leaveByBack);
    this.play(false);
    this.back.focus({ preventScroll: true });
    block(this.list, true);
    this.tick();
  }

  private readonly leaveByBack = (): void => this.leave();
  private leave(): void {
    const id = this.active;
    if (!id) return;
    dropLayer(this.leaveByBack);
    // 先量再收：列表还在底下，位置没动过
    this.play(true);
    this.active = null;
    this.cb.onWatch(null);
    this.head();
    block(this.list, false);
    this.entries.get(id)?.main.focus({ preventScroll: true });
    block(this.view, true);
  }

  /** 从那一行长开，回去的时候缩回那一行。中途改主意就从当前的样子掉头。 */
  private play(closing: boolean): void {
    if (this.morph && !this.morph.closing && closing) {
      this.morph.closing = true;
      this.morph.clip.reverse();
      this.morph.body.reverse();
      return;
    }
    this.endMorph();
    const box = this.view.getBoundingClientRect(), row = this.active ? this.entries.get(this.active)?.el.getBoundingClientRect() : undefined;
    const top = row ? Math.max(0, Math.min(box.height - 40, row.top - box.top)) : box.height * 0.3, low = row ? Math.max(0, box.height - Math.max(top + 40, row.bottom - box.top)) : box.height * 0.3;
    const small = calm() ? { opacity: 0 } : { clipPath: `inset(${top}px 12px ${low}px 12px round 18px)`, opacity: 1 }, big = calm() ? { opacity: 1 } : { clipPath: "inset(0px 0px 0px 0px round 0px)", opacity: 1 };
    const opt = { duration: calm() ? 150 : closing ? 260 : 360, easing: "cubic-bezier(.22,1,.36,1)", fill: "both" as const };
    const clip = this.view.animate(closing ? [big, small] : [small, big], opt), shift = calm() ? 0 : top;
    const body = this.d.page.animate(closing ? [{ transform: "translateY(0)" }, { transform: `translateY(${shift}px)` }] : [{ transform: `translateY(${shift}px)` }, { transform: "translateY(0)" }], opt);
    const m = (this.morph = { clip, body, closing });
    clip.onfinish = () => { if (this.morph === m) { if (m.closing) this.view.hidden = true; this.endMorph(); } };
  }
  private endMorph(): void {
    const m = this.morph;
    this.morph = null;
    if (!m) return;
    if (m.closing) this.view.hidden = true;
    m.clip.cancel();
    m.body.cancel();
  }

  /** 有在做的才一秒走一下，都停了半分钟看一眼就够。 */
  private tick(): void {
    window.clearTimeout(this.clock);
    if (!this.sheet.isOpen() || document.hidden) return;
    this.clock = window.setTimeout(() => {
      if (!document.hidden) {
        const now = Date.now(), cur = this.current();
        for (const talk of this.talks) { const r = this.entries.get(talk.id); if (r) this.stamp(r.time, talk, now); }
        if (cur) this.stamp(this.d.time, cur, now);
      }
      this.tick();
    }, this.talks.some((x) => x.state === "work") ? 1000 - (Date.now() % 1000) + 5 : 30_000);
  }
}
