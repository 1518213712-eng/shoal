// 额度看板：汇总本机所有订阅与 API 剩余额度，用鲨鱼身体点亮比例直观看余量。
import "./quota.css";
import { total, type Member } from "../../product/contract";
import { t } from "../../product/i18n";
import { AsciiRenderer, type SharkLook } from "./ascii-sharks/renderer";
import { SHARK_NODES, type World } from "./ascii-sharks/world";
import { esc, pageHead } from "./bits";
import { dayName, kilo } from "./charts";
import { recoveryText, ago, ai, apis, dayKey, DAYS as DAYS_N, down, dry, dryWhy, left, modelsOf, moment, money, say, nameOfModel, percent, resetOf, subs, tightest, until, whyDown, WIN } from "./data";
import { A, call, shell } from "./live";
import { isSite } from "../../shared/web";
import { Pool, type Swimmer } from "./pool";
import { S } from "./state";
import { colorOf, soak } from "./water";

const rgb = (hex: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
/** 不知道剩多少的，整条都亮着，数字写「—」。 */
const fillOf = (pct: number | null) => (pct === null || pct >= 100 ? 1.01 : pct <= 0 ? -0.01 : pct / 100);

interface Channel { id: string; m: Member; left: number | null; plan: string; days: number[] }
let SUBS: Channel[] = [], APIS: Channel[] = [], DAILY_TOTALS: number[] = [], seen = "", seenStatus = "";
/** 各家的钱和额度窗口合到一起，最紧的在前面。 */
function gather() {
  labels = Array.from({ length: DAYS_N }, (_, i) => dayName(DAYS_N - 1 - i));
  const days = Array.from({ length: DAYS_N }, (_, i) => dayKey(DAYS_N - 1 - i));
  const of = (m: Member): Channel => ({ id: m.id, m, left: left(m.id), plan: m.plan ?? "", days: days.map(day => { const x = A.days[day]?.[m.id]; return x ? total(x) : 0; }) });
  SUBS = subs().filter((m) => m.state !== "missing").map(of).sort((a, b) => Number(a.m.state !== "ready") - Number(b.m.state !== "ready") || (a.left ?? 101) - (b.left ?? 101));
  APIS = apis().map(of).sort((a, b) => (a.m.money?.left ?? 1e9) - (b.m.money?.left ?? 1e9));
  DAILY_TOTALS = days.map(day => Object.values(A.days[day] ?? {}).reduce((n, x) => n + total(x), 0));
}
const stamp = () => JSON.stringify([A.settings.lang, A.members.map((m) => [m.id, m.state, m.why, m.plan, m.wins, m.money, m.spent]), A.days]);
const statusStamp = () => Math.floor(Date.now() / 60000) + JSON.stringify(A.members.map(m => [m.id, m.quota, m.quotaSite, m.refreshError, m.refreshing, m.queued]));
let labels: string[] = [];
const dayLabel = (i: number) => labels[i]!;
const back = (at: number) => recoveryText(until(at));
const pctText = (c: Channel) => (c.left === null ? "—" : `${percent(c.left)}%`);
const low = (c: Channel) => dry(c.id) || (c.left !== null && c.left < 20);

const status = (m: Member) => m.queued ? t("已排队再查一次") : m.refreshing ? t("正在刷新") : t("刷新额度");
function refreshInfo(m: Member) {
  const q = m.quota, err = m.refreshError, site = m.quotaSite;
  const at = q?.at !== undefined ? t("{at} 读取", { at: ago(q.at) }) : "";
  const failed = err ? t("{at} 刷新未完成，{why}", { at: moment(err.at), why: err.why }) : "";
  const web = site && (q?.need || err) && shell?.web
    ? `<button type="button" class="lk" data-quota-web="${esc(site)}">${q?.need ? t("登录官网读取") : t("打开官网")}</button>` : "";
  const login = m.state === "login" ? `<button type="button" class="lk" data-act="page" data-id="settings" data-quota-settings="subscriptions">${t("前往设置登录")}</button>` : "";
  return `<div class="q-refresh" aria-live="polite">
    <button type="button" class="lk" data-refresh="${esc(m.id)}" aria-label="${esc(t("刷新 {name} 的额度", { name: m.name }))}" aria-busy="${!!m.refreshing}">${status(m)}</button>
    ${at ? `<span title="${esc(moment(q!.at!))}">${esc(at)}</span>` : ""}${failed ? `<span class="amber">${esc(failed)}</span>` : ""}${web}${login}
  </div>`;
}

function noReading(m: Member) {
  if (m.state !== "ready" && m.state !== "checking") return whyDown(m.id);
  if (m.quota?.none) return m.kind === "sub" ? t("未开通套餐") : t("不提供余额");
  if (m.refreshing) return t("正在刷新");
  if (m.refreshError) return t("暂无读数");
  if (m.quota?.need) return t("请先登录官网读取额度");
  return t("官方未提供剩余额度");
}

const allStatus = () => A.members.some(m => m.queued) ? t("排队中")
  : A.members.some(m => m.refreshing) ? t("正在刷新") : t("刷新全部");

function sparkHtml(c: Channel) {
  const peak = Math.max(1, ...c.days);
  const cells = c.days.map((v, i) => {
    const tip = `${dayLabel(i)}${t("，")}${kilo(v)} token`;
    return v <= 0 ? `<b class="z" title="${tip}"></b>` : `<b style="--h:${Math.max(1, Math.min(5, Math.round((v / peak) * 5))) * 5 - 2}px" title="${tip}"></b>`;
  });
  return `<div class="q-spark" aria-label="${t("近 14 天用量")}">${cells.join("")}</div>`;
}
function totalBarsHtml() {
  const most = Math.max(1, ...DAILY_TOTALS);
  return DAILY_TOTALS.map((v, i) => `<button type="button" class="q-tot-col${i === DAYS_N - 1 ? " today" : ""}" data-day="${i}" data-empty="${v <= 0 ? "1" : "0"}" aria-label="${dayLabel(i)}${t("，")}${kilo(v)} token"><i class="q-tot-bar" style="--bh:${(v <= 0 ? 1 : Math.max(1, Math.min(7, Math.round((v / most) * 7)))) * 5 - 2}px"></i></button>`).join("");
}

/** 空态按钮由主页面切到设置后再定位，避免和主页面的同步切页事件抢顺序。 */
function focusSettingsTarget(target: "subscriptions" | "api") {
  setTimeout(() => {
    const section = document.querySelector<HTMLElement>(`#settings [data-settings-section="${target}"]`);
    if (!section) return;
    section.scrollIntoView({ block: "start" });
    const focus = target === "api"
      ? section.querySelector<HTMLElement>('[data-set="open"][data-id="api"]')
      : section.querySelector<HTMLElement>('[data-set="login"]');
    focus?.focus({ preventScroll: true });
  }, 0);
}

/** 模拟 var(--silk) cubic-bezier(0.22, 1, 0.36, 1) 的快速平滑缓出。 */
function easeSilk(t: number) {
  const u = Math.max(0, Math.min(1, t));
  return 1 - Math.pow(1 - u, 3.2);
}

/** 游出画面的缓入加速。 */
function easeOutSwim(t: number) {
  const u = Math.max(0, Math.min(1, t));
  return u * u * (1.8 - 0.8 * u);
}

function moveSharkX(s: Swimmer, nextX: number, y: number, dt: number, beat: number) {
  const n = s.nodes;
  const L = s.length;
  const seg = L / (SHARK_NODES - 1);
  n[0] = nextX;
  n[1] = y;
  s.heading = 0;
  s.speed = Math.max(40, Math.min(140, beat * 24));
  s.turn = 0;
  s.phase += dt * beat;
  for (let k = 1; k < SHARK_NODES; k++) {
    n[k * 2] = nextX - seg * k;
    n[k * 2 + 1] = y + Math.sin(s.phase - k * 0.28) * Math.min(2.2, k * 0.14);
  }
}

interface Actor {
  key: string;
  aiId: string;
  pct: number | null;
  mode: "idle" | "enter" | "leave";
  t: number;
  dur: number;
  fromX: number;
  toX: number;
}

interface QuotaState {
  host: HTMLElement;
  tank: HTMLElement;
  canvas: HTMLCanvasElement;
  pool: Pool;
  paint: AsciiRenderer;
  ro: ResizeObserver;
  reduced: MediaQueryList;
  night: boolean;
  w: number;
  h: number;
  selectedId: string;
  hoverDay: number | null;
  seq: number;
  actors: Actor[];
  onKey: (e: KeyboardEvent) => void;
  onClick: (e: MouseEvent) => void;
}

let state: QuotaState | null = null;

function sharkLength(w: number, h: number) {
  if (w >= 540) return Math.round(Math.max(420, Math.min(520, w * 0.74, h * 1.66)));
  if (w >= 440) return Math.round(Math.max(420, Math.min(440, w * 0.86, h * 1.72)));
  return Math.round(Math.max(240, Math.min(316, w * 0.84, h * 1.66)));
}

function restPos(w: number, h: number, L: number) {
  const cx = w >= 440 ? w * 0.52 : w * 0.5;
  const x = Math.min(w - 18, Math.max(L + 10, cx + L * 0.5));
  return { x, y: h * 0.5 };
}

function makeLook(aiId: string, pct: number | null, night: boolean, alpha = 1): SharkLook {
  const skin = rgb(colorOf(aiId, night));
  const glow = night ? (skin.map((c) => Math.round(c + (255 - c) * 0.72)) as [number, number, number]) : skin;
  return {
    alpha,
    skin,
    glow,
    amount: pct === 0 ? 0 : 0.14,
    pulse: -1,
    fill: fillOf(pct),
  };
}

function placeGlide(st: QuotaState) {
  const rail = st.host.querySelector<HTMLElement>(".q-rail-in");
  const glide = st.host.querySelector<HTMLElement>(".q-glide");
  const on = st.host.querySelector<HTMLElement>(`.q-tab[data-sub="${st.selectedId}"]`);
  if (!rail || !glide || !on) return;
  glide.style.opacity = "1";
  glide.style.left = `${on.offsetLeft}px`;
  glide.style.top = `${on.offsetTop}px`;
  glide.style.width = `${on.offsetWidth}px`;
  glide.style.height = `${on.offsetHeight}px`;
}

function renderHeroInfo(st: QuotaState) {
  const c = SUBS.find((x) => x.id === st.selectedId) ?? SUBS[0], info = st.host.querySelector<HTMLElement>(".q-info");
  if (!info || !c) return;
  const a = ai(c.id), w = tightest(c.m), bad = low(c) || c.m.state !== "ready";
  const now = c.m.state !== "ready" ? noReading(c.m) : dry(c.id) ? [dryWhy(c.id, w && WIN(w)), resetOf(c.id) && recoveryText(resetOf(c.id))].filter(Boolean).join(t("，")) : w ? `${WIN(w)}${w.reset && !w.guess ? `${t("，")}${back(w.reset)}` : ""}${w.guess ? `${t("，")}${t("估算")}` : ""}` : noReading(c.m);
  info.style.setProperty("--who", colorOf(c.id, st.night));
  info.innerHTML = `<div class="q-hero-top"><h2 class="q-hero-name">${esc(a.name)}</h2><span class="q-hero-pct${low(c) ? " low" : ""}">${pctText(c)}</span></div>
    <p class="q-hero-state${bad ? " low" : ""}">${esc(now)}</p>
    <p class="q-hero-sub">${[c.plan, a.fishName].filter(Boolean).map((x) => `<span>${esc(x)}</span>`).join("")}${(c.m.wins ?? []).filter((x) => x !== w).map((o) => `<span>${WIN(o)} <b>${percent(o.left)}%</b></span>`).join("")}</p>`;
}

function updateTotalReadout(st: QuotaState) {
  const idx = st.hoverDay ?? DAYS_N - 1;
  const lbl = st.host.querySelector<HTMLElement>(".q-tot-label");
  const num = st.host.querySelector<HTMLElement>(".q-tot-num");
  if (lbl) lbl.textContent = dayLabel(idx);
  if (num) num.textContent = kilo(DAILY_TOTALS[idx] ?? 0);
  st.host.querySelectorAll<HTMLElement>(".q-tot-col").forEach((el) => {
    const d = Number(el.dataset.day);
    el.classList.toggle("active", st.hoverDay !== null && d === st.hoverDay);
  });
}

function syncThemeColors(st: QuotaState) {
  st.night = S.night;
  st.host.classList.toggle("q-light", !st.night);
  st.paint.setTheme(st.night ? "dark" : "light");
  st.host.querySelectorAll<HTMLElement>("[data-color-ai]").forEach((el) => {
    el.style.setProperty("--who", colorOf(el.dataset.colorAi!, st.night));
  });
  const info = st.host.querySelector<HTMLElement>(".q-info");
  const c = SUBS.find((x) => x.id === st.selectedId) ?? SUBS[0];
  if (info && c) info.style.setProperty("--who", colorOf(c.id, st.night));
  for (const act of st.actors) {
    const sw = st.pool.get(act.key);
    if (!sw) continue;
    const prev = st.paint.looks.get(sw.id);
    st.paint.looks.set(sw.id, makeLook(act.aiId, act.pct, st.night, prev?.alpha ?? 1));
  }
}

function spawnShark(st: QuotaState, c: Channel, animate: boolean) {
  const pct = c.left;
  const L = sharkLength(st.w, st.h);
  const pos = restPos(st.w, st.h, L);
  const calm = st.reduced.matches;

  if (!animate || calm) {
    for (const old of st.actors) {
      const sw = st.pool.get(old.key);
      if (sw) st.paint.looks.delete(sw.id);
      st.pool.remove(old.key);
    }
    st.actors = [];
    const key = `q#${++st.seq}`;
    const sw = st.pool.add(key, ai(c.id).kind, L, pos.x, pos.y);
    sw.settled = 1;
    sw.duty = { do: "hold", x: pos.x, y: pos.y, still: pct === 0 };
    st.paint.looks.set(sw.id, makeLook(c.id, pct, st.night, 1));
    st.actors.push({ key, aiId: c.id, pct, mode: "idle", t: 0, dur: 0, fromX: pos.x, toX: pos.x });
    return;
  }

  for (const act of st.actors) {
    if (act.mode === "leave") continue;
    const sw = st.pool.get(act.key);
    if (!sw) continue;
    act.mode = "leave";
    act.t = 0;
    act.dur = 0.56;
    act.fromX = sw.nodes[0];
    act.toX = st.w + sw.length + 36;
  }

  const key = `q#${++st.seq}`;
  const startX = -12;
  const sw = st.pool.add(key, ai(c.id).kind, L, startX, pos.y);
  sw.settled = 1;
  sw.duty = { do: "hold", x: pos.x, y: pos.y, still: pct === 0 };
  st.paint.looks.set(sw.id, makeLook(c.id, pct, st.night, 0.05));
  st.actors.push({ key, aiId: c.id, pct, mode: "enter", t: 0, dur: 0.62, fromX: startX, toX: pos.x });
}

function selectSub(st: QuotaState, id: string, animate = true, scrollTab = true) {
  const c = SUBS.find((x) => x.id === id);
  if (!c) return;
  if (st.selectedId === id && st.actors.length > 0) return;
  st.selectedId = id;
  renderHeroInfo(st);
  st.host.querySelectorAll<HTMLElement>(".q-tab").forEach((el) => {
    const on = el.dataset.sub === id;
    el.classList.toggle("on", on);
    el.setAttribute("aria-selected", String(on));
    el.tabIndex = on ? 0 : -1;
    if (on && scrollTab) {
      el.scrollIntoView({ behavior: st.reduced.matches ? "auto" : "smooth", block: "nearest", inline: "nearest" });
    }
  });
  st.host.querySelectorAll<HTMLElement>(".q-sub-row").forEach((el) => {
    el.classList.toggle("on", el.dataset.sub === id);
    el.setAttribute("aria-pressed", String(el.dataset.sub === id));
  });
  placeGlide(st);
  spawnShark(st, c, animate);
}

function resizeCanvas(st: QuotaState) {
  const w = Math.max(240, st.tank.clientWidth);
  const h = Math.max(140, st.tank.clientHeight);
  if (w === st.w && h === st.h) return;
  st.w = w;
  st.h = h;
  const cell = w < 520 ? 4 : 6;
  st.paint.resize(w, h, Math.min(2, devicePixelRatio), cell);
  const L = sharkLength(w, h);
  const pos = restPos(w, h, L);
  for (const act of st.actors) {
    const sw = st.pool.get(act.key);
    if (!sw) continue;
    sw.length = L;
    sw.want = L;
    if (act.mode === "idle") {
      sw.duty = { do: "hold", x: pos.x, y: pos.y, still: act.pct === 0 };
      moveSharkX(sw, pos.x, pos.y, 0, 2);
      sw.settled = 1;
    } else if (act.mode === "enter") {
      act.toX = pos.x;
      sw.duty = { do: "hold", x: pos.x, y: pos.y, still: act.pct === 0 };
    } else {
      act.toX = w + L + 36;
    }
  }
  placeGlide(st);
}

function buildMarkup(night: boolean, selectedId: string) {
  const icon = (id: string, n: number) => `<img class="logo" data-ai="${ai(id) && esc(A.members.find((m) => m.id === id)?.base ?? id)}" src="${esc(ai(id).icon)}" width="${n}" height="${n}" alt="">`;
  const tabs = SUBS.map((c) => { const on = c.id === selectedId; return `<button type="button" role="tab" tabindex="${on ? 0 : -1}" class="q-tab${on ? " on" : ""}" data-sub="${c.id}" aria-selected="${on}">${icon(c.id, 16)}<span class="q-sw-name">${esc(ai(c.id).name)}</span><span class="q-sw-pct${low(c) ? " low" : ""}">${pctText(c)}</span></button>`; }).join("");
  const rows = SUBS.map((c) => {
    const wins = (c.m.wins ?? []).map((w) => `<div class="q-win"><span class="q-win-name">${WIN(w)}</span><div class="q-meter${w.left < 20 ? " low" : ""}" aria-hidden="true"><i style="width:${w.left}%"></i></div><span class="q-win-pct${w.left < 20 ? " low" : ""}">${percent(w.left)}%</span><span class="q-win-reset${w.left < 5 ? " low" : ""}">${w.guess ? t("估算") : w.reset ? esc(back(w.reset)) : "—"}</span></div>`).join("");
    return `<div class="q-account"><button type="button" aria-pressed="${c.id === selectedId}" class="q-sub-row${c.id === selectedId ? " on" : ""}" data-sub="${c.id}" data-color-ai="${c.id}" style="--who:${colorOf(c.id, night)}"><span class="q-who">${icon(c.id, 20)}<span class="q-who-text"><span class="q-who-name">${esc(ai(c.id).name)}</span><span class="q-who-plan">${esc(c.plan)}</span></span></span><span class="q-wins">${wins || `<span class="q-win-name q-none">${esc(noReading(c.m))}</span>`}</span>${sparkHtml(c)}</button>${refreshInfo(c.m)}</div>`;
  }).join("");
  const bills = APIS.map((c) => {
    const w = tightest(c.m);
    const x = c.m.money, few = x?.left !== undefined && x.left < 5;
    return `<div class="q-account"><div class="q-api-row" data-color-ai="${c.id}" style="--who:${colorOf(c.id, night)}"><div class="q-who">${icon(c.id, 20)}<div class="q-who-text"><span class="q-who-name">${esc(c.m.name)}</span><span class="q-who-plan">${esc(modelsOf(c.id).slice(0, 2).map((m) => nameOfModel(c.id, m)).join(t("、")))}</span></div></div><div class="q-api-bal">${few ? `<span class="q-api-warn">${t("余额偏低")}</span>` : ""}<span class="q-api-num${few ? " low" : ""}">${x ? esc(money(x)) : w ? percent(w.left) + "%" + (w.guess ? " · " + t("估算") : "") : `<span class="q-api-mlabel q-none">${esc(noReading(c.m))}</span>`}</span></div><div class="q-api-month">${down(c.id) ? `<span class="q-api-mlabel">${esc(whyDown(c.id))}</span>` : `<span class="q-api-mlabel">${t("近 14 天用量")}</span>${kilo(c.days.reduce((a, b) => a + b, 0))} token`}</div>${sparkHtml(c)}</div>${refreshInfo(c.m)}</div>`;
  }).join("");
  const sec = (cls: string, name: string, n: number, cols: string, body: string) => `<section class="q-sec ${cls}" aria-label="${name}"><div class="q-sec-head"><h2>${name}<span>${n}</span></h2>${cols}<span class="q-col-r">${t("近 14 天")}</span></div><div class="q-list">${body}</div></section>`;
  return `<div class="q-wrap">${pageHead(S.side, t("额度"), t("所有项目共用，{a} 个订阅、{b} 个 API", { a: SUBS.length, b: APIS.length }), `<button type="button" class="btn" data-refresh="">${allStatus()}</button><div class="q-total" aria-label="${t("今日与近 14 天用量")}"><div class="q-tot-meta"><span class="q-tot-label">${t("今天")}</span><span class="q-tot-val"><span class="q-tot-num">${kilo(DAILY_TOTALS.at(-1) ?? 0)}</span><span class="q-tot-unit">token</span></span></div><div class="q-tot-bars" role="group" aria-label="${t("近 14 天每日合计")}">${totalBarsHtml()}</div></div>`)}
    <section class="q-stage" aria-label="${t("当前订阅概览")}"><div class="q-info"></div><div class="q-tank" aria-hidden="true"><canvas></canvas></div></section>
    <div class="q-rail"><div class="q-rail-in" role="tablist" aria-label="${t("切换订阅")}"><i class="q-glide" aria-hidden="true"></i>${tabs}</div></div>
    ${SUBS.length ? sec("q-sec-sub", t("订阅"), SUBS.length, `<span>${t("剩余额度和恢复时间")}</span>`, rows) : `<div class="q-none"><button type="button" class="btn" data-act="page" data-id="settings" data-quota-settings="subscriptions">${t("登录订阅")}</button></div>`}
    ${APIS.length ? sec("q-sec-api", "API", APIS.length, `<span class="q-col-r">${t("余额")}</span><span class="q-col-r">${t("用量")}</span>`, bills) : `<div class="q-none"><button type="button" class="btn" data-act="page" data-id="settings" data-quota-settings="api">${t("添加 API")}</button></div>`}</div>`;
}

/** 数字变了才重画，选着的那家不变。 */
export function redrawQuota(): void {
  if (!state) return;
  const { host, selectedId } = state, top = host.scrollTop;
  const focus = host.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.refresh : undefined;
  if (stamp() !== seen) openQuota(host, selectedId);
  else {
    if (statusStamp() === seenStatus) return;
    // 只变了时间或刷新状态时，不重建画布，也不中断正在切换的订阅。
    seenStatus = statusStamp();
    host.querySelector<HTMLButtonElement>('[data-refresh=""]')!.textContent = allStatus();
    for (const c of [...SUBS, ...APIS]) {
      const m = A.members.find(m => m.id === c.id);
      if (!m) continue;
      c.m = m;
      const row = host.querySelector(`[data-refresh="${CSS.escape(c.id)}"]`)?.closest(".q-refresh");
      if (!row) continue;
      const empty = row.previousElementSibling?.querySelector(".q-none");
      if (empty) empty.textContent = noReading(m);
      row.outerHTML = refreshInfo(m);
    }
    renderHeroInfo(state);
  }
  host.scrollTop = top;
  if (focus !== undefined) host.querySelector<HTMLButtonElement>(`[data-refresh="${CSS.escape(focus)}"]`)?.focus({ preventScroll: true });
}
export function openQuota(host: HTMLElement, keep = ""): void {
  closeQuota(); gather(); seen = stamp(); seenStatus = statusStamp();
  const initialId = (SUBS.find((c) => c.id === keep) ?? SUBS.find((c) => c.left !== null && !down(c.id)) ?? SUBS[0])?.id ?? "";
  host.classList.toggle("q-light", !S.night);
  host.innerHTML = buildMarkup(S.night, initialId);

  const tank = host.querySelector<HTMLElement>(".q-tank")!;
  const canvas = tank.querySelector("canvas")!;
  const pool = new Pool();
  const paint = new AsciiRenderer(canvas); soak(paint);
  paint.setFontFamily('"SF Mono", ui-monospace, Menlo, monospace');
  paint.setTheme(S.night ? "dark" : "light");

  const reduced = matchMedia("(prefers-reduced-motion: reduce)");

  const onKey = (e: KeyboardEvent) => {
    if (!state || e.metaKey || e.ctrlKey || e.altKey) return;
    const t = e.target as HTMLElement | null;
    if (!t?.closest(".q-tab") || e.isComposing || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
    const idx = SUBS.findIndex((x) => x.id === state!.selectedId);
    if (idx < 0) return;
    e.preventDefault();
    const next = SUBS[e.key === "Home" ? 0 : e.key === "End" ? SUBS.length - 1 : (idx + (e.key === "ArrowRight" ? 1 : SUBS.length - 1)) % SUBS.length];
    selectSub(state, next.id, true, true);
    host.querySelector<HTMLElement>(".q-tab.on")?.focus({ preventScroll: true });
  };

  const rail = host.querySelector<HTMLElement>(".q-rail")!;
  const updateEdge = () => rail.classList.toggle("more", rail.scrollWidth - rail.clientWidth - rail.scrollLeft > 1);
  rail.addEventListener("scroll", updateEdge);
  const ro = new ResizeObserver(() => {
    updateEdge();
    if (state) resizeCanvas(state);
  });

  const onClick = (e: MouseEvent) => {
    const el = e.target as HTMLElement;
    const web = el.closest<HTMLElement>("[data-quota-web]")?.dataset.quotaWeb;
    if (isSite(web)) { shell?.web?.(web); return; }
    const refresh = el.closest<HTMLButtonElement>("[data-refresh]");
    if (refresh) {
      const id = refresh.dataset.refresh;
      if (refresh.dataset.request) return;
      refresh.dataset.request = "pending";
      refresh.setAttribute("aria-busy","true");
      const label = refresh.textContent;
      refresh.textContent = A.members.some(m => (!id || m.id === id) && m.refreshing) ? (id ? t("已排队再查一次") : t("排队中")) : t("正在刷新");
      void call("member.check", id ? { id } : {}).then(() => {
        // 极快的检查可能在推送前结束，未登录时也没有新读数会触发重绘。
        setTimeout(() => {
          if (!refresh.isConnected) return;
          const m = A.members.find(m => m.id === id);
          delete refresh.dataset.request;
          refresh.setAttribute("aria-busy",String(!!m?.refreshing));
          refresh.textContent = m ? status(m) : allStatus();
        }, 600);
      }, e => { delete refresh.dataset.request; refresh.removeAttribute("aria-busy"); refresh.textContent = label; say(e); });
      return;
    }
    const target = (e.target as HTMLElement).closest<HTMLElement>("[data-quota-settings]")?.dataset.quotaSettings as "subscriptions" | "api" | undefined;
    if (target) focusSettingsTarget(target);
    if (!state) return;
    const btn = (e.target as HTMLElement).closest<HTMLElement>("[data-sub]");
    if (btn?.dataset.sub) selectSub(state, btn.dataset.sub, true, true);
  };

  const st: QuotaState = (state = {
    host,
    tank,
    canvas,
    pool,
    paint,
    ro,
    reduced,
    night: S.night,
    w: 0,
    h: 0,
    selectedId: initialId,
    hoverDay: null,
    seq: 0,
    actors: [],
    onKey,
    onClick,
  });

  host.addEventListener("click", onClick);

  const totBars = host.querySelector<HTMLElement>(".q-tot-bars")!;
  totBars.addEventListener("pointerover", (e) => {
    if (!state) return;
    const col = (e.target as HTMLElement).closest<HTMLElement>("[data-day]");
    if (!col) return;
    state.hoverDay = Number(col.dataset.day);
    updateTotalReadout(state);
  });
  totBars.addEventListener("pointerleave", () => {
    if (!state) return;
    state.hoverDay = null;
    updateTotalReadout(state);
  });
  totBars.addEventListener("focusin", (e) => {
    if (!state) return;
    const col = (e.target as HTMLElement).closest<HTMLElement>("[data-day]");
    if (!col) return;
    state.hoverDay = Number(col.dataset.day);
    updateTotalReadout(state);
  });
  totBars.addEventListener("focusout", () => {
    if (!state) return;
    state.hoverDay = null;
    updateTotalReadout(state);
  });

  addEventListener("keydown", onKey);
  ro.observe(rail);
  ro.observe(rail.firstElementChild!);
  ro.observe(tank);
  ro.observe(host);

  resizeCanvas(st);
  renderHeroInfo(st);
  const first = SUBS.find((c) => c.id === initialId);
  if (first) spawnShark(st, first, false);
  requestAnimationFrame(() => state && placeGlide(state));
}

export function closeQuota(): void {
  if (!state) return;
  removeEventListener("keydown", state.onKey);
  state.host.removeEventListener("click", state.onClick);
  state.ro.disconnect();
  state.host.innerHTML = "";
  state.host.classList.remove("q-light");
  state = null;
}

export function stepQuota(dt: number): void {
  const st = state;
  if (!st || st.w <= 0) return;

  if (st.night !== S.night) syncThemeColors(st);

  const clampedDt = Math.min(0.06, dt || 0.016);
  const y = st.h * 0.5;
  const calm = st.reduced.matches;

  let hasIdle = false;
  const keep: Actor[] = [];
  for (const act of st.actors) {
    const sw = st.pool.get(act.key);
    if (!sw) continue;
    const look = st.paint.looks.get(sw.id);

    if (act.mode === "leave") {
      act.t += clampedDt;
      const p = Math.min(1, act.t / act.dur);
      if (p >= 1 || calm) {
        st.paint.looks.delete(sw.id);
        st.pool.remove(act.key);
        continue;
      }
      const x = act.fromX + (act.toX - act.fromX) * easeOutSwim(p);
      moveSharkX(sw, x, y, clampedDt, 6.2);
      if (look) look.alpha = Math.max(0, 1 - Math.max(0, (p - 0.4) / 0.6));
      keep.push(act);
    } else if (act.mode === "enter") {
      act.t += clampedDt;
      const p = Math.min(1, act.t / act.dur);
      const x = act.fromX + (act.toX - act.fromX) * easeSilk(p);
      moveSharkX(sw, x, y, clampedDt, 5.2 - p * 2.8);
      if (look) look.alpha = Math.min(1, p / 0.24);
      if (p >= 1) {
        act.mode = "idle";
        sw.settled = 1;
        sw.duty = { do: "hold", x: act.toX, y, still: act.pct === 0 };
        if (look) look.alpha = 1;
        hasIdle = true;
      }
      keep.push(act);
    } else {
      hasIdle = true;
      keep.push(act);
    }
  }
  st.actors = keep;

  if (hasIdle) {
    const idleSharks = st.actors
      .filter((a) => a.mode === "idle")
      .map((a) => st.pool.get(a.key))
      .filter((s): s is Swimmer => !!s);
    const allSharks = st.pool.sharks;
    st.pool.sharks = idleSharks;
    const steps = Math.max(1, Math.ceil(clampedDt * 90));
    const subDt = clampedDt / steps;
    for (let i = 0; i < steps; i++) st.pool.step(subDt);
    st.pool.sharks = allSharks;
  } else {
    st.pool.time += clampedDt;
  }

  st.paint.render(st.pool as unknown as World, clampedDt);
}
