// ⌘K 指挥台：一个框里做三件事——执行一个动作，跳到一段对话或一件活，在说过的话里找字。
// 焦点一直在输入框里，上下键挪选中的那一行，右边是它的样子；鼠标指到哪行就选哪行。
import type { Found } from "../../product/contract";
import { t as tr } from "../../product/i18n";
import { $, $$, esc, finMark, ic, logo } from "./bits";
import { ai, moment, nameOfModel, PROJECTS, span, type Project, type Sub, type Talk } from "./data";
import { A, call } from "./live";
import { cleanTerminalText } from "./md";
import { person } from "./person";
import { lit, plain, score, snip, words } from "./rank";
import { project, S, stateOf, talk } from "./state";
import { tally } from "./thread";
import { callName } from "./trace";
import { drawMap } from "./tracks";
import { hueOf, tintOf, WATER_NAMES, WATERS } from "../../shared/waters";
import { waterChip } from "./settings";
import { amber, colorOf, pickWater } from "./water";

export interface Deck {
  act(name: string, id?: string): void;
  /** 跳过去；item 是停在哪一句，words 是到了以后标亮的字。 */
  see(talk: string, sub?: string, item?: string, words?: string[]): void;
  newProject(): void;
}
interface Row { key: string; icon: string; name: string; note: string; color: string; go(): void; view(): string; map?: { talk: Talk; sub?: string } }
interface Group { title: string; rows: Row[]; all: number }

let deck: Deck, rows: Row[] = [], at = 0, opener: HTMLElement | null = null, turn = 0, timer = 0;
let found: { hits: Found[]; more: boolean; talks: number } | null = null, status = "";
const live = (p: Project) => p.talks.filter((k) => k.gone !== "deleted");
const find = (id: string) => { for (const p of PROJECTS) { const k = p.talks.find((x) => x.id === id); if (k) return { p, k }; } return undefined; };

// ---------- 能执行的动作 ----------

/** 别的叫法只拿来搜，不显示，所以不进词典（词典检查会跳过带标签的模板）。两种语言都写上，界面是哪种都搜得到。 */
const also = String.raw;

/** 只列这会儿做得了的。hint 说按下去会发生什么，more 是别的叫法。 */
function actions(): { id: string; name: string; hint: string; more: string; icon: string; key?: string; go(): void }[] {
  const page = (id: string, name: string, hint: string, icon: string, more: string, key?: string) => ({ id, name, hint, more, icon, ...(key ? { key } : {}), go: () => deck.act("page", id) });
  const p = project(), k = talk(), n = A.asks.length;
  return [
    ...(n ? [{ id: "pending", name: tr("查看待确认"), hint: tr("{n} 件事停着等你", { n }), more: also`pending approve 批准 确认`, icon: "bend", go: () => deck.act("pending") }] : []),
    ...(p.id ? [{ id: "new", name: tr("新建对话"), hint: tr("在「{name}」里另开一段", { name: p.name }), more: also`new chat 新对话`, icon: "plus", key: "⌘N", go: () => deck.act("new") }] : []),
    { id: "newp", name: tr("新建项目"), hint: tr("选一个文件夹开始"), more: also`new project folder 文件夹`, icon: "folder", go: () => deck.newProject() },
    page("table", tr("分工表"), tr("哪类活派给谁、谁来顶替"), "split", also`roster lanes 派活`),
    page("quota", tr("额度"), tr("各家还剩多少、什么时候恢复"), "bars", also`quota usage 用量 余额`),
    ...(p.id ? [page("memo", tr("共同记忆"), tr("这个项目里每一位都知道的事"), "book", also`memory 记忆`)] : []),
    page("skills", tr("技能"), tr("各家用得上的技能"), "skills", "skills"),
    page("pair", tr("连接"), tr("用手机或另一台 Mac 控制本机"), "phone", also`phone remote mac 手机 遥控 二维码`),
    page("tray", tr("中转站"), tr("几台设备之间传文件和文字"), "tray", also`tray drop share files 传文件 剪贴板`),
    page("settings", tr("设置"), tr("账号、外观和行为"), "gear", also`settings preferences 偏好 语言`, "⌘,"),
    { id: "theme", name: S.night ? tr("切换为浅色") : tr("切换为深色"), hint: "", more: also`theme dark light 主题 外观 深色 浅色`, icon: S.night ? "sun" : "moon", go: () => deck.act("theme") },
    ...(innerWidth > 800 ? [
      { id: "sidecol", name: S.side ? tr("收起侧栏") : tr("展开侧栏"), hint: "", more: also`sidebar 左边`, icon: "sideL", key: "⌃⌘S", go: () => deck.act("sidecol") },
      { id: "pool", name: S.pool ? tr("收起池子") : tr("展开池子"), hint: "", more: also`pool sharks 鲨鱼 右边`, icon: "side", go: () => deck.act("pool") },
    ] : []),
    ...(k && !k.gone ? [{ id: "archive", name: tr("归档这段对话"), hint: tr("只在群游里收起，不影响 Claude 等桌面端；同步不会把它带回来"), more: "archive", icon: "archive", go: () => deck.act("archiveTalk", k.id) }] : []),
  ];
}

// ---------- 每一样的一行，和它在右边的样子 ----------

const tile = (name: string, sub: string, body = "") => `<h3>${name}</h3>${sub ? `<p class="by">${sub}</p>` : ""}${body}`;
const text = (s: string, ws: string[], n = 420) => { const c = cleanTerminalText(s).replace(/[`*]+|^#+ /gm, "").trim(); return c ? `<p class="said">${lit(c.length > n ? `${c.slice(0, n)}…` : c, ws)}</p>` : ""; };
/** 派过活的对话先给一张小图：谁和谁同时在做、各做了多久。 */
const chart = (k: Talk) => (k.subs.length ? `<canvas class="map" aria-hidden="true"></canvas><p class="by">${esc(tally(k.subs))}</p>` : "");
const state = (k: Talk) => { const s = stateOf(k); return s === "wait" ? `<em class="wait">${finMark}</em>` : s === "work" ? `<em class="work"></em>` : ""; };

function talkRow(k: Talk, p: Project, ws: string[]): Row {
  return {
    key: `t:${k.id}`, icon: logo(k.boss, 16), color: colorOf(k.boss), name: lit(k.title, ws), note: `${state(k)}${esc(p.name)}`, map: { talk: k }, go: () => deck.see(k.id),
    view: () => tile(esc(k.title), [esc(ai(k.boss).name), esc(nameOfModel(k.boss, k.model)), moment(k.touched), k.gone ? tr("已归档") : ""].filter(Boolean).join(" · "), chart(k) + text(k.end, ws)),
  };
}
function subRow(u: Sub, k: Talk, ws: string[]): Row {
  const ms = (u.job.to ?? Date.now()) - u.job.from;
  return {
    key: `u:${u.id}`, icon: logo(u.who, 16), color: colorOf(u.who), name: lit(u.title, ws), note: esc(k.title), map: { talk: k, sub: u.id }, go: () => deck.see(k.id, u.id),
    view: () => tile(esc(u.title), [esc(callName(u.who)), esc(nameOfModel(u.job.who, u.model)), u.state === "done" ? span(ms) : tr("正在做")].join(" · "), chart(k) + text(u.result, ws)),
  };
}
function saidRow(h: Found, ws: string[]): Row[] {
  const f = find(h.talk); if (!f) return [];
  const u = h.sub ? f.k.subs.find((x) => x.id === h.sub) : undefined, me = h.who === "me", who = me ? tr("你") : esc(ai(h.who).name);
  return [{
    key: `s:${h.talk}/${h.item}`, icon: me ? person(16) : logo(h.who, 16), color: me ? "var(--lagoon)" : colorOf(h.who), name: lit(snip(plain(h.text), ws), ws), note: esc(u?.title ?? f.k.title), map: { talk: f.k, ...(u ? { sub: u.id } : {}) },
    go: () => deck.see(h.talk, h.sub, h.item, ws),
    view: () => tile(esc(u ? u.title : f.k.title), `${who} · ${moment(h.at)}`, text(h.text, ws, 600) + chart(f.k)),
  }];
}

function build(ws: string[]): Group[] {
  const act = actions().map((x) => ({ x, n: score(ws, x.name, `${x.hint} ${x.more}`) })).filter((r) => !ws.length || r.n >= 1).sort((a, b) => b.n - a.n)
    .map(({ x }): Row => ({ key: `a:${x.id}`, icon: ic(x.icon), color: "var(--lagoon)", name: lit(x.name, ws), note: x.key ? `<kbd>${x.key}</kbd>` : esc(x.hint), go: x.go, view: () => tile(esc(x.name), "", x.hint ? `<p class="said">${esc(x.hint)}</p>` : "") }));
  // 换水色：正用着的那种不列。从选中的那一行漫开
  const cur = A.settings.water ?? "tide", waters = WATERS.filter((w) => w !== cur).map((w) => ({ w, name: tr(WATER_NAMES[w]), n: score(ws, tr(WATER_NAMES[w]), also`${tr("水色")} water color theme 颜色 配色 水色 ${w}`) })).filter((r) => !ws.length || r.n >= 1)
    .map(({ w, name }): Row => ({ key: `w:${w}`, icon: waterChip(w), color: tintOf(hueOf(w), S.night).mid, name: lit(name, ws), note: esc(tr("水色")), go: () => pickWater(w, spot), view: () => `<div class="water-look">${waterChip(w)}</div>${tile(esc(name), "", `<p class="said">${esc(w === "tide" ? tr("现在是{name}，清晨、白天、傍晚、夜里各一种", { name: tr(WATER_NAMES[hueOf("tide")]) }) : tr("水、光和按钮的颜色；各家鲨鱼的颜色不变"))}</p>`)}` }));
  const talks = PROJECTS.flatMap((p) => live(p).map((k) => ({ p, k, n: score(ws, k.title, k.end) }))), late = <T extends { n: number; k: Talk }>(l: T[]) => l.filter((r) => r.n > 0).sort((a, b) => b.n - a.n || b.k.touched - a.k.touched);
  if (!ws.length) {
    const asks: Row[] = A.asks.flatMap((a): Row[] => { const f = find(a.talk); return f ? [{ key: `q:${a.id}`, icon: logo(a.who, 16), color: amber(), name: esc(a.title), note: `<em class="wait">${finMark}</em>${esc(f.k.title)}`, map: { talk: f.k, ...(a.job ? { sub: a.job } : {}) }, go: () => deck.act("asker", a.id), view: () => tile(esc(a.title), `${esc(ai(a.who).name)} · ${esc(f.k.title)}`, text(a.detail ?? "", []) + chart(f.k)) }] : []; });
    const recent = talks.filter((r) => !r.k.gone && r.k.id !== S.talk).sort((a, b) => b.k.touched - a.k.touched).slice(0, 6).map((r) => talkRow(r.k, r.p, []));
    return [{ title: tr("等你处理"), rows: asks.slice(0, 3), all: asks.length }, { title: tr("最近的对话"), rows: recent, all: 0 }, { title: tr("动作"), rows: act, all: 0 }, { title: tr("水色"), rows: waters, all: 0 }];
  }
  const ps = PROJECTS.map((p) => ({ p, n: score(ws, p.name, p.path) })).filter((r) => r.n > 0).sort((a, b) => b.n - a.n)
    .map(({ p }): Row => ({ key: `p:${p.id}`, icon: logo(p.boss, 16), color: colorOf(p.boss), name: lit(p.name, ws), note: esc(p.path), go: () => deck.act("project", p.id), view: () => tile(esc(p.name), esc(p.path), `<p class="said">${esc([p.desc, tr("{n} 段对话", { n: live(p).length })].filter(Boolean).join(" · "))}</p>`) }));
  const ks = late(talks), us = late(PROJECTS.flatMap((p) => live(p).flatMap((k) => k.subs.map((u) => ({ k, u, n: score(ws, u.title, `${callName(u.who)} ${u.result}`) })))));
  // 新的结果还没回来时，旧的里仍然对得上的先留着，不闪
  const hits = (found?.hits ?? []).filter((h) => ws.every((w) => h.text.toLowerCase().includes(w)));
  return [
    { title: tr("动作"), rows: act.slice(0, 4), all: act.length }, { title: tr("水色"), rows: waters, all: 0 }, { title: tr("项目"), rows: ps.slice(0, 3), all: ps.length },
    { title: tr("对话"), rows: ks.slice(0, 6).map((r) => talkRow(r.k, r.p, ws)), all: ks.length }, { title: tr("子任务"), rows: us.slice(0, 5).map((r) => subRow(r.u, r.k, ws)), all: us.length },
    { title: tr("说过的话"), rows: hits.slice(0, 12).flatMap((h) => saidRow(h, ws)), all: hits.length },
  ];
}

// ---------- 画和操作 ----------

function draw(hold = "") {
  const ws = words($<HTMLInputElement>("#fq").value), groups = build(ws).filter((g) => g.rows.length), list = $("#fl"); let n = 0;
  rows = groups.flatMap((g) => g.rows);
  list.innerHTML = `<i class="sel" aria-hidden="true"></i>${groups.map((g) => `<section role="group" aria-label="${esc(g.title)}"><h2>${esc(g.title)}${g.all > g.rows.length ? `<small>${g.rows.length} / ${g.all}</small>` : ""}</h2>${g.rows.map((r) => `<div role="option" id="fo${n}" data-n="${n++}" aria-selected="false">${r.icon}<span>${r.name}</span><small>${r.note}</small></div>`).join("")}</section>`).join("")}`
    || "";
  if (!rows.length) list.innerHTML = `<p class="none">${tr("无匹配结果")}</p>`;
  $("#ff small").textContent = status;
  pick(Math.max(0, rows.findIndex((r) => r.key === hold)), false);
  if (!hold) list.scrollTop = 0;
}
function pick(n: number, scroll = true) {
  at = n; const r = rows[n], el = document.getElementById(`fo${n}`), input = $("#fq"), side = $("#fp");
  for (const x of $$("#fl [aria-selected=true]")) x.setAttribute("aria-selected", "false");
  if (!r || !el) { input.removeAttribute("aria-activedescendant"); side.innerHTML = ""; return; }
  el.setAttribute("aria-selected", "true"); input.setAttribute("aria-activedescendant", el.id);
  const s = $("#fl .sel"); s.style.cssText = `--who:${r.color};height:${el.offsetHeight}px;transform:translateY(${el.offsetTop}px)`;
  if (scroll) { if (n === 0) $("#fl").scrollTop = 0; else el.scrollIntoView({ block: "nearest" }); }
  side.innerHTML = r.view(); side.scrollTop = 0;
  const map = side.querySelector("canvas"); if (map && r.map) drawMap(map, r.map.talk.subs, r.map.sub);
}
function ask(q: string) {
  clearTimeout(timer); const mine = ++turn, s = q.trim(), busy = (on: boolean, say = "") => { $("#find").classList.toggle("busy", on); status = say; $("#ff small").textContent = say; };
  // 一个英文字母哪儿都有，搜了也没用；一个汉字已经有意思了
  if (!s || (s.length < 2 && /^[\x00-\x7f]/.test(s))) { found = null; busy(false); return; }
  busy(true, tr("正在搜说过的话"));
  timer = window.setTimeout(() => void call("talk.find", { q: s }).then((r) => {
    if (mine !== turn) return;
    found = r; busy(false, r.more ? tr("结果很多，再多打几个字") : tr("搜了 {n} 段对话", { n: r.talks })); draw(rows[at]?.key);
  }, () => { if (mine === turn) { found = null; busy(false, tr("说过的话没搜到，标题照常能搜")); draw(rows[at]?.key); } }), 140);
}
export function closeDeck() {
  const box = $("#find"); if (box.hidden) return;
  box.hidden = true; clearTimeout(timer); turn++; found = null; box.classList.remove("busy");
  const back = opener; opener = null; back?.focus({ preventScroll: true });
}
export function openDeck() {
  const box = $("#find"); if (!box.hidden) return closeDeck();
  opener = document.activeElement instanceof HTMLElement ? document.activeElement : null; found = null; status = "";
  $("#ff span").innerHTML = `<kbd>↑</kbd><kbd>↓</kbd>${tr("选择")}<kbd>↵</kbd>${tr("打开")}`;
  box.hidden = false; const q = $<HTMLInputElement>("#fq"); q.value = ""; draw(); q.focus();
}
// 先关掉并归还焦点，再执行：不然动作做完，焦点还停在藏起来的搜索框里
let spot: { x: number; y: number } | undefined; // 换水色从这一行漫开，得赶在关掉之前量
const run = (n: number) => { const r = rows[n]; if (!r) return; const b = document.getElementById(`fo${n}`)?.getBoundingClientRect(); spot = b && { x: b.left + 40, y: b.top + b.height / 2 }; closeDeck(); r.go(); };
export function wireDeck(d: Deck) {
  deck = d; const box = $("#find"), nth = (e: Event) => { const el = (e.target as HTMLElement).closest<HTMLElement>("#fl [data-n]"); return el ? Number(el.dataset.n) : -1; };
  $("#fq").addEventListener("input", (e) => { const q = (e.target as HTMLInputElement).value; ask(q); draw(); });
  box.addEventListener("pointermove", (e) => { const n = nth(e); if (n >= 0 && n !== at) pick(n, false); });
  box.addEventListener("click", (e) => { const n = nth(e); if (n >= 0) run(n); else if (e.target === box) closeDeck(); else $("#fq").focus(); });
  box.addEventListener("keydown", (e) => {
    if (e.isComposing) return;
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (step && rows.length) pick((at + step + rows.length) % rows.length);
    else if (e.key === "Enter") run(at);
    else if (e.key === "Escape") closeDeck();
    else if (e.key !== "Tab") { if ((e.metaKey || e.ctrlKey) && /^[n,]$/.test(e.key)) closeDeck(); return; }
    e.preventDefault(); e.stopPropagation();
  });
}
