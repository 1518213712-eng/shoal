import { askSignature, approvalLabel, approvalHeading, hiddenLines, previewTitle, scopeDetail, type AnswerState, type Keep } from "./approval";
import { lang, t as word } from "./ui/base";
// 待确认的卡片：手机上最要紧的东西。一条一张，多了左右滑；每张自己带按钮，按到的就是看到的那条。
// 批准前的几道核对一条都不能少：刚冒出来的那一下不算、按下和抬起之间内容变了不算、一张只答一次。
import type { MobileReview } from "../../product/phone";
import { buzz } from "./feel";
import { applyFaceIcon, createFaceIcon, knownFace } from "./icons";
import type { TextPack } from "./text";
import { calm } from "./theme";

/** 刚露面的这一会儿，手指多半是冲着别处去的。 */
const FRESH_MS = 320;
const sayIn = (zh:string,en:string)=>lang==="zh"?zh:en;
const scopeName = (key:Keep)=>approvalLabel[key][lang];
/** 展开会移动卡片，防止连点误批。 */
const REVIEW_MS = 300;

export interface AskHooks {
  answer: (id: string, ok: boolean, picks?: string[], keep?: Keep) => boolean;
  answerState: (id:string) => AnswerState | undefined;
  /** 展开看的时候，手上正做的手势先停。 */
  onExpand: () => void;
  /** 正看着的那条不是我答的，自己没了：电脑上处理过了，或者不需要了。 */
  onGone: () => void;
}

interface Card {
  ask: MobileReview;
  sig: string;
  serial: number;
  preview: string;
  scope?: Keep;
  ready?: number;
  menu: HTMLElement;
  status: HTMLElement;
  keep: HTMLButtonElement;
  el: HTMLElement;
  open: boolean;
  shownAt: number;
  openedAt: number;
  picked: Set<string>;
  parts: { tag: HTMLElement; count: HTMLElement; bossIcon: HTMLImageElement; by: HTMLElement; icon: HTMLImageElement; who: HTMLElement; target: HTMLButtonElement; project: HTMLElement; body: HTMLElement; title: HTMLElement; detail: HTMLElement; why: HTMLElement; options: HTMLElement; more: HTMLButtonElement; deny: HTMLButtonElement; allow: HTMLButtonElement };
}

const make = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, ...kids: Node[]): HTMLElementTagNameMap[K] => {
  const el = document.createElement(tag);
  el.className = cls;
  if (tag === "button") (el as HTMLButtonElement).type = "button";
  el.append(...kids);
  return el;
};
const say = (el: HTMLElement, text: string): void => { if (el.textContent !== text) el.textContent = text; };

export class AskDeck {
  count(rows: MobileReview[]): string {
    const ready = rows.filter(a => !a.busy);
    if (!ready.length && rows.length) return sayIn(rows.length+" 条正在处理", rows.length+" processing");
    return ready[0]?.question
      ? sayIn(ready.length+" 条等你回答", ready.length+" to answer")
      : sayIn(ready.length+" 条等你确认", ready.length+" pending");
  }
  private cards: Card[] = [];
  private expandedTalks = new Set<string>();
  private history = new Map<string,{n:number,title:string}>();
  private seen = new Map<string,{serial:number,preview:string,sig:string}>();
  private guard(c: Card) {
    clearTimeout(c.ready);
    c.el.dataset.ready="false";
    c.ready=window.setTimeout(()=>{ c.el.dataset.ready="true" },Math.max(0,Math.max(c.shownAt+FRESH_MS,c.openedAt+REVIEW_MS)-performance.now()));
  }
  private press?: { button: Element; sig: string; label: string; at: number; x: number; y: number };
  private moved = -Infinity;
  private tapped = -Infinity;
  private at: string | null = null;
  private live = false;
  private wide = 0;

  constructor(private readonly root: HTMLElement, private readonly track: HTMLElement, private t: TextPack, private readonly hooks: AskHooks) {
    new ResizeObserver(() => {
      const w = track.clientWidth, front = this.cards.find((c) => c.ask.id === this.at);
      // 转屏、键盘收起后重新露面：翻回原来那条，刚露面的那一下照样不算
      if (w !== this.wide && w && front) {
        this.press = undefined;
        track.scrollTo({ left: front.el.offsetLeft - this.pad(), behavior: "auto" });
      }
      this.wide = w;
      for (const c of this.cards) this.label(c);
    }).observe(track);
    track.addEventListener("scroll", () => { this.moved = performance.now(); this.press = undefined; this.settle(); }, { passive: true });
    const reset = () => { this.press = undefined; this.moved = performance.now(); };
    document.addEventListener("visibilitychange", reset);
    window.addEventListener("blur", reset);
    document.addEventListener("pointercancel", reset);
    document.addEventListener("pointerdown", e => {
      if (!e.isPrimary) reset();
    }, true);
    document.addEventListener("pointermove", e => {
      if (this.press && Math.hypot(e.clientX - this.press.x, e.clientY - this.press.y) > 9) this.press = undefined;
    });
  }

  reconcile(ids:Set<string>):void{
    // 切后台时本地清空列表，原卡的编号和预览要留到电脑发来新名单。
    if (document.hidden) return;
    for(const id of this.seen.keys())if(!ids.has(id))this.seen.delete(id);
  }

  reveal(): void {
    this.press = undefined;
  }

  update(asks: readonly MobileReview[], live: boolean, t: TextPack): void {
    const spoke = t !== this.t;
    this.t = t;
    if (!live || document.hidden) {
      this.press = undefined;
      this.live = false;
      for (const c of this.cards) c.el.remove();
      this.cards = [];
      this.at = null;
      this.root.hidden = true;
      return;
    }
    const first = !this.cards.length, was = this.at, wasAt = this.cards.findIndex((c) => c.ask.id === was), left = new Map(this.cards.map((c) => [c, c.el.offsetLeft]));
    const next: Card[] = [];
    let fresh = false;
    for (const ask of asks) {
      const sig = askSignature(ask);
      let c = this.cards.find((x) => x.ask.id === ask.id);
      if (!c) { c = this.build(ask); fresh = true; }
      if (c.sig !== sig) {
        // 同一个编号换了内容：看过的不作数，从头再看
        if(this.press && c.el.contains(this.press.button))this.press=undefined;
        c.preview = ask.title;
        const key=ask.talk??"", prev=this.history.get(key);
        c.serial=(prev?.n??0)+1;
        if(prev)c.preview=previewTitle(prev.title,ask.title);
        const prior=this.seen.get(ask.id);
        if(prior?.sig===sig && c.sig===""){c.serial=prior.serial;c.preview=prior.preview}
        else {
          this.history.set(key,{n:c.serial,title:ask.title});
          this.seen.set(ask.id,{serial:c.serial,preview:c.preview,sig});
        }
        c.menu.hidden = true; c.scope=undefined;
        c.ask = ask; c.sig = sig; c.shownAt = performance.now(); c.picked.clear();
        this.guard(c); this.fill(c);
      } else {
        if (c.ask.busy !== ask.busy) {
          if (this.press && c.el.contains(this.press.button)) this.press = undefined;
          c.menu.hidden=true;
          c.scope=undefined;
          c.ask=ask;
        }
        if (spoke) this.fill(c, c.open);
      }
      next.push(c);
    }
    const gone = this.cards.filter((c) => !next.includes(c));
    this.cards = next;
    for (const c of gone) this.leave(c, left.get(c) ?? 0, first || !next.length);
    for (const [i, c] of next.entries()) if (this.track.children[i] !== c.el) this.track.insertBefore(c.el, this.track.children[i] ?? null);
    this.root.dataset.many = String(next.length > 1);
    if (next.length) {
      // 卡片还在淡出时又来了新的：这一层马上重新用起来
      this.root.hidden = false;
      const stay = next.find((c) => c.ask.id === was) ?? next[Math.min(Math.max(0, wasAt), next.length - 1)]!;
      if (!was || gone.length || fresh || next.indexOf(stay) !== wasAt) this.track.scrollTo({ left: stay.el.offsetLeft - this.pad(), behavior: "auto" });
      this.focus(stay);
      if (!calm()) for (const [c, x] of left) if (next.includes(c) && x !== c.el.offsetLeft) c.el.animate([{ transform: `translateX(${x - c.el.offsetLeft}px)` }, { transform: "none" }], { duration: 300, easing: "cubic-bezier(.22,1,.36,1)" });
      for (const c of next) {
        const n = next.length - 1;
        say(c.parts.count,n ? sayIn(`第${c.serial}条 · 另有${n}条`,`#${c.serial} · ${n} more`)
          : c.serial > 1 ? sayIn(`第${c.serial}条`,`#${c.serial}`) : "");
        this.label(c);
      }
    } else this.at = null;
    if (fresh && this.live && !first) buzz(10);
    if (fresh && first) buzz(18);
    if (this.live && was && gone.some((c) => c.ask.id === was && !c.ask.busy && !c.el.dataset.answered)) this.hooks.onGone();
    this.live = true;
  }

  /** 从进度面板点过来：翻到那一条，选择题直接摊开。 */
  go(id: string): boolean {
    const c = this.cards.find((x) => x.ask.id === id);
    if (!c) return false;
    this.track.scrollTo({ left: c.el.offsetLeft - this.pad(), behavior: "auto" });
    this.focus(c);
    if (c.ask.options) this.expand(c, true);
    return true;
  }

  private pad(): number { return parseFloat(getComputedStyle(this.track).paddingLeft) || 0; }

  private settle(): void {
    const mid = this.track.scrollLeft + this.track.clientWidth / 2;
    let best: Card | undefined, near = Infinity;
    for (const c of this.cards) {
      const d = Math.abs(c.el.offsetLeft + c.el.offsetWidth / 2 - mid);
      if (d < near) { near = d; best = c; }
    }
    if (best) this.focus(best);
  }
  private focus(c: Card): void {
    if (this.at !== c.ask.id) {
      this.press = undefined;
      this.at = c.ask.id;
      this.tapped=-Infinity;
      delete this.root.dataset.fold;
      c.shownAt = performance.now(); this.guard(c);
    }
    for (const x of this.cards) {
      const front = String(x === c);
      if (x.el.dataset.front !== front) x.el.dataset.front = front;
    }
  }

  private build(ask: MobileReview): Card {
    const p: Card["parts"] = {
      tag: make("span", "ask-tag"), count: make("span", "ask-count"), bossIcon: createFaceIcon("", "ai-icon"), by: make("span", "ask-by"), icon: createFaceIcon("", "ai-icon"), who: make("b", "ask-who"), target: make("button","ask-target"), project: make("span", "ask-project"),
      body: make("div", "ask-body"), title: make("h2", "ask-title"), detail: make("div", "ask-detail"), why: make("p", "ask-why"), options: make("div", "ask-options"),
      more: make("button", "ask-more"), deny: make("button", "ask-btn ask-deny"), allow: make("button", "ask-btn ask-allow"),
    };
    p.detail.dir = "auto";
    p.options.setAttribute("role", "group");
    p.body.dataset.scroll = "";
    p.body.append(p.title, p.why, p.detail, p.options);
    const el = make("article", "ask-card pane", make("header", "ask-head", p.tag, make("span", "ask-from", make("span", "ask-pair", p.bossIcon, p.by), make("span", "ask-pair", p.icon, p.who), p.target), p.count), p.body, p.more, make("footer", "ask-actions", p.allow, p.deny));
    const fold=make("button","ask-min"),menu=make("div","ask-menu"),status=make("div","ask-status"),keep=make("button","ask-keep");
    const arrow = document.createElementNS("http://www.w3.org/2000/svg","svg");
    arrow.setAttribute("viewBox","0 0 16 16");
    arrow.innerHTML='<path d="M3 6l5 5 5-5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>';
    fold.append(arrow);fold.setAttribute("aria-label",sayIn("收起","Collapse"));
    menu.dataset.scroll="";
    p.count.parentElement!.append(fold);
    menu.hidden=true; status.hidden=true;
    p.allow.parentElement!.append(keep);
    el.append(menu,status);
    const c: Card = { ask, serial:0,preview:ask.title,menu,status,keep, sig: "", el, open: false, shownAt: performance.now(), openedAt: -Infinity, picked: new Set(), parts: p };
    el.dataset.id = ask.id;
    p.tag.parentElement!.dataset.scroll = "";
    el.addEventListener("pointerdown", e => {
      const button = (e.target as Element).closest("button"), at = performance.now();
      this.press = undefined;
      if (button && e.isPrimary && this.at === c.ask.id && this.settled(c, at))
        this.press = { button, sig: c.sig, label: button.textContent ?? "", at, x: e.clientX, y: e.clientY };
    });
    el.addEventListener("click", (e) => this.tap(c, e));
    p.body.addEventListener("scroll", () => this.label(c), { passive: true });
    if (!calm()) el.animate([{ transform: "translateY(24px)", opacity: 0 }, { transform: "none", opacity: 1 }], { duration: 320, easing: "cubic-bezier(.22,1,.36,1)" });
    return c;
  }

  private fill(c: Card, open = false): void {
    const { ask: a, parts: p } = c, t = this.t;
    p.tag.setAttribute("role", "img");
    p.tag.setAttribute("aria-label", a.question ? t.askQuestionTag : t.askLabel);
    const put = (img: HTMLImageElement, name?: string) => {
      const face = name && knownFace(name);
      img.hidden = !face;
      if (face) applyFaceIcon(img, face);
    };
    // 谁派的、哪件活只听电脑说：同一家可能同时接着两件，按名字去找会把这张卡标成另一件
    if (a.face) { p.icon.hidden = false; applyFaceIcon(p.icon, a.face); }
    else put(p.icon, a.who);
    p.by.parentElement!.hidden = !a.by;
    if (a.by) applyFaceIcon(p.bossIcon, a.by.face);
    p.by.textContent = a.by ? "→" : "";
    if(a.by)p.bossIcon.alt=a.by.name;
    p.who.textContent = a.who;
    p.target.hidden=!a.area;
    const name=approvalHeading(a);
    if(a.area) {
      const letters=Array.from(name), mid=Math.ceil(letters.length/2);
      p.target.replaceChildren(make("span","",document.createTextNode(letters.slice(0,mid).join(""))),
        make("span","",make("bdi","",document.createTextNode(letters.slice(mid).join("")))));
      p.target.setAttribute("aria-label",name);
    }
    p.project.textContent = [a.by?.name,a.area ? a.task : name].filter(Boolean).join(" · ");
    p.project.hidden = !p.project.textContent;
    p.body.prepend(p.project);
    p.title.textContent = open?a.title:c.preview;
    const detail = (a.options || !a.desktopOnly ? a.detail : a.question ? t.askQuestion : t.askDesktop) ?? "";
    // 命令按空格一截一截放，换行只在截与截之间：「--out」不会被拆成行尾一个「-」、行首一个「-out」，看错意思
    const code = !a.question && !a.desktopOnly;
    p.detail.replaceChildren(...(code ? detail.split(/(\s+)/).filter(Boolean).map((x) => (/\s/.test(x) ? x : make("i", "", document.createTextNode(x)))) : [detail]));
    p.detail.hidden = !detail;
    // 命令用等宽字，说给人听的话不用
    p.detail.dataset.code = String(code);
    p.why.textContent = a.why ?? "";
    p.why.hidden = !a.why;
    p.options.hidden = !a.options;
    p.options.replaceChildren();
    for (const o of a.options ?? []) {
      const b = make("button", "ask-option", make("b", "", document.createTextNode(o.title)));
      b.dataset.number = String(p.options.childElementCount+1);
      b.dataset.pick = o.title;
      if (o.best) b.firstElementChild!.append(make("em", "", document.createTextNode(t.askBest)));
      if (o.why) b.append(make("small", "", document.createTextNode(o.why)));
      if (a.multi) b.querySelector("b")!.dataset.number=b.dataset.number;
      if (a.multi) { b.setAttribute("role", "checkbox"); b.setAttribute("aria-checked", String(c.picked.has(o.title))); }
      p.options.append(b);
    }
    if (a.options) p.options.append(make("p", "ask-own", document.createTextNode(t.askOwn)));
    c.open = open;
    c.el.dataset.open = String(open);
    this.label(c);
  }

  private label(c: Card): void {
    const { ask: a, parts: p, open } = c, t = this.t, n = c.picked.size;
    say(p.allow, a.options ? (!open ? t.askChoose : n ? t.askPicked.replace("{n}", String(n)) : t.askPickSome) : a.question ? t.askAnswerOnMac : a.desktopOnly ? t.askOnMac : t.askAllowOnce);
    p.allow.disabled = a.options ? open && !n : !!a.desktopOnly;
    p.allow.dataset.look = String(!!a.options && !open);
    // 单选题点选项就是回答，展开以后底下不用再摆按钮
    p.allow.hidden = (!!a.options && open && !a.multi) || !!a.desktopOnly && !a.options;
    const sent=this.hooks.answerState(a.id);
    const pending=sent && !a.busy && Date.now()<sent.until;
    if (pending) c.el.dataset.answered=sent.ok?"yes":"no"; else delete c.el.dataset.answered;
    let status="";
    if (a.busy) status=sayIn("正在处理","Processing");
    else if (sent?.saving==="failed") status=sayIn("没存上，请再选一次","Couldn’t save. Choose again.");
    else if (pending) status=sent.ok ? a.question ? sayIn("正在回答","Sending") : sayIn("正在允许","Allowing") : sayIn("正在拒绝","Denying");
    else if (sent) status=sent.until ? sayIn("还没收到结果，可以再点一次","No result yet. Try again.") : sayIn("没送到，请再点一次","Not sent. Try again.");
    else if (a.desktopOnly && !a.options) status=a.question?t.askQuestion:sayIn("内容太长，回电脑上看","Too long. Review on computer.");
    c.status.hidden=!status;
    c.el.toggleAttribute("data-failed",!!sent && !pending && !a.busy);
    say(c.status,status);
    c.keep.hidden=!a.area || !!a.question || !!a.desktopOnly;
    say(c.keep,sayIn("不再问…","Always…"));
    p.deny.hidden = !!a.question && !(a.options && a.multi && open);
    p.deny.parentElement!.hidden = !!a.busy || !!pending || (p.deny.hidden && p.allow.hidden);
    say(p.deny, a.question ? t.askNone : t.askDeny);
    p.allow.dataset.hint = !a.question && !a.desktopOnly ? word("下次仍会询问") : "";
    p.deny.dataset.hint = !a.question ? word("将尝试其他方式继续") : "";
    if (!c.menu.hidden || !p.body.clientHeight) return;
    const ordinary = !a.question && !a.desktopOnly;
    // 换行的原文不能用省略开头后的高度代替。只压缩放得下一行的标题。
    if(!open && c.preview!==a.title) {
      say(p.title,a.title);
      if(p.title.getBoundingClientRect().height<=parseFloat(getComputedStyle(p.title).lineHeight)+0.5)
        say(p.title,c.preview);
    }
    const overflow = () => p.body.scrollHeight - p.body.clientHeight;
    if (!open && ordinary && a.talk && this.expandedTalks.has(a.talk) &&
        (overflow() > 1 || c.preview !== a.title)) return this.expand(c,true);
    p.more.hidden = !!pending || (!open && (!ordinary || (overflow() <= 1 && c.preview === a.title)));
    const bottom=p.body.getBoundingClientRect().bottom;
    const lines = !ordinary || overflow()-p.body.scrollTop<=1 ? 0 : hiddenLines(bottom,
      [p.project,p.title,p.why,p.detail].filter(el=>!el.hidden).map(el=>{
        const style=getComputedStyle(el), box=el.getBoundingClientRect();
        const padding=parseFloat(style.paddingTop);
        return {top:box.top+padding,height:box.height-padding-parseFloat(style.paddingBottom),line:parseFloat(style.lineHeight)};
      }));
    const expand = lines ? sayIn(`还有 ${lines} 行没显示，看全部`,`Show all · ${lines} more lines`) : sayIn("看全部","Show all");
    const fold = lines && ordinary ? sayIn(`下面还有 ${lines} 行 · 收起`,`${lines} more lines below · Less`) : t.askFold;
    say(p.more,open ? fold : expand);
    p.body.dataset.more = String(lines > 0);
    p.more.setAttribute("aria-expanded", String(open));
  }

  private expand(c: Card, open: boolean): void {
    if (c.open === open) return;
    const h = c.el.offsetHeight;
    this.press = undefined;
    if (c.ask.talk && !c.ask.question && !c.ask.desktopOnly) {
      if (open) this.expandedTalks.add(c.ask.talk);
      else this.expandedTalks.delete(c.ask.talk);
    }
    c.open = open;
    c.el.dataset.open = String(open);
    c.parts.body.scrollTop = 0;
    c.parts.title.textContent=open?c.ask.title:c.preview;
    c.openedAt = performance.now(); this.guard(c);
    if(open)this.hooks.onExpand();
    this.label(c);
    const grown = c.el.offsetHeight - h;
    // 底边不动，往上长出来
    if (!calm() && grown > 0) c.el.animate([{ opacity: .4, transform: "translateY(12px)" }, { opacity: 1, transform: "none" }], { duration: 280, easing: "cubic-bezier(.22,1,.36,1)" });
  }

  private settled(c: Card, now: number): boolean {
    const track = this.track, max = track.scrollWidth - track.clientWidth;
    const target = Math.min(max, Math.max(0, c.el.offsetLeft - this.pad()));
    return !document.hidden && !!track.clientWidth && now - this.moved > 150 && Math.abs(track.scrollLeft - target) < 3;
  }

  private tap(c: Card, e: MouseEvent): void {
    const el = e.target as HTMLElement, p = c.parts, now = performance.now();
    const press = this.press;
    this.press = undefined;
    if ((c.el.dataset.answered && !el.closest(".ask-min")) || !this.cards.includes(c) || this.root.hasAttribute("data-blocked")) return;
    // 露在边上的那条：先滑过来看清楚，这一下不算回答
    if (this.at !== c.ask.id) { this.track.scrollTo({ left: c.el.offsetLeft - this.pad(), behavior: calm() ? "auto" : "smooth" }); return; }
    // 按下到抬起之间换了内容，这一下是冲着上一条去的
    const button = el.closest("button");
    if (!button || document.hidden) return;
    if ((e.detail && !press) || (press && (press.sig !== c.sig || press.button !== button || press.label !== button.textContent))) return;
    if(c.el.dataset.front!=="true")return;
    if ((button===p.allow || button===p.deny || button===c.keep) && button.hidden) return;
    if (button===p.target && c.ask.area) {
      window.alert(c.ask.area);
      return;
    }
    if (button === p.more) {
      this.tapped = now;
      return this.expand(c, !c.open);
    }
    if (c.ask.busy && !button.matches(".ask-min")) return;
    if (button === p.allow && c.ask.options && !c.open) {
      this.tapped = now;
      return this.expand(c, true);
    }
    // 过早点按不延长保护期。
    const start = press?.at ?? now, previous = this.tapped;

    if (!this.settled(c, now) || start - c.shownAt < FRESH_MS || start - c.openedAt < REVIEW_MS ||
        start - previous < REVIEW_MS) return;
    if(button.matches(".ask-min")){this.root.dataset.fold="true";return}
    if(button===c.keep && !c.keep.hidden) return this.scopes(c);
    if(c.menu.contains(button)){
      if(button.matches(".ask-cancel")){ c.menu.hidden=true; c.scope=undefined; return this.label(c) }
      if(button.dataset.scope) return this.scopes(c,button.dataset.scope as Keep);
      if(c.scope && button.matches(".ask-confirm") && c.ask.area && !c.ask.desktopOnly && !c.ask.question) {
        c.menu.hidden=true;
        return this.answer(c,true,undefined,c.scope);
      }
      return;
    }
    if(!c.menu.hidden)return;
    const pick = el.closest<HTMLElement>("[data-pick]")?.dataset.pick;
    if (pick !== undefined && c.ask.options && c.open) {
      if (!c.ask.multi) return this.answer(c, true, [pick]);
      if (!c.picked.delete(pick)) c.picked.add(pick);
      el.closest("[data-pick]")!.setAttribute("aria-checked", String(c.picked.has(pick)));
      buzz(6);
      return this.label(c);
    }
    if (el.closest(".ask-deny") && !p.deny.disabled) return this.answer(c, false);
    if (!el.closest(".ask-allow") || p.allow.disabled) return;
    this.answer(c, true, c.ask.options ? [...c.picked] : undefined);
  }

  private scopes(c:Card,scope?:Keep) {
    c.menu.replaceChildren(); c.scope=scope;
    for(const key of ["talk","always"] as const){
      if(scope && key!==scope)continue;
      const {who,area}=c.ask;
      const info=scopeDetail(key,who,area!,lang);
      const opt=make("button","ask-scope",make("b","",document.createTextNode(scopeName(key))),
        make("small","",document.createTextNode(info)));
      opt.dataset.scope=key; opt.disabled=!!scope;
      c.menu.append(opt);
    }
    c.menu.append(make("small","ask-revoke",document.createTextNode(sayIn("可在电脑的设置里收回","Revoke in settings on your computer."))));
    const cancel=make("button","ask-cancel",document.createTextNode(sayIn("取消","Cancel")));
    const row=make("div","ask-actions",cancel);
    if(scope)row.prepend(make("button","ask-confirm ask-allow",document.createTextNode(sayIn("确认允许","Confirm"))));
    c.menu.append(row); c.menu.hidden=false;
  }

  private answer(c: Card, ok: boolean, picks?: string[],keep?:Keep): void {
    const { options, desktopOnly } = c.ask;
    if (ok && (options ? !picks?.length : desktopOnly)) return;
    const sent=this.hooks.answer(c.ask.id,ok,picks,keep);
    this.label(c);
    if(!sent)return;
    buzz(ok ? 14 : 8);
    window.setTimeout(()=>{
      const shown=this.cards.find(x=>x.ask.id===c.ask.id);
      if(shown)this.label(shown);
    },3001);
  }

  /** 走的那张先从排队里摘出来，后面的马上补上；它自己往上飘走。 */
  private leave(c: Card, x: number, last: boolean): void {
    const { el } = c, w = el.offsetWidth, h = el.offsetHeight;
    for (const b of el.querySelectorAll("button")) b.disabled = true;
    let ended = false;
    const end = () => {
      if (ended) return;
      ended = true;
      el.remove();
      if (!this.cards.length) this.root.hidden = true;
    };
    if (calm() || document.hidden || !w) return end();
    if (!last) { el.style.cssText = `position:absolute;left:${x}px;bottom:0;width:${w}px;height:${h}px`; }
    el.dataset.leaving = "true";
    const go = el.dataset.answered === "no" ? "translateX(-28px)" : el.dataset.answered ? "translateY(-26px)" : "none";
    const a = el.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: go }], { duration: 190, easing: "cubic-bezier(.4,0,.9,.6)", fill: "forwards" });
    a.onfinish = a.oncancel = end;
    window.setTimeout(end, 400);
  }
}
