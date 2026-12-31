// 分工表上的字和按钮。鲨鱼由水那一层画，这里只管名字、模型、移除和备选池的分组。
import { t } from "../../product/i18n";
import { agents, ai, trayApis, down, here, left, leftText, member, trayMembers, modelsOf, MOST, nameOfModel, say, saveLanes, sends, slot, slotLevel, TABLE, whyDown, type Lane } from "./data";
import "./spread.css";
import { writeError } from "./parts/plan-writes";
import { A, call } from "./live";
import { esc, logo, toggle } from "./bits";
import { EFFORT } from "./state";
import { effortOpts, modelOpts, slotOpts, tunable, usedIn, vendorOpts, type Opt, type Pick } from "./pick";
import { grid, geo, layout, listenTable, move, narrow, slots, type Spot } from "./water";
import { confirmDanger } from "./confirm";

const X = `<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M4.500 4.500l7 7M11.500 4.500l-7 7"/></svg>`, PLUS = `<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 4v8M4 8h8"/></svg>`;
const DOWN = `<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M5 6.500 8 9.500 11 6.500"/></svg>`;
const px = (o: Record<string, number>) => Object.entries(o).map(([k, v]) => `${k}:${v.toFixed(1)}px`).join(";");
/** 名字加模型，一眼知道是哪条鲨鱼。 */
const short = (who: string) => ai(who).name;
/** 这会儿真要派，会派给谁。额度用完的、谁来补，都说出来。 */
export function now(l: Lane): string {
  const s = sends(l), out = l.team.filter((x) => down(x.who)), name = (x: { who: string; model: string }) => (x.who === "claude" ? nameOfModel(x.who, x.model) : short(x.who)), list = (a: { who: string; model: string }[]) => a.map(name).join(t("、"));
  if (!l.team.length) return t("未分配，由总控处理");
  if (!s.length) return t("均不可用，由总控处理");
  const extra = s.filter((x) => l.spare.includes(x));
  if (out.length) return extra.length ? t("{a} 不可用，{b} 接替", { a: list(out), b: list(extra) }) : t("{a} 不可用", { a: list(out) });
  return l.how === "all" && s.length > 1 ? t("{n} 个并行处理", { n: s.length }) : s.length > 1 ? t("按额度与难度选用") : t("派发给 {name}", { name: name(s[0]!) });
}

/** 电脑上别处的终端和桌面端要不要也照着这份分工派活。宽屏放在页头右边，窄屏放在最上面一行。 */
function spreadHtml() {
  const on = !!A.settings.spread, rows = A.spread ?? [], name = (who: string) => member(who)?.name ?? who, title = t("终端和桌面端同样适用");
  const done = rows.filter((r) => r.ok).map((r) => name(r.who)), failed = rows.filter((r) => !r.ok);
  const bad = failed.map((r) => t("{name}（{why}）", { name: name(r.who), why: t(r.why ?? "") })).join(t("、"));
  const note = failed.length ? t("未写入：{names}", { names: bad }) : on && done.length ? t("已写入：{names}", { names: done.join(t("、")) }) : t("写入各家全局规则，关闭时删除");
  return `<div class="spread" title="${esc(bad || note)}"><span>${esc(title)}<small class="${failed.length ? "amber" : ""}" aria-live="polite">${esc(note)}</small></span>${toggle(on, "", "data-spread", title)}</div>`;
}
const wireSpread = (host: HTMLElement | null) => {
  const b = host?.querySelector<HTMLButtonElement>(".spread button");
  if (!b) return;
  b.onclick = () => {
    const on = !A.settings.spread;
    void confirmDanger({
      title: on ? t("开启终端和桌面端同步") : t("关闭终端和桌面端同步"),
      body: on
        ? t("开启后会把这份分工表写入已安装各家的全局规则文件，终端和桌面端都会按它派活。")
        : t("关闭后会从各家的全局规则文件删除群游写入的分工表段落，其他手写内容会保留。"),
      action: on ? t("写入各家全局规则") : t("删除群游规则段"),
      trigger: b,
    }).then(ok => { if (ok) void call("settings.set", { spread: on }).catch(say); });
  };
};

/** 窄窗口里正拿着一个条目：这时重画会把手里的那个弄丢，等放下再画。 */
let carrying = false;
const rendered = new WeakMap<HTMLElement, string>();
function renderOnce(host: HTMLElement, html: string) {
  if (rendered.get(host) === html && (!html || host.firstChild)) return false;
  host.innerHTML = html;
  rendered.set(host, html);
  return true;
}
export function drawTable(host: HTMLElement) {
  if (carrying) return;
  // list 是手机上的清单；stack 是窗口窄到放不下鲨鱼时，一人一行、首选在上备选在下，还能拖
  const list = geo.W <= 800, stack = !list && narrow(), flat = list || stack, g = grid;
  host.classList.toggle("list", list); host.classList.toggle("stack", stack); host.classList.toggle("tight", !flat && g.h < 96); host.classList.toggle("two", !flat && g.rows === 2);
  const members = new Map<string, { name: string; out: boolean; short: string }>();
  const item = (s: { lane: string; zone: string; id: string; model: string; i: number }, at = "") => {
    let info = members.get(s.id);
    if (!info) {
      info = { name: ai(s.id).name, out: down(s.id), short: short(s.id) };
      members.set(s.id, info);
    }
    const out = info.out, m = nameOfModel(s.id, s.model), l = TABLE.find((x) => x.id === s.lane), chosen = l && s.zone !== "tray" ? l[s.zone as "team" | "spare"].find((x) => x.who === s.id && x.model === s.model) : undefined, e = chosen && slotLevel(chosen);
    const label = `${g.h < 96 && !flat ? m.replace(/^(DeepSeek|Gemini|Claude) /, "") : m}${chosen?.fast ? ` · ${t("快速")}` : ""}`;
    return `<div class="slot z-${s.zone}${out ? " out" : ""}" style="${at}"><b title="${esc(info.name)}">${s.zone === "spare" ? `<span class="rank">${s.i + 1}</span>` : ""}${flat ? logo(s.id, 18) : ""}${esc(info.short)}</b>${member(s.id)?.tool ? `<small>${t("出图")}</small>` : `<button class="md" type="button" data-pop="slotm" data-lane="${s.lane}" data-zone="${s.zone}" data-who="${s.id}" data-m="${esc(s.model)}" aria-haspopup="menu" aria-label="${t("切换模型和推理强度")}"><span>${esc(label)}</span>${DOWN}</button>`}${e ? `<button type="button" class="slot-effort"
      data-act="clearEffort" data-lane="${s.lane}" data-zone="${s.zone}" data-who="${s.id}" data-m="${esc(s.model)}"
      title="${t("由总控决定")}" aria-label="${esc(m)} · ${EFFORT(e)} · ${t("由总控决定")}">${EFFORT(e)}</button>` : ""}${out ? `<small>${esc(whyDown(s.id))}</small>` : ""}<button class="rm" type="button" data-act="unslot" data-lane="${s.lane}" data-zone="${s.zone}" data-who="${s.id}" data-m="${esc(s.model)}" aria-label="${esc(t("移除 {name}", { name: short(s.id) }))}">${X}</button></div>`;
  };
  const plus = (l: Lane, zone: "team" | "spare", at = "") => (l[zone].length < MOST ? `<button class="add" type="button" data-pop="add" data-lane="${l.id}" data-zone="${zone}" style="${at}" aria-haspopup="menu" aria-label="${esc(l.name)}${t("，")}${zone === "team" ? t("添加首选") : t("添加备选")}">${PLUS}</button>` : "");
  const policy = t("择优按额度和难度选，全派交给所有首选");
  const how = (l: Lane) => (l.team.length > 1 ? `<button type="button" class="how" aria-description="${policy}" data-act="how" data-id="${l.id}" title="${l.how === "all" ? t("每次全部派发，便于对比结果") : t("由总控按额度与难度择优派发")}"><i class="${l.how === "auto" ? "on" : ""}">${t("择优")}</i><i class="${l.how === "all" ? "on" : ""}">${t("全派")}</i></button>` : "");
  const lane = (l: Lane, k: number) => {
    const y = geo.TOP + g.h * k;
    if (stack) {
      const row = (z: "team" | "spare") => `<div class="tier"><span>${z === "team" ? t("首选，最多 {n} 个", { n: MOST }) : t("备选，按序替补")}${plus(l, z)}</span><div class="zone z-${z}" data-drop="${l.id}/${z}">${l[z].map((s, i) => item({ lane: l.id, zone: z, id: s.who, model: s.model, i })).join("")}</div></div>`;
      return `<section class="lane"><h3>${esc(l.name)}<small>${esc(l.hint)}</small>${how(l)}</h3><p class="now${l.team.some((s) => down(s.who)) ? " amber" : ""}">${esc(now(l))}</p>${row("team")}${row("spare")}</section>`;
    }
    if (list) return `<section class="lane"><h3>${esc(l.name)}<small>${esc(l.hint)}</small></h3><p class="now">${esc(now(l))}</p><div class="zone z-team" data-drop="${l.id}/team">${l.team.map((s, i) => item({ lane: l.id, zone: "team", id: s.who, model: s.model, i })).join("")}${plus(l, "team")}${how(l)}</div><p class="then">${t("备选")}</p><div class="zone z-spare" data-drop="${l.id}/spare">${l.spare.map((s, i) => item({ lane: l.id, zone: "spare", id: s.who, model: s.model, i })).join("")}${plus(l, "spare")}</div></section>`;
    return `<section class="lane" style="${px({ left: g.left, top: y, height: g.h, width: g.team - g.left })}"><h3>${esc(l.name)}${how(l)}</h3><small>${esc(l.hint)}</small><p class="now${l.team.some((s) => down(s.who)) ? " amber" : ""}">${esc(now(l))}</p></section>
      <div class="zone z-team" data-drop="${l.id}/team" style="${px({ left: g.team, top: y + 4, width: g.col * MOST, height: g.h - 8 })}"></div><div class="zone z-spare" data-drop="${l.id}/spare" style="${px({ left: g.spare, top: y + 4, width: g.col * MOST, height: g.h - 8 })}"></div>
      <i class="flow" style="${px({ left: g.spare - 46, top: y + g.h / 2 - 4, width: 44 })}" aria-hidden="true"></i>
      ${(["team", "spare"] as const).map((z) => plus(l, z, px({ left: g[z] + g.col * (l[z].length + 0.5) - 17, top: y + g.h / 2 - 17 }))).join("")}`;
  };
  // 名字在鲨鱼下面，水面认不到这里：让按钮自己接点击。拖动仍从鲨鱼身上起手。
  const tray = (id: string, i: number) => {
    const n = left(id), s = slots.find((x) => x.zone === "tray" && x.id === id);
    return `<button type="button" class="mate${down(id) ? " out" : ""}" data-pop="give" data-who="${id}" title="${esc(ai(id).name)}" aria-haspopup="menu" style="${flat || !s ? "" : px({ left: g.trayX + g.cell * (i % Math.ceil(all.length / g.rows)), top: s.y + (g.rows === 2 ? 13 : 18), width: g.cell })};pointer-events:auto">${flat ? logo(id, 18) : ""}<b>${esc(ai(id).name)}</b><small>${esc(member(id)?.tool ? t("出图") : down(id) && n === null ? whyDown(id) : leftText(id))}</small></button>`;
  };
  const all = trayMembers(), group = (name: string, n: number) => (n ? `<span>${name} ${n}</span>` : "");
  // 后台推送会重画按钮，确认弹层刚还回的焦点不能跟着旧节点丢掉。
  const active = document.activeElement as Element | null;
  const keepSpread = !!active?.matches("#tbar-spread .spread button[data-spread], #tags .spread button[data-spread]");
  const reset = TABLE.some(l => [...l.team, ...l.spare].some(slotLevel))
    ? `<button type="button" class="reset-efforts" data-act="clearEfforts">${t("全部改回由总控决定")}</button>` : "";
  const retry = writeError() ? `<button type="button" class="reset-efforts" data-act="retryTable">${t("重试")}</button>` : "";
  const controls = retry + reset + spreadHtml();
  const html = (list ? controls : stack ? "" : `<div class="heads"><span style="left:${g.team + 12}px">${t("首选，最多 {n} 个", { n: MOST })}${g.col * MOST >= (document.documentElement.lang === "en" ? 460 : 364) ? " · " + policy : ""}</span><span style="left:${g.spare + 12}px">${t("备选，按序替补")}</span></div>`)
    + TABLE.map(lane).join("")
    + (flat ? "" : slots.filter((s) => s.zone !== "tray").map((s) => item(s, px({ left: g[s.zone as "team"] + g.col * s.i, top: Math.round(s.y + Math.max(13, s.L * .24)), width: g.col }))).join(""))
    + `<section class="tray" style="${flat ? "" : px({ left: g.left, top: g.tray, width: g.trayW, height: geo.H - g.tray - 10 })}"><header><b>${t("备选池")}</b>${group(t("订阅"), here().length)}${group("API", trayApis().length)}${group(t("自建 agent"), agents().filter((a) => a.agent!.call).length)}<small>${list ? t("点按添加") : t("拖到上方即可分配，可重复使用")}</small><button type="button" class="pk" data-act="page" data-id="settings">${PLUS}${t("接入更多")}</button></header>${flat ? all.map(tray).join("") : ""}</section>${flat ? "" : all.map(tray).join("")}`;
  const bar = document.querySelector<HTMLElement>("#tbar-spread");
  const changed = renderOnce(host, html);
  const barChanged = bar && renderOnce(bar, list ? "" : controls);
  if (list ? changed : barChanged) wireSpread(list ? host : bar);
  if (keepSpread) {
    requestAnimationFrame(() => document.querySelector<HTMLElement>("#tbar-spread .spread button[data-spread], #tags .spread button[data-spread]")?.focus({ preventScroll: true }));
  }
}
const laneOf = (el: HTMLElement) => TABLE.find((l) => l.id === el.dataset.lane)!;
/** 菜单里的下一步，由 main 接上弹窗。 */
export const menu = { open: (_el: HTMLElement, _l: Opt[]) => {} };
const save = () => { layout(); saveLanes(); };
export function clearEfforts(el?: HTMLElement) {
  const changes = TABLE.flatMap(l => [ ...l.team, ...l.spare ].flatMap(s => {
    if (!s.effort || (el && (el.dataset.lane !== l.id || el.dataset.who !== s.who ||
      el.dataset.m !== s.model || !l[el.dataset.zone as "team" | "spare"].includes(s)))) return [];
    const { who, model, effort } = s;
    delete s.effort;
    return [{ id: l.id, who, model, effort }];
  }));
  if (!changes.length) return;
  save();
  return () => {
    for (const c of changes) {
      const l = TABLE.find(l => l.id === c.id);
      const s = l && [...l.team, ...l.spare].find(s => s.who === c.who && s.model === c.model);
      if (s && !s.effort) s.effort = c.effort;
    }
    save();
  };
}
export const tableMenus: Record<string, (el: HTMLElement) => Opt[]> = {
  slotm: (el) => {
    const lane = el.dataset.lane!, z = el.dataset.zone as "team" | "spare", who = el.dataset.who!, was = el.dataset.m ?? "";
    // 点下去的时候再找一遍：菜单开着时分工表可能已经换成后台推来的新一份
    const find = () => { const l = TABLE.find((x) => x.id === lane); return { l, s: l?.[z].find((x) => x.who === who && x.model === was) }; };
    const { l, s } = find(); if (!l || !s) return [];
    return slotOpts(s, { open: (o) => menu.open(el, o), used: (id) => { const f = find(); return f.l ? usedIn(f.l, id, f.s) : []; }, done: (next) => {
      const f = find(); if (!f.l || !f.s) return;
      f.l[z][f.l[z].indexOf(f.s)] = next; save();
    } });
  },
  add: (el) => {
    const z = el.dataset.zone as "team" | "spare", id = laneOf(el).id, lane = () => TABLE.find((x) => x.id === id);
    return vendorOpts(`${laneOf(el).name}${t("，")}${z === "team" ? t("首选") : t("备选")}`, trayMembers(), { open: (o) => menu.open(el, o), used: (who) => usedIn(lane() ?? laneOf(el), who), done: (s) => {
      const l = lane(); if (!l || l[z].length >= MOST || usedIn(l, s.who).includes(s.model)) return;
      l[z].push(s); save();
    } });
  },
  give: (el) => {
    const who = el.dataset.who!, models = () => modelsOf(who);
    return TABLE.map((l, i): Opt => {
      const used = usedIn(l, who), full = l.team.length >= MOST && l.spare.length >= MOST, none = models().length ? models().every((m) => used.includes(m)) : used.length > 0;
      const p: Pick = { open: (o) => menu.open(el, o), used: (id) => usedIn(TABLE.find((x) => x.id === l.id) ?? l, id), done: (s) => {
        const c = TABLE.find((x) => x.id === l.id); if (!c || usedIn(c, who).includes(s.model)) return;
        const z = c.team.length < MOST ? "team" : "spare"; if (c[z].length >= MOST) return;
        c[z].push(s); save();
      } };
      return { head: i ? undefined : t("将 {name} 添加至", { name: ai(who).name }), label: l.name, disabled: full || none, more: models().length > 1 || tunable(who, models()[0] ?? ""), hint: none ? t("该分类中已存在") : l.team.length < MOST ? t("首选") : full ? t("首选与备选均已满") : t("首选已满，将加入备选"), do: () => {
        const up = () => tableMenus.give!(el), first = slot(who, models()[0]);
        if (models().length > 1) p.open(modelOpts(who, p, up)); else if (tunable(who, first.model)) p.open(effortOpts(first, p, up)); else p.done(first);
      } };
    });
  },
};
export function unslot(el: HTMLElement) { const id = el.dataset.lane, z = el.dataset.zone as "team", l = laneOf(el), i = l[z].findIndex((s) => s.who === el.dataset.who && s.model === el.dataset.m), [s] = l[z].splice(i, 1); save(); return () => { const x = TABLE.find((y) => y.id === id); if (x && s && x[z].length < MOST) { x[z].splice(i, 0, s); save(); } }; }
export const flip = (id: string) => { const l = TABLE.find((x) => x.id === id)!; l.how = l.how === "all" ? "auto" : "all"; save(); };
export function initTable(tap: (s: Spot) => void, full: (t: string) => void) {
  const mark = (to: { lane: Lane; zone: "team" | "spare" } | null) => { for (const z of document.querySelectorAll<HTMLElement>("#tags .zone")) z.classList.toggle("over", !!to && z.dataset.drop === `${to.lane.id}/${to.zone}`); document.body.classList.toggle("dragging", !!to || document.body.classList.contains("dragging") && !!to); };
  listenTable(mark, tap, full);
  dragRows(document.querySelector<HTMLElement>("#tags")!, mark);
}
/** 窄窗口里没有鲨鱼，成员是一行一条的条目：按住拖到别的区，规则和宽屏拖鲨鱼一样（共用 water.ts 的 move）。 */
function dragRows(host: HTMLElement, mark: (to: { lane: Lane; zone: "team" | "spare" } | null) => void) {
  host.addEventListener("pointerdown", (e) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>(".slot, .mate");
    if (!host.classList.contains("stack") || e.button || !el || (el.classList.contains("slot") && (e.target as HTMLElement).closest("button"))) return;
    const rm = el.querySelector<HTMLElement>(".rm"), d = el.classList.contains("slot") ? { lane: rm!.dataset.lane!, zone: rm!.dataset.zone as "team", id: rm!.dataset.who!, model: rm!.dataset.m ?? "" } : { lane: "", zone: "tray" as const, id: el.dataset.who!, model: "" };
    const x0 = e.clientX, y0 = e.clientY, box = el.getBoundingClientRect();
    let ghost: HTMLElement | null = null, to: { lane: Lane; zone: "team" | "spare" } | null = null;
    let marker: HTMLElement | undefined;
    const aim = (x: number, y: number) => {
      marker?.classList.remove("insert-before", "insert-after");
      const z = document.elementFromPoint(x, y)?.closest<HTMLElement>(".zone"), [lane, zone] = (z?.dataset.drop ?? "").split("/");
      const target = TABLE.find(l => l.id === lane);
      if (!z || !target) return null;
      const slots = [...z.querySelectorAll<HTMLElement>(".slot:not(.lift)")];
      const index = slots.filter(c => {
        const r = c.getBoundingClientRect();
        return r.bottom < y || (r.top <= y && r.left + r.width / 2 < x);
      }).length;
      marker = slots[index] ?? slots.at(-1);
      marker?.classList.add(index === slots.length ? "insert-after" : "insert-before");
      return { lane: target, zone: zone as "team" | "spare", index };
    };
    // 备选池在整页最下面，目标在上面：拖到页边时整页跟着滚
    let cx = x0, cy = y0, raf = 0;
    const roll = () => {
      const r = host.getBoundingClientRect(), up = r.top + 70 - cy, down = cy - (r.bottom - 70), dy = Math.max(-26, Math.min(26, up > 0 ? -up / 3 : down > 0 ? down / 3 : 0));
      if (dy) { host.scrollTop += dy; const a = aim(cx, cy); to = a && { lane: a.lane, zone: a.zone }; mark(to); }
      raf = requestAnimationFrame(roll);
    };
    const run = (ev: PointerEvent) => {
      cx = ev.clientX; cy = ev.clientY;
      if (!ghost && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 6) return;
      if (!ghost) { ghost = el.cloneNode(true) as HTMLElement; ghost.inert = true; ghost.classList.add("ghost"); ghost.style.cssText = `position:fixed;left:${box.left}px;top:${box.top}px;width:${box.width}px;pointer-events:none;z-index:30;opacity:.9`; host.append(ghost); el.classList.add("lift"); document.body.classList.add("dragging"); carrying = true; raf = requestAnimationFrame(roll); }
      ghost.style.transform = `translate(${ev.clientX - x0}px,${ev.clientY - y0}px)`;
      const a = aim(ev.clientX, ev.clientY); to = a && { lane: a.lane, zone: a.zone }; mark(to);
    };
    const end = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", run); window.removeEventListener("pointerup", end); window.removeEventListener("pointercancel", end);
      cancelAnimationFrame(raf); carrying = false;
      if (!ghost) return;
      const a = ev.type === "pointerup" ? aim(ev.clientX, ev.clientY) : null;
      marker?.classList.remove("insert-before", "insert-after");
      ghost.remove(); el.classList.remove("lift"); mark(null); document.body.classList.remove("dragging");
      // 拖过就不算点：把紧跟着的那一下点击吃掉
      const stop = (c: Event) => c.stopPropagation(); window.addEventListener("click", stop, true); setTimeout(() => window.removeEventListener("click", stop, true), 60);
      // 手势被系统收走（来电、切桌面、触摸变成滚动）不是放手，照原样留着
      if (ev.type !== "pointerup") return;
      const i = a?.index ?? 0;
      move(d, a && { lane: a.lane, zone: a.zone }, i); save();
    };
    window.addEventListener("pointermove", run); window.addEventListener("pointerup", end); window.addEventListener("pointercancel", end);
  });
}
