// 分工表上的字和按钮。鲨鱼由水那一层画，这里只管名字、模型、移除和备选池的分组。
import { t } from "../../product/i18n";
import { agents, ai, trayApis, down, here, left, leftText, member, trayMembers, modelsOf, MOST, nameOfModel, say, saveLanes, sends, slot, slotLevel, TABLE, whyDown, type Lane } from "./data";
import "./spread.css";
import { writeError } from "./parts/plan-writes";
import { A, call } from "./live";
import { esc, logo, toggle } from "./bits";
import { EFFORT } from "./state";
import { effortOpts, modelOpts, slotOpts, tunable, usedIn, vendorOpts, type Opt, type Pick } from "./pick";
import { grid, geo, layout, listenTable, move, narrow, render, slots, stepWater, type Spot } from "./water";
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
/** 捕获被收走或离开窗口时结束本次手势。只接受发起它的指针，Esc 不再传给页面。 */
function trackDrag(id: number, move: (e: PointerEvent) => void, finish: (up?: PointerEvent) => void) {
  const controller = new AbortController();
  const options = { capture: true, signal: controller.signal };
  const end = (up?: PointerEvent) => {
    controller.abort();
    finish(up);
  };
  window.addEventListener("pointermove", e => { if (e.pointerId === id) move(e); }, options);
  window.addEventListener("pointerup", e => { if (e.pointerId === id) end(e); }, options);
  for (const name of ["pointercancel", "lostpointercapture"] as const)
    window.addEventListener(name, e => { if (e.pointerId === id) end(); }, options);
  window.addEventListener("blur", () => end(), { signal: controller.signal });
  window.addEventListener("keydown", e => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopImmediatePropagation();
    end();
  }, options);
}

type Source = { lane: string; id: string; model: string; zone: Spot["zone"] };
type Target = { lane: Lane; zone: "team" | "spare" };
type Landing = Target & { index: number };
const mark = (to: Target | null) => {
  for (const z of document.querySelectorAll<HTMLElement>("#tags .zone"))
    z.classList.toggle("over", !!to && z.dataset.drop === `${to.lane.id}/${to.zone}`);
};

/** 同区换位时，整格都代表这个名次。跨区没有原位，才按格子左右半边插入。 */
function rank(from: number, over: number, after: boolean) {
  if (from >= 0) return over;
  return over + Number(after);
}

function commit(d: Source, to: Landing | null) {
  // 推送可能换过这一行，不能把已移除的成员重新加回来。
  if (to && d.zone !== "tray" && !TABLE.find(l => l.id === d.lane)?.[d.zone].some(s => s.who === d.id && s.model === d.model)) {
    layout();
    return;
  }
  const placed = move(d, to, to?.index ?? 0);
  layout();
  if (placed || (!to && d.zone !== "tray")) saveLanes();
}
function aimCanvas(d: Spot, x: number, y: number): Landing | null {
  const lane = TABLE[Math.floor((y - geo.TOP) / grid.h)];
  if (!lane || y > grid.tray || x < geo.X0) return null;
  const zone = x < grid.spare - 28 ? "team" : "spare";
  const col = Math.max(0, (x - grid[zone]) / grid.col);
  const from = lane.id === d.lane && zone === d.zone ? d.i : -1;
  const index = Math.min(lane[zone].length, rank(from, Math.floor(col), col % 1 > .5));
  return { lane, zone, index };
}

export function initTable(tap: (s: Spot) => void, full: (t: string) => void) {
  listenTable(mark, tap, full);
  dragRows(document.querySelector<HTMLElement>("#tags")!);
  const sea = document.querySelector<HTMLCanvasElement>("#sea")!;
  // 水层先命中鲨鱼、捕获指针并负责跟手动画。分工表按格子决定落点。
  sea.addEventListener("pointerdown", e => {
    if (!slots.length || !sea.hasPointerCapture(e.pointerId)) return;
    const box = sea.getBoundingClientRect();
    const x = e.clientX - box.left, y = e.clientY - box.top;
    const distance = (s: Spot) => Math.hypot(x - s.x + s.L / 2, y - s.y);
    const d = slots.reduce((a,b) => distance(a) < distance(b) ? a : b);
    let moved = false;
    const measure = (ev: PointerEvent) => {
      moved ||= Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) > 5;
    };
    trackDrag(e.pointerId, measure, up => {
      if (up) measure(up);
      if (up && !moved) return; // 普通点击仍由水层打开菜单
      up?.preventDefault();
      up?.stopImmediatePropagation();
      // 先收掉水层拖影，不能让水层再按旧的半格判定提交一遍。
      carrying = true;
      sea.dispatchEvent(new PointerEvent("pointercancel", {pointerId:e.pointerId}));
      carrying = false;
      if (sea.hasPointerCapture(e.pointerId)) sea.releasePointerCapture(e.pointerId);
      if (up) commit(d, aimCanvas(d, up.clientX - box.left, up.clientY - box.top));
      else layout();
      // 名字已同步重排。水层平时会跳帧，这次必须同帧画到新格，不能等下一次定时刷新。
      stepWater(0);
      render(0);
    });
  });
}

/** 窄窗口按真实换行后的条目位置找落点。 */
function dragRows(host: HTMLElement) {
  host.addEventListener("pointerdown", e => {
    const el = (e.target as HTMLElement).closest<HTMLElement>(".slot, .mate");
    if (!host.classList.contains("stack") || e.isPrimary === false || e.button || !el || (el.classList.contains("slot") && (e.target as HTMLElement).closest("button"))) return;
    const rm = el.querySelector<HTMLElement>(".rm")?.dataset;
    const d: Source = rm ? {lane:rm.lane!,zone:rm.zone as Target["zone"],id:rm.who!,model:rm.m ?? ""} :
      {lane:"",zone:"tray",id:el.dataset.who!,model:""};
    const box = el.getBoundingClientRect();
    let ghost: HTMLElement | undefined, marker: HTMLElement | undefined;
    const clear = () => marker?.classList.remove("insert-before", "insert-after");
    const aim = (x: number, y: number): Landing | null => {
      clear();
      const z = document.elementFromPoint(x, y)?.closest<HTMLElement>(".zone");
      const [id, zone] = (z?.dataset.drop ?? "").split("/");
      const lane = TABLE.find(l => l.id === id);
      if (!z || !lane || (zone !== "team" && zone !== "spare")) return null;
      const items = [...z.querySelectorAll<HTMLElement>(".slot:not(.ghost)")];
      const from = items.indexOf(el);
      let index = items.findIndex(c => {
        const r = c.getBoundingClientRect();
        return r.bottom >= y && (r.top > y || x <= r.right);
      });
      if (index < 0) index = items.length;
      else {
        const r = items[index]!.getBoundingClientRect();
        index = rank(from, index, r.top <= y && x > r.left + r.width / 2);
      }
      const rest = items.filter(c => c !== el);
      marker = rest[index] ?? rest.at(-1);
      marker?.classList.add(index >= rest.length ? "insert-after" : "insert-before");
      return {lane,zone,index};
    };
    let cx = e.clientX, cy = e.clientY, raf = 0;
    const roll = () => {
      const r = host.getBoundingClientRect(), up = r.top + 70 - cy, down = cy - (r.bottom - 70);
      const dy = Math.max(-26, Math.min(26, up > 0 ? -up / 3 : down > 0 ? down / 3 : 0));
      if (dy) { host.scrollTop += dy; mark(aim(cx, cy)); }
      raf = requestAnimationFrame(roll);
    };
    el.setPointerCapture?.(e.pointerId);
    carrying = true;
    const far = (ev: PointerEvent) => Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) >= 6;
    trackDrag(e.pointerId, ev => {
      cx = ev.clientX; cy = ev.clientY;
      if (!ghost && !far(ev)) return;
      if (!ghost) {
        ghost = el.cloneNode(true) as HTMLElement;
        ghost.inert = true;
        ghost.classList.add("ghost");
        ghost.style.cssText = `position:fixed;left:${box.left}px;top:${box.top}px;width:${box.width}px;pointer-events:none;z-index:30;opacity:.9`;
        host.append(ghost);
        el.classList.add("lift");
        raf = requestAnimationFrame(roll);
      }
      ghost.style.transform = `translate(${cx-e.clientX}px,${cy-e.clientY}px)`;
      mark(aim(cx, cy));
    }, up => {
      cancelAnimationFrame(raf);
      carrying = false;
      if (el.hasPointerCapture?.(e.pointerId)) el.releasePointerCapture(e.pointerId);
      if (up && !ghost && !far(up)) return;
      const to = up ? aim(up.clientX, up.clientY) : null;
      clear();
      ghost?.remove();
      el.classList.remove("lift");
      mark(null);
      if (!up) return layout();
      const stop = (c: Event) => c.stopPropagation();
      window.addEventListener("click", stop, true);
      setTimeout(() => window.removeEventListener("click", stop, true), 0);
      commit(d, to);
    });
  });
}
