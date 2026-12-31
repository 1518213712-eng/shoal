// 设置：谁能来干活（订阅、API、自建 agent），哪些地方动手不再问，怎么省 token，外观和语言。
import { workerEffort, type WorkerEffort, type Member, type Setup } from "../../product/contract";
import { t } from "../../product/i18n";
import { REACH } from "../../shared/reach";
import { isSite } from "../../shared/web";
import { A, call, rev, shell } from "./live";
import { recoveryText, agents, ago, ai, apis, baseOf, day, down, dry, dryWhy, effortsOf, modelsOf, moment, money, nameOfModel, percent, errorText, say, subs, until, vendorLook, WIN, whyDown } from "./data";
import { closePop, openWith, popOpen } from "./pop";
import { EFFORT, S, themeMode } from "./state";
import { esc, ic, logo, pageHead, rewrite, seg, toggle } from "./bits";
import { headSrc } from "./person";
import { hueOf, isWater, tintOf, WATER_NAMES, WATERS, type Water } from "../../shared/waters";
import { peekWater } from "./tint";
import { pickWater } from "./water";
import { redraw } from "./act";
import "./settings.css";

/** 开屏动画放不放，只记在这台电脑上；opening.ts 读同一个键。 */
const openingOn = () => { try { return localStorage.getItem("shark-opening") !== "off"; } catch { return true; } };
/** 一小块水样：上面是光，下面是水，两个颜色都看得见。跟着时间走的那块，四个时段各占一条。 */
export const waterChip = (w: Water) => `<i class="water-chip" aria-hidden="true">${(w === "tide" ? (["dawn", "reef", "ember", "abyss"] as const) : [w]).map((h) => { const c = tintOf(h, S.night); return `<i style="--mid:${c.mid};--lit:${c.lit};--deep:${c.deep}"></i>`; }).join("")}</i>`;

let importing = false;
let revokeError: { message: string; trusts: typeof A.trusts } | undefined;
type ApiMember = Member & { hasMgmt?: boolean; mgmtFailure?: { n: number; text: string } };
let management = "", validating = "", previousFailure = 0;
let host: HTMLElement | null = null, toast = (_: string, _u?: () => void) => {};
let reopenWelcome = () => {};
export function setWelcomeOpener(fn: () => void) { reopenWelcome = fn; }
export function setupTool(who: string, step: "install" | "login") { void call("tool.setup", { who, form: "cli", step }).catch(say); }
export function loginTool(who: string) { void call("tool.setup", { who, form: "cli", step: "login" }).catch(() => { void call("member.login", { id: who }).catch(say); }); }
type RouteSnapshot = {
  project: typeof S.project; who: typeof S.who; solo: typeof S.solo; to: typeof S.to; mode: typeof S.mode;
  draft: typeof S.draft; next: typeof S.next; own: typeof S.own; picks: typeof S.picks;
};
let routeSnapshot: RouteSnapshot | null = null;

/** 设置页不改变当前草稿，离开时恢复整条路由，避免把空草稿落回项目默认总控。 */
const copyRoute = (): RouteSnapshot => ({
  project: S.project, who: S.who, solo: S.solo, to: S.to, mode: S.mode,
  draft: S.draft && {
    ...S.draft,
    lanes: S.draft.lanes?.map((l) => ({ ...l, team: l.team.map((x) => ({ ...x })), spare: l.spare.map((x) => ({ ...x })) })),
  },
  next: S.next && { ...S.next, pick: { ...S.next.pick } },
  own: S.own && { ...S.own, pick: { ...S.own.pick } },
  picks: Object.fromEntries(Object.entries(S.picks).map(([id, pick]) => [id, { ...pick }])),
});
/** 要赶在去别处之前还：等淡出完再还，会盖掉刚点进去的那段对话的收件人。 */
export const restoreRoute = () => {
  const r = routeSnapshot; if (!r) return;
  routeSnapshot = null;
  if (S.project !== r.project) return;
  Object.assign(S, { who: r.who, solo: r.solo, to: r.to, mode: r.mode, draft: r.draft, next: r.next, own: r.own, picks: r.picks });
  redraw();
};
/** open：哪一块的表单摊开着。sure：正在问要不要断开哪一个。edit：在改哪个自建 agent。 */
let open = "", vendor = "custom", sure = "", edit = "", sending = false, apiError = "", flashApi = "";
let of = "claude", model = "", effort: WorkerEffort = "medium";
let section: SettingsSection = "account", missingOpen = false;
const expandedSubs = new Set<string>();
const SECTIONS = ["account", "api", "agent", "token", "appearance"] as const;
type SettingsSection = (typeof SECTIONS)[number];
const validSection = (value: string): value is SettingsSection => (SECTIONS as readonly string[]).includes(value);
const sectionFor = (value: string): SettingsSection => value === "subscriptions" ? "account" : validSection(value) ? value : "account";
/** 点了登录、还没等到结果的。 */
const busy = new Map<string, number>();

const installed = (id: string) => subs().some((m) => m.id === id && m.cli?.has);
const setup = (who: string, form: Setup["form"]) => A.setups?.find((x) => x.who === who && x.form === form);
const action = (act: string, id: string, label: string, disabled = false) => `<button type="button" data-set="${act}" data-id="${esc(id)}"${disabled ? " disabled" : ""}>${esc(label)}</button>`;
const toolCell = (m: Member, form: Setup["form"]) => {
  const tool = m[form]; if (!tool) return `<span class="dash">—</span>`;
  const cli = form === "cli", run = setup(m.id, form), active = run?.state === "run";
  const v = active ? run.note ?? "" : tool.has ? tool.version || t("已安装") : t("未安装");
  const buttons = active
    ? `${run.url ? action("key", run.url, t("打开登录页")) : ""}${run.code ? `<code>${esc(run.code)}</code>` : ""}${action(cli ? "stop" : "stopApp", m.id, t("停止"))}`
    : !tool.has ? action(cli ? "install" : "desktop", m.id, t("安装"))
    : !cli ? action("launch", m.id, t("打开"))
    : tool.bundled ? `<small>${t("随桌面应用更新")}</small>`
    : tool.latest !== undefined && Date.now() - tool.latest < 24 * 60 * MIN ? `<small>${t("已是最新")}</small>`
    : action("update", m.id, t("检查更新"));
  const hint = !cli && m.id === "grok" ? ` title="${esc(t("Grok Build 桌面应用（原 Cursor）"))}"` : "";
  return `<span class="toolcell"${hint}><span class="ver">${esc(v)}</span>${buttons}</span>`;
};
// 后台会重复推送同一条结果，成员状态变过后不再展示它。
const results = new Map<string, { at: number; status: string; hidden: boolean }>();
const resultNote = (m: Member, form: Setup["form"]) => {
  const x = setup(m.id, form), key = m.id + form;
  if (!x || x.state === "run" || !x.note) return "";
  const status = JSON.stringify([m.state, m.cli, m.app]);
  let last = results.get(key);
  if (last?.at !== x.at) { last = { at: x.at, status, hidden: false }; results.set(key, last); }
  if (last.status !== status) last.hidden = true;
  return last.hidden ? "" : `<small class="${x.state === "fail" ? "amber" : ""}">${esc(x.note)}</small>`;
};
const runnerMenu = (m: Member) => {
  if (m.tool || !m.harnesses?.length || !m.harness) return "";
  const list = [...new Set([m.harness, ...m.harnesses])];
  return choose("runner-" + m.id, list.map((id) => [id, t("在 {name} 中运行", { name: ai(id).name }), !installed(id)]), m.harness, m.id);
};

const row = (id: string, name: string, meta: string, right: string) => `<div class="mem api${flashApi === id ? " flash" : ""}">${logo(id, 24)}<span><b>${esc(name)}</b>${meta}</span><div class="qc">${right}</div>${cut(id)}</div>`;
/** API 是「断开」（密钥跟着删），自建 agent 是「删除」：两回事，话要分开说。 */
const own = (id: string) => A.members.find((m) => m.id === id)?.kind === "agent";
const cut = (id: string) => `<button type="button" class="ib" data-set="cut" data-id="${id}" aria-label="${esc(own(id) ? t("删除 {name}", { name: ai(id).name }) : t("断开 {name}", { name: ai(id).name }))}" title="${own(id) ? t("删除 {name}", { name: ai(id).name }) : t("断开 {name}", { name: ai(id).name })}">${ic("close")}</button>`;
/** 断开就找不回来了（密钥不留底），所以当场再问一句。 */
const asking = (id: string, text: string) => `<div class="mem sure">${logo(id, 24)}<span class="wide">${esc(text)}</span><button type="button" class="btn ink" data-set="drop" data-id="${id}">${own(id) ? t("删除") : t("断开")}</button><button type="button" class="btn" data-set="cut" data-id="">${t("保留")}</button></div>`;
const more = (k: string, name: string) => `<button type="button" class="btn" data-set="open" data-id="${k}" aria-expanded="${open === k}">${open === k ? t("收起") : name}</button>`;
const chip = (id: string, on: string, act: string, look: { id?: string; icon: string }, name: string) => `<button type="button" role="radio" aria-checked="${id === on}" data-set="${act}" data-id="${esc(id)}"><img class="logo" data-ai="${look.id ?? ""}" src="${esc(look.icon)}" width="18" height="18" alt="">${esc(name)}</button>`;
const choose = (id: string, list: [string, string, boolean?][], on: string, api = "") => {
  const name = list.find(([v]) => v === on)?.[1] ?? "";
  return `<button type="button" class="picklist" id="${esc(id)}" data-id="${esc(api)}" aria-haspopup="listbox" aria-expanded="false"${api ? ` aria-label="${esc(t("在哪个命令行中运行") + " " + name)}"` : ""}${list.length ? "" : " disabled"}><span>${esc(name)}</span>${ic("down")}</button><template><ul role="listbox">${list.map(([v, n, disabled]) => `<li role="presentation"><button type="button" role="option" aria-selected="${v === on}" class="${v === on ? "on" : ""}" value="${esc(v)}"${disabled ? " disabled" : ""}><span>${esc(n)}</span>${v === on ? ic("check") : ""}</button></li>`).join("")}</ul></template>`;
};
function pick(b: HTMLElement) {
  const same = popOpen(b); closePop(); if (same) return;
  openWith(b, "", b.nextElementSibling!.innerHTML);
  b.setAttribute("aria-expanded", "true");
  const pop = document.querySelector<HTMLElement>("#pop")!;
  pop.setAttribute("role", "presentation");
  const list = pop.querySelector<HTMLElement>("ul")!;
  list.setAttribute("aria-label", b.getAttribute("aria-label") || b.textContent || "");
  (list.querySelector<HTMLElement>(".on:enabled") ?? list.querySelector<HTMLElement>("button:enabled"))?.focus();
  list.onclick = (e) => {
    const item = (e.target as HTMLElement).closest<HTMLButtonElement>("button:enabled"); if (!item) return;
    closePop(true);
    if (b.id === "agmodel") model = item.value;
    else if (b.id === "ageffort") effort = workerEffort(item.value) ? item.value : "medium";
    else {
      const m = apis().find((a) => a.id === b.dataset.id), next = m?.harnesses?.find((id) => id === item.value);
      if (m && next && installed(next) && next !== m.harness) void call("api.set", { id: m.id, harness: next }).catch(say);
      return;
    }
    redrawSettings();
  };
}
const ORDER = ["2h", "5h", "day", "week", "month"];
/** 读官网额度的站点：订阅就是它自己的 id，API 按它走的是哪家。 */
const siteOf = (m: Member) => {
  if (m.quotaSite) return m.quotaSite;
  const k = m.kind === "sub" ? m.id : ({ claude: "anthropic", anthropic: "anthropic", codex: "openai", openai: "openai", gemini: "google", google: "google", grok: "xai" } as Record<string, string>)[m.base] ?? m.base;
  return isSite(k) ? k : "";
};
const link = (act: string, id: string, label: string) => `<button type="button" class="lk" data-set="${act}" data-id="${esc(id)}">${esc(label)}</button>`;
/** 额度那一格：有窗口写剩余百分比，有余额写金额，都没有就写为什么、去哪儿看。 */
const quotaCell = (m: Member) => {
  const wins = [...(m.wins ?? [])].sort((a, b) => ORDER.indexOf(a.name) - ORDER.indexOf(b.name)).slice(0, 3), q = m.quota, site = siteOf(m);
  if (m.kind === "sub" && q?.none) return `<i class="quota" title="${t("已登录，但该账号未开通编程套餐，无可用额度")}"><small>${t("未开通套餐")}</small></i>`;
  const lines: string[] = [], notes: string[] = [], hasMoney = m.money?.left !== undefined;
  let numbers = false, recover = false;
  if (wins.length) {
    numbers = true;
    lines.push(`<span class="qline">${wins.map((w) => `<span class="qw">${esc(WIN(w))} <em class="${w.left < 10 ? "amber" : ""}">${percent(w.left)}%</em></span>`).join("")}</span>`);
    const zero = wins.find((w) => w.left <= 0 && w.reset);
    if (zero) { recover = true; notes.push(`<small>${esc(recoveryText(until(zero.reset!)))}</small>`); }
  }
  if (hasMoney) {
    numbers = true;
    lines.push(`<span class="qline"><span class="qw">${wins.length ? `${esc(t("余额"))} ` : ""}<em>${esc(money(m.money!))}</em></span></span>`);
    if (!wins.length) notes.push(`<small>${t("余额")}</small>`);
  }
  if (!numbers) {
    if (q?.none) notes.push(`<small>${t("不提供余额")}</small>`);
    else if (q?.need && site) {
      if (shell?.web) lines.push(link("web", site, t("登录官网读取"))); else notes.push(`<small>${t("请在电脑端群游中登录官网读取")}</small>`);
      if (q.page) notes.push(`<small>${link("key", q.page, t("在官网查看"))}</small>`);
    }
    else if (q?.page) lines.push(link("key", q.page, t("在官网查看")));
    else lines.push(`<span class="qline"><span class="qw">${m.kind === "sub" ? t("官方未提供") : m.tool ? "" : "—"}</span></span>`);
  }
  if (q?.at !== undefined) notes.push(`<small>${esc(t("{at}读取", { at: moment(q.at) }))}${q.via === "web" && shell?.web && site ? ` ${link("web", site, t("重新读取"))}` : ""}</small>`);
  if (m.refreshError) notes.push(`<small class="amber">${esc(t("{at} 刷新未完成，{why}", { at: moment(m.refreshError.at), why: m.refreshError.why }))}</small>`);
  const back = whyDown(m.id), why = numbers && !recover && down(m.id) && m.state === "ready" ? [...new Set([dry(m.id) ? dryWhy(m.id) : "", back])].filter(Boolean).join(t("，")) : "";
  if (why) notes.unshift(`<small class="amber">${esc(why)}</small>`);
  const tip = wins.filter((w) => w.reset).map((w) => WIN(w) + t("：") + recoveryText(until(w.reset!))).join("\n");
  return `<i class="quota"${tip ? ` title="${esc(tip)}"` : ""}>${lines.join("")}${notes.join("")}</i>`;
};
/** 额度，或者为什么用不了。最后一格放按钮。 */
const gauge = (m: Member, end = "") => {
  const cell = (i: string, btn = "") => `${i ? `<i>${i}</i>` : ""}${btn || end ? `<span class="end">${btn}${end}</span>` : ""}`;
  if (busy.has(m.id)) return cell(`<small>${t("请在浏览器中确认授权")}</small>`, `<button type="button" class="btn" disabled>${t("登录中")}</button>`);
  if (m.state === "login") return cell("", `<button type="button" class="btn ink" data-set="login" data-id="${m.id}">${t("登录")}</button>`);
  if (m.state === "checking" && !m.refreshError && !m.quota?.at) return cell(`<small>${t("正在检查")}</small>`);
  if (m.state === "off") return cell(`<small class="amber" title="${esc(t(m.why ?? ""))}">${esc(m.why ? t(m.why) : t("无法连接"))}</small>`, `<button type="button" class="btn" data-set="check" data-id="${esc(m.id)}">${m.refreshing ? t("正在刷新") : t("重试")}</button>`);
  const cut = quotaCell(m) + link("check", m.id, m.queued ? t("已排队再查一次") : m.refreshing ? t("正在刷新") : t("刷新额度"));
  return `${cut}${end ? `<span class="end">${end}</span>` : ""}`;
};

function apiRow(m: ApiMember) {
  if (sure === m.id) return asking(m.id, t("确认断开 {name}？密钥将从本机删除，它没做完的任务会停下", { name: m.name }));
  // 连不上时，原因可能很长，写在名字下面那一列；右边只留按钮
  const off = m.state === "off" && !busy.has(m.id);
  let right = off ? `<button type="button" class="btn" data-set="check" data-id="${esc(m.id)}">${m.refreshing ? t("正在刷新") : t("重试")}</button>` : gauge(m), form = "";
  // 只有 xAI 预设会带这个标记，自填地址即使图标也是 Grok 也不能填管理密钥。
  if (m.hasMgmt) {
    right += `<small>${t("已用管理密钥读取")} ${link("unmanage", m.id, t("移除管理密钥"))}</small>`;
  } else if (m.hasMgmt === false) {
    if (management !== m.id) right += link("manage", m.id, t("填管理密钥读余额"));
    else form = `<div class="fold on"><form data-form="management" data-id="${esc(m.id)}">
      <label for="mgmt">${t("在 xAI 控制台的 Management keys 里新建一把，只用来读余额")} ${link("key", "https://console.x.ai/team/default/management-keys", t("获取管理密钥"))}</label>
      <input id="mgmt" type="password" autocomplete="off" spellcheck="false" required${validating ? " disabled" : ""}>
      <button class="btn ink" type="submit"${validating ? " disabled" : ""}>${validating ? t("正在验证密钥") : t("验证并保存")}</button>
      <button type="button" class="lk" data-set="manage"${validating ? " disabled" : ""}>${t("取消")}</button>
    </form></div>`;
  }
  const note = (text: string, tone = "") => `<small class="api-note${tone}" title="${esc(text)}">${esc(text)}</small>`;
  const meta = m.tool ? note(m.note ?? t("出图工具")) : `<span class="api-meta"><small>${esc(m.plan && m.plan !== m.name ? m.plan : t("按量计费"))}</small>${runnerMenu(m)}</span>`;
  return row(m.id, m.name, meta + (off ? note(m.why ? t(m.why) : t("无法连接"), " amber") : ""), right) + form;
}

const MIN = 60000;
/** 对话同步：每一家一个，自动就是别处新开、接着说的对话自己进来，手动是点了刷新才对齐一次。额度不走这里，一直实时读取。 */
const syncCtl = (m: Member) => {
  const head = `<em class="nm">${t("对话同步")}</em>`;
  if (!m.cli?.has || m.state === "login" || m.state === "missing") return `<div class="cl c-syn">${head}<span class="dash">—</span></div>`;
  const mode = A.settings.sync?.[m.id] ?? "auto", x = A.syncs?.find((s) => s.who === m.id), run = x?.state === "run", app = REACH[m.harness]?.app;
  const scope = app === "link" || app === "same" ? t("对话同步范围：命令行、桌面应用、群游") : app === "none" ? t("对话同步范围：命令行、群游。该厂商的桌面应用不读取命令行的对话") : t("对话同步范围：命令行、群游");
  const news = x?.state === "ok" && Date.now() - x.at < 10 * MIN ? [x.made && x.made > 0 ? t("新建 {n} 个项目", { n: x.made }) : "", x.got ? t("接入 {n} 段", { n: x.got }) : "", x.grew ? t("更新 {n} 段", { n: x.grew }) : ""].filter(Boolean) : [];
  // Claude 桌面端只在窗口加载时读记录：没有辅助功能权限，群游就没法替用户刷新它
  const noReload = m.harness === "claude" && mode === "auto" && x?.reload === false;
  const status = noReload ? `<small class="sync-st amber">${esc(t("Claude 桌面端无法自动刷新：请先在连接页点击“前往开启”，再到系统设置 > 隐私与安全性 > 辅助功能允许 Shoal（群游）。列表没有群游时，点“+”添加后重试"))}</small>` : news.length ? `<small class="sync-st">${esc(news.join(t("、")))}</small>` : x?.state === "fail" ? `<small class="sync-st amber">${esc(x.note || t("同步未完成"))}</small>` : "";
  const tip = t("立即同步对话") + (x?.state === "ok" ? t("，上次同步：{at}", { at: ago(x.at) }) : "");
  return `<div class="cl c-syn" title="${esc(scope)}">${head}<span class="syn" data-mode="${mode}">${seg([[t("自动"), mode === "auto", `data-set="sync" data-id="${m.id}:auto"`], [t("手动"), mode === "manual", `data-set="sync" data-id="${m.id}:manual"`]])}<button type="button" class="ib${run ? " spinning" : ""}" data-set="syncnow" data-id="${m.id}" aria-label="${esc(t("立即同步对话"))}" title="${esc(tip)}"${run ? " disabled" : ""}>${ic("refresh")}</button></span>${status}</div>`;
};

const missing = (m: Member) => m.cli ? !m.cli.has : m.state === "missing";
const tcell = (m: Member, form: Setup["form"], label: string) => `<div class="cl"><em class="nm">${label}</em>${toolCell(m, form)}</div>`;
const subscriptionStatus = (m: Member) => {
  if (busy.has(m.id)) return t("正在登录");
  if (m.state === "checking") return !m.refreshing && m.refreshError ? t("刷新未完成") : t("正在检查");
  if (m.state === "login") return t("需要登录");
  if (missing(m)) return t("未安装");
  if (m.state === "off") {
    if (m.refreshError) return t("刷新未完成");
    const reset = (m.wins ?? []).find((w) => w.left <= 0 && w.reset);
    return reset?.reset ? t("等恢复 {at}", { at: until(reset.reset) }) : t("等恢复");
  }
  const spent = m.state === "ready" ? whyDown(m.id) : ""; if (spent) return spent; // 跟分工表、额度页一个说法：剩不到 5% 就先不派
  if ((m.wins ?? []).some((w) => w.left > 0 && w.left < 10)) return t("额度紧张");
  return m.state === "ready" ? t("可用") : t("无法连接");
};
const accountAction = (m: Member) => {
  if (busy.has(m.id)) return `<button type="button" class="btn" disabled>${t("登录中")}</button>`;
  if (m.state === "login") return `<button type="button" class="btn ink" data-set="login" data-id="${esc(m.id)}">${t("登录")}</button>`;
  if (m.state === "off") return `<button type="button" class="btn" data-set="check" data-id="${esc(m.id)}">${m.refreshing ? t("正在刷新") : t("重试")}</button>`;
  if (missing(m) && m.cli) return `<button type="button" class="btn ink" data-set="install" data-id="${esc(m.id)}">${t("安装")}</button>`;
  return "";
};
/** 收起时只说最紧的那条额度，全部的在展开里。 */
const tightest = (m: Member) => {
  const w = [...(m.wins ?? [])].sort((a, b) => a.left - b.left)[0];
  if (w) return `<span class="qmin" style="--v:${Math.max(0, Math.min(100, w.left))}%;--who:${ai(m.id).color}"${w.left < 10 ? ' data-low' : ""}><small>${esc(WIN(w))}</small><i></i><em>${percent(w.left)}%</em></span>`;
  return m.money?.left !== undefined ? `<span class="qmin"><small>${t("余额")}</small><em>${esc(money(m.money))}</em></span>` : "";
};
const tone = (m: Member) => m.state === "login" || m.state === "off" || (m.wins ?? []).some((w) => w.left < 10) ? "warn" : m.state === "ready" ? "ok" : "";
const subscription = (m: Member) => {
  const absent = missing(m);
  const hint = m.cli && absent ? `<small>${t("安装命令行后才能派活")}</small>` : "";
  const notes = !expandedSubs.has(m.id) ? "" : `${hint}${resultNote(m, "cli")}${resultNote(m, "app")}`;
  const expanded = expandedSubs.has(m.id), action = accountAction(m), remove = esc(t("移出 {name}", { name: m.name }));
  return `<article class="account-row${expanded ? " is-open" : ""}"${absent ? ' data-missing="true"' : ""}>
    <div class="account-top"><button type="button" class="account-head" data-set="subtoggle" data-id="${esc(m.id)}" aria-expanded="${expanded}">
      <span class="sub-who">${logo(m.id, 24)}<span><b>${esc(m.name)}</b><small>${esc(m.plan ?? ai(m.id).vendor)}</small></span></span>
      <span class="account-status" data-tone="${tone(m)}">${esc(subscriptionStatus(m))}</span><span class="account-quota">${tightest(m)}</span><span class="account-arrow">${ic("down")}</span>
    </button>${action ? `<span class="account-primary">${action}</span>` : ""}</div>
    <div class="account-details"${expanded ? "" : " inert"}>${expanded ? `<div class="account-tools">${tcell(m, "cli", t("命令行"))}${tcell(m, "app", t("桌面应用"))}${syncCtl(m)}</div>
      <div class="account-more"><span class="account-full-quota">${gauge(m)}</span><button type="button" class="ib" data-set="hide" data-id="${esc(m.id)}" aria-label="${remove}" title="${remove}">${ic("close")}<span class="cut-label">${t("移出")}</span></button></div>${notes ? `<div class="tnote">${notes}</div>` : ""}` : ""}
    </div></article>`;
};
const removed = (id: string) => {
  const face = id === "gemini" ? "antigravity" : id;
  const name = ai(face).name;
  return `<span>${logo(face, 16)}<b>${esc(name)}</b><small>${t("已移出本机订阅列表")}</small><button type="button" class="btn" data-set="restore" data-id="${esc(id)}" aria-label="${esc(t("恢复 {name} 到本机订阅", { name }))}">${t("恢复到列表")}</button></span>`;
};
export function redrawSettings() {
  if (!host) return;
  // 后台重试写入后会再推一份授权列表。
  if (revokeError && revokeError.trusts !== A.trusts) revokeError = undefined;
  if (validating) {
    const member: ApiMember | undefined = apis().find(m => m.id === validating);
    if (!member || member.hasMgmt) management = validating = "";
    else if (member.mgmtFailure && member.mgmtFailure.n !== previousFailure) {
      validating = "";
      say(member.mgmtFailure.text);
    }
  }
  // 登录的结果：要么变成能用了，要么后台说了没成
  for (const [id, n] of busy) if (A.members.find((m) => m.id === id)?.state === "ready" || rev.oops !== n) busy.delete(id);
  const here = subs().filter((m) => !missing(m)), v = A.vendors.find((x) => x.id === vendor) ?? A.vendors[0];
  vendor = v?.id ?? "";
  const town = A.town.filter((x) => !apis().some((m) => m.name === x.name)), bases = [...here.filter((m) => !m.tool && m.state === "ready"), ...apis().filter((m) => !m.tool)];
  if (!bases.some((m) => m.id === of)) of = bases[0]?.id ?? "claude";
  const models = modelsOf(of); if (!models.includes(model)) model = models[0] ?? "";
  const can = effortsOf(of, model)?.filter(workerEffort) ?? []; if (can.length && !can.includes(effort)) effort = can.includes("medium") ? "medium" : can[0]!;
  const s = A.settings;
  const accountMembers = subs().filter((m) => !missing(m)).sort((a, b) => Number(subscriptionStatus(a) === t("可用")) - Number(subscriptionStatus(b) === t("可用")) || a.name.localeCompare(b.name));
  const missingMembers = subs().filter(missing).sort((a, b) => a.name.localeCompare(b.name));
  const sectionNames: Record<SettingsSection, string> = { account: t("账号"), api: t("第三方接口"), agent: t("自建 agent"), token: t("派活与 token"), appearance: s.lang === "en" ? t("外观") : t("外观与语言") };
  const sectionNav = `<nav class="settings-nav" aria-label="${esc(t("设置分类"))}">${SECTIONS.map((id) => `<button type="button" data-set="category" data-id="${id}" aria-current="${section === id ? "location" : "false"}" tabindex="${section === id ? "0" : "-1"}">${esc(sectionNames[id])}</button>`).join("")}</nav>`;
  const active = (id: SettingsSection) => `data-settings-section="${id === "account" ? "subscriptions" : id}" data-settings-category="${id}"`;
  const version = document.querySelector<HTMLMetaElement>('meta[name="shoal-version"]')?.content;
  const build = document.querySelector<HTMLMetaElement>('meta[name="shoal-build"]')?.content;
  // 整页重写会恢复原控件的焦点，先把即将收起区域内的焦点交还给标题。
  const activeControl = document.activeElement;
  if (activeControl && host.contains(activeControl)) {
    const head = activeControl.closest(".account-details")?.parentElement?.querySelector<HTMLElement>(".account-head");
    if (head && !expandedSubs.has(head.dataset.id!)) head.focus({ preventScroll: true });
    if (open !== "agent" && activeControl.closest('[data-form="agent"]')) host.querySelector<HTMLElement>('[data-set="open"][data-id="agent"]')?.focus({ preventScroll: true });
  }
  rewrite(host, `<div class="sheet">${pageHead(S.side, t("设置"), t("管理这台电脑上的账号、派活方式和外观"))}<div class="settings-shell"><div class="settings-categories">${sectionNav}${version ? `<p class="current-build">${t("群游")} <bdi>${esc(version)}</bdi>${build ? ` · ${t("当前构建")} <bdi>${esc(build)}</bdi>` : ""}</p>` : ""}</div><div class="settings-panels">
  <section ${active("account")}><div class="sh"><div><h3>${t("账号")}</h3><p>${t("用这台电脑上已经登录的账号干活，额度按各家自己的规则算")}</p></div><button type="button" class="btn" data-set="check">${A.members.some(m => m.queued) ? t("已排队再查一次") : A.members.some(m => m.refreshing) ? t("正在刷新") : t("重新检查")}</button></div>
    <div class="account-list">${accountMembers.map(subscription).join("")}</div>
    ${missingMembers.length ? `<div class="missing-group"><button type="button" class="missing-toggle" data-set="missingtoggle" aria-expanded="${missingOpen}"><span>${t("还可以接入")}</span><small>${missingMembers.length}</small>${ic("down")}</button><div class="missing-list${missingOpen ? " is-open" : ""}">${missingMembers.map(subscription).join("")}</div></div>` : ""}
    ${s.hidden?.length ? `<div class="unhide">${t("已移出：")}${s.hidden.map(removed).join("")}</div>` : ""}</section>
  <section ${active("api")}><div class="sh"><div><h3>${t("第三方接口")}</h3><p>${t("填中转站或厂商的地址和密钥就能用，密钥只存在本机")}</p></div></div>
    <div class="api-form"><form data-form="api"><div class="api-connect-grid">
      <div class="api-field"><label for="apiurl">${t("接口地址")}</label><input id="apiurl" type="text" inputmode="url" autocomplete="off" spellcheck="false" placeholder="${esc(t("例如 https://中转站地址，http 也可以"))}"></div>
      <div class="api-field"><label for="apikey">${t("密钥")}</label>${v?.keyUrl ? `<button type="button" class="api-getkey" data-set="key" data-id="${esc(v.keyUrl)}">${esc(t("获取 {name} 密钥", { name: v.name }))}</button>` : ""}<input id="apikey" type="password" autocomplete="off" spellcheck="false" placeholder="sk-…"></div>
      <button class="btn ink api-connect" type="submit"${sending ? " disabled" : ""}>${sending ? t("正在连接") : t("连接")}</button></div>
      <p class="api-notes"><small class="field-warning" data-http-warning${plainHttp(field("apiurl")) ? "" : " hidden"}>${t("这个地址不加密，密钥和对话会明文经过网络")}</small>${apiError ? `<small class="field-error" role="alert">${esc(apiError)}</small>` : `<small>${t("模型和运行方式会自动识别，连接后可以再改")}</small>`}</p>
      <div class="api-presets" role="radiogroup" aria-label="${esc(t("常见厂商"))}">${A.vendors.filter((x) => !x.tool).sort((a, b) => Number(!!b.custom) - Number(!!a.custom)).map((x) => chip(x.id, vendor, "vendor", vendorLook(x.id), x.name)).join("")}</div>
      ${v?.custom && /模型|model/i.test(apiError) ? `<div class="api-field api-model"><label for="apimodel">${t("模型名称")}</label><input id="apimodel" type="text" autocomplete="off" spellcheck="false"></div>` : ""}
    </form></div>
    ${apis().map(apiRow).join("")}
    ${A.bench.length || importing ? `<div class="mem take"><span class="wide">${A.bench.length ? esc(t("Mac 实用工作台中已配置 {n} 条 API：{list}", { n: A.bench.length, list: A.bench.map((x) => x.name).join(t("、")) })) : ""}${importing ? `<small>${t("系统会请求读取钥匙串，请点「允许」")}</small>` : ""}</span><button type="button" class="btn" data-set="bench"${importing ? " disabled" : ""}>${importing ? t("正在导入") : t("导入")}</button></div>` : ""}
    ${town.length ? `<div class="mem take"><span class="wide">${esc(t("检测到百工镇已配置：{list}", { list: town.map((x) => x.name).join(t("、")) }))}</span><button type="button" class="btn" data-set="town">${t("导入")}</button></div>` : ""}</section>
  <section ${active("agent")}><div class="sh"><div><h3>${t("自建 agent")}</h3><p>${t("为 AI 设定固定指令，可单独对话，也可由总控派活")}</p></div>${more("agent", t("新建 agent"))}</div>
    <div class="fold${open === "agent" ? " on" : ""}"${open === "agent" ? "" : " inert"}><form data-form="agent"><label for="agname">${t("名称")}</label><input id="agname" type="text" autocomplete="off" placeholder="${t("例如：校对助手")}"><label for="agjob">${t("职责说明")}</label><textarea id="agjob" rows="2" placeholder="${t("输入该 agent 的固定指令，简明描述即可")}"></textarea>
      ${edit ? "" : `<label>${t("底层 AI")}</label><div class="chips" role="radiogroup">${bases.map((m) => chip(m.id, of, "of", { id: baseOf(m.id), icon: ai(m.id).icon }, m.name)).join("")}</div>`}
      <div class="pairs"><label>${t("模型")}${choose("agmodel", models.map((m) => [m, nameOfModel(of, m)]), model)}</label>${can.length ? `<label>${t("推理强度")}${choose("ageffort", can.map((e) => [e, EFFORT(e)]), effort)}</label>` : ""}</div>
      <button class="btn ink" type="submit">${edit ? t("保存修改") : t("创建并加入备选池")}</button></form></div>
    ${agents().map((m) => { const g = m.agent!; return sure === m.id ? asking(m.id, t("删除「{name}」？分工表中的相关配置一并移除，它没做完的任务会停下", { name: m.name })) : `<div class="mem agent">${logo(m.id, 24)}<button type="button" class="wide2" data-set="edit" data-id="${m.id}" title="${esc(m.name)} · ${t("点击编辑")}"><b>${esc(m.name)}</b><small>${esc(`${ai(g.of).name} · ${nameOfModel(g.of, g.model)}`)}</small></button>${toggle(g.call, t("允许总控派发"), `data-set="call" data-id="${m.id}"`)}${cut(m.id)}</div>`; }).join("")}</section>
  <section ${active("token")}>
    ${A.trusts.length || revokeError ? `<div class="sh"><div><h3>${t("已授权免确认")}</h3>${revokeError ? `<p role="alert">${esc(revokeError.message)}</p>` : `<p>${t("在确认框中授予的权限，收回后下次重新询问")}</p>`}</div></div>${A.trusts.map(x => {
      const area = A.projects.find(p => p.id === x.project);
      const title = x.talk && (A.talks.find(k => k.id === x.talk)?.title || x.talk);
      const label = title ? t("仅此对话 · {title}", { title }) : t("本项目始终允许");
      const scope = [area?.name ?? x.project, area?.path, label].filter(Boolean).join(" · ");
      return `<div class="mem trusted">${logo(x.who, 24)}<span><b>${esc(ai(x.who).name)}</b><small>${day(x.at)}</small></span><span class="mid" title="${esc(scope)}"><b>${esc(area?.name ?? x.project)}</b><small>${esc(area?.path ?? "")}</small><small>${esc(label)}</small></span><i></i><button type="button" class="btn" data-set="untrust" data-id="${esc(x.id)}" aria-label="${esc([t("收回"),ai(x.who).name,scope].join(" · "))}">${t("收回")}</button></div>`;
    }).join("")}` : ""}
    <div class="sh token-head"><div><h3>${t("节省 token")}</h3><p>${t("减少每次发送时重复读取的内容")}</p></div></div>
    <div class="srow"><div class="srow-l"><b class="srow-name">${t("同负载时优先续用")}</b><p class="srow-desc">${t("几家同样空闲时，先接着用已有的对话，少读一遍项目")}</p></div><div class="srow-r">${toggle(!!s.preferReuse, "", 'data-set="preferReuse"', t("同负载时优先续用"))}</div></div>
    <div class="srow"><div class="srow-l"><b class="srow-name">${t("精简模式")}</b><p class="srow-desc">${t("派活时关掉各家用不上的内置工具，省 token")}</p></div><div class="srow-r">${toggle(s.lean, "", 'data-set="lean"', t("精简模式"))}</div></div></section>
  <section ${active("appearance")}><div class="sh"><div><h3>${t("外观与语言")}</h3></div></div>
    <div class="srow"><div class="srow-l"><b class="srow-name">${t("语言")}</b><p class="srow-desc">${t("仅更改界面语言，AI 仍按提问语言回复")}</p></div><div class="srow-r">${seg([["中文", s.lang === "zh", 'data-set="lang" data-id="zh"'], ["English", s.lang === "en", 'data-set="lang" data-id="en"']])}</div></div>
    <div class="srow"><div class="srow-l"><b class="srow-name">${t("主题")}</b><p class="srow-desc">${t("跟随系统时，界面随电脑切换深浅色")}</p></div><div class="srow-r">${seg([[t("深色"), themeMode() === "dark", 'data-act="dark"'], [t("浅色"), themeMode() === "light", 'data-act="light"'], [t("跟随系统"), themeMode() === "auto", 'data-set="autoTheme"']])}</div></div>
    <div class="srow"><div class="srow-l"><b class="srow-name">${t("头像")}</b><p class="srow-desc">${t("更改你在对话里的头像")}</p></div><div class="srow-r"><div class="avpick" role="radiogroup" aria-label="${t("头像")}">${([["a", t("透明面罩")], ["b", t("深色面罩")]] as const).map(([id, name]) => `<button type="button" role="radio" aria-checked="${S.avatar === id}" data-act="avatar" data-id="${id}" aria-label="${esc(name)}" title="${esc(name)}"><img class="person" src="${headSrc(id)}" width="34" height="34" alt=""></button>`).join("")}</div></div></div>
    <div class="srow water-row"><div class="srow-l"><b class="srow-name">${t("水色")}</b><p class="srow-desc">${(s.water ?? "tide") === "tide" ? t("现在是{name}，清晨、白天、傍晚、夜里各一种", { name: t(WATER_NAMES[hueOf("tide")]) }) : t("水、光和按钮的颜色；各家鲨鱼的颜色不变")}</p></div>
      <div class="waters" role="radiogroup" aria-label="${esc(t("水色"))}">${WATERS.map((w) => { const on = (s.water ?? "tide") === w; return `<button type="button" role="radio" aria-checked="${on}" tabindex="${on ? 0 : -1}" data-id="${w}">${waterChip(w)}<span>${esc(t(WATER_NAMES[w]))}</span></button>`; }).join("")}</div></div>
    <div class="srow"><div class="srow-l"><b class="srow-name">${t("开屏动画")}</b><p class="srow-desc">${t("打开群游时先放一小段，只对这台电脑有效")}</p></div><div class="srow-r">${toggle(openingOn(), "", 'data-set="opening"', t("开屏动画"))}</div></div>
    <div class="srow font-row"><div class="srow-l"><b class="srow-name">${t("字体")}</b><p class="srow-desc">${t("回复正文可以用衬线；选「系统」则全部换成苹方")}</p><div class="font-preview"><span class="fp-lbl">${t("对话预览")}</span><span class="fp-txt fp-serif">${t("衬线示例：阅读长段回复")}</span><span class="fp-txt fp-sans">${t("无衬线示例：设置与按钮")}</span></div></div><div class="srow-r">${seg([[t("衬线正文"), (s.font ?? "serif") === "serif", 'data-set="font" data-id="serif"'], [t("无衬线"), s.font === "sans", 'data-set="font" data-id="sans"'], [t("系统"), s.font === "system", 'data-set="font" data-id="system"']])}</div></div>
    <button type="button" class="sfoot" data-set="openWelcome"><span class="sfoot-l"><b>${t("重新打开新手引导")}</b><small>${t("从上次停下的步骤继续")}</small></span><span class="sfoot-arr" aria-hidden="true">›</span></button>
    <button type="button" class="sfoot" data-act="motion"><span class="sfoot-l"><b>${t("动作说明")}</b><small>${t("了解各类游动状态的含义")}</small></span><span class="sfoot-arr" aria-hidden="true">›</span></button>
</section>
  </div></div></div>`);
  routingFeedback();
}
const clear = (...ids: string[]) => { for (const id of ids) { const e = host?.querySelector<HTMLInputElement>(`#${id}`); if (e) e.value = ""; } };
const field = (id: string) => host?.querySelector<HTMLInputElement>(`#${id}`)?.value.trim() ?? "";
const plainHttp = (value: string) => {
  try {
    const u = new URL(value);
    return u.protocol === "http:" && !["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
  } catch { return false; }
};
const updateApiWarning = () => {
  const warning = host?.querySelector<HTMLElement>("[data-http-warning]");
  if (!warning) return;
  const show = plainHttp(field("apiurl"));
  warning.hidden = !show;
  };
const ACT: Record<string, (id: string) => void> = {
  category: (id) => {
    if (!validSection(id)) return;
    showSection(id);
    const tab = host?.querySelector<HTMLElement>(`.settings-nav [data-id="${CSS.escape(id)}"]`);
    tab?.focus({ preventScroll: true }); tab?.scrollIntoView({ block: "nearest", inline: "nearest" });
  },
  subtoggle: (id) => { if (expandedSubs.has(id)) expandedSubs.delete(id); else expandedSubs.add(id); redrawSettings(); },
  missingtoggle: () => { missingOpen = !missingOpen; redrawSettings(); },
  open: (id) => { if (edit) { edit = ""; clear("agname", "agjob"); } open = open === id ? "" : id; redrawSettings(); host?.querySelector<HTMLInputElement>(".fold.on input")?.focus({ preventScroll: true }); },
  check: id => {
    void call("member.check", id ? { id } : {}).catch(say);
    toast(A.members.some(m => (!id || m.id === id) && m.refreshing) ? t("已排队再查一次") : id ? t("正在刷新") : t("正在检查各家状态与余量"));
  },
  install: (who) => { void call("tool.setup", { who, form: "cli", step: "install" }).catch(say); },
  desktop: (who) => { void call("tool.setup", { who, form: "app", step: "install" }).catch(say); },
  update: (who) => { void call("tool.setup", { who, form: "cli", step: "update" }).catch(say); },
  launch: (who) => { void call("tool.open", { who }).catch(say); },
  stop: (who) => { void call("tool.stop", { who, form: "cli" }).catch(say); },
  stopApp: (who) => { void call("tool.stop", { who, form: "app" }).catch(say); },
  login: (id) => {
    void call("tool.setup", { who: id, form: "cli", step: "login" }).catch(() => {
      busy.set(id, rev.oops); redrawSettings();
      void call("member.login", { id }).catch((e) => { busy.delete(id); say(e); redrawSettings(); });
    });
  },
  vendor: (id) => {
    vendor = id; apiError = "";
    redrawSettings();
    const input = host?.querySelector<HTMLInputElement>("#apiurl"), next = A.vendors.find((x) => x.id === id);
    if (input && next) input.value = next.custom ? "" : next.base;
    updateApiWarning();
    host?.querySelector<HTMLInputElement>(next?.custom ? "#apiurl" : "#apikey")?.focus({ preventScroll: true });
  }, of: (id) => { of = id; model = ""; redrawSettings(); },
  manage: (id) => {
    if (validating) return;
    clear("mgmt");
    management = id;
    redrawSettings();
    host?.querySelector<HTMLInputElement>("#mgmt")?.focus();
  },
  unmanage: (id) => { void call("api.set", { id, mgmt: null }).catch(say); },
  key: (url) => { if (shell) shell.open(url); else window.open(url, "_blank", "noopener"); },
  cut: (id) => { sure = id; redrawSettings(); },
  drop: (id) => { sure = ""; const n = ai(id).name, was = own(id); void call(was ? "agent.drop" : "api.drop", { id }).then(() => toast(was ? t("已删除 {name}，并从分工表中移除", { name: n }) : t("已断开 {name}，并从分工表中移除", { name: n })), say); redrawSettings(); },
  restore: (id) => { void call("settings.set", { hidden: (A.settings.hidden ?? []).filter((x) => x !== id) }).catch(say); },
  hide: (id) => {
    const name = ai(id).name;
    void call("settings.set", { hidden: [...new Set([...(A.settings.hidden ?? []), id])] }).then(() => toast(t("已移出 {name}", { name }), () => ACT.restore!(id)), say);
  },
  bench: () => {
    if (importing) return;
    importing = true; redrawSettings();
    void call("api.bench", { ids: A.bench.map((x) => x.id) }).then(({ added, skipped }) => toast(t("已导入 {n} 条", { n: added }) + (skipped.length ? t("，{list}未导入", { list: skipped.join(t("、")) }) : "")), say).finally(() => { importing = false; redrawSettings(); });
  },
  town: () => { const l = A.town.filter((x) => !apis().some((m) => m.name === x.name)); void call("api.town", { ids: l.map((x) => x.id) }).then(() => toast(t("已导入至备选池")), say); },
  call: (id) => { void call("agent.set", { id, call: !A.members.find((m) => m.id === id)?.agent?.call }).catch(say); },
  edit: (id) => {
    const m = A.members.find((x) => x.id === id); if (!m?.agent) return;
    edit = id; open = "agent"; of = m.agent.of; model = m.agent.model; effort = m.agent.effort; redrawSettings();
    host!.querySelector<HTMLInputElement>("#agname")!.value = m.name; host!.querySelector<HTMLTextAreaElement>("#agjob")!.value = m.agent.job; host!.querySelector<HTMLInputElement>("#agname")!.focus({ preventScroll: true });
  },
  untrust: (id) => {
    void call("trust.drop", { id }).catch(e => {
      // 最后一项可能已经从内存里移除，保存失败仍需在设置里看得见。
      if (host) {
        revokeError = { message:errorText(e), trusts:A.trusts };
        redrawSettings();
      }
      say(e);
    });
  },
  sync: (id) => { const [who, mode] = id.split(":"); if (who && (mode === "auto" || mode === "manual")) void call("settings.set", { sync: { [who]: mode } }).catch(say); },
  syncnow: (who) => { void call("sync.run", { who }).catch(say); },
  web: (site) => { shell?.web?.(site); },
  opening: () => { try { if (openingOn()) localStorage.setItem("shark-opening", "off"); else localStorage.removeItem("shark-opening"); } catch { /* 私有窗口存不住，这次就不改 */ } redrawSettings(); },
  autoTheme: () => { window.dispatchEvent(new CustomEvent("shoal-theme", { detail: "auto" })); redrawSettings(); },
  font: (id) => { const font = id === "sans" || id === "system" ? id : "serif"; A.settings.font = font; document.documentElement.dataset.font = font; void call("settings.set", { font }).catch(say); redrawSettings(); },
  preferReuse: () => void toggleRouting("preferReuse"),
  lean: () => void toggleRouting("lean"), lang: (id) => { void call("settings.set", { lang: id === "en" ? "en" : "zh" }).catch(say); },
  openWelcome: () => reopenWelcome(),
};
/** 键盘和点一样：选了就存、就漫开。点完整页会重画，焦点放回选中的那一块。 */
const chooseWater = (b: HTMLElement) => {
  const w = b.dataset.id; if (!isWater(w)) return;
  if (w === (A.settings.water ?? "tide")) { peekWater(); return; }
  const r = b.getBoundingClientRect(); pickWater(w, { x: r.left + r.width / 2, y: r.top + r.height / 2 }); redrawSettings();
  host?.querySelector<HTMLElement>(`.waters [data-id="${w}"]`)?.focus({ preventScroll: true });
};
/** 指着哪一块就先看哪一种，离开这一排就还原。触摸没有「指着」，不预览。 */
const hoverWater = (e: Event) => {
  if ((e as PointerEvent).pointerType === "touch") return;
  const w = (e.target as HTMLElement).closest<HTMLElement>(".waters [data-id]")?.dataset.id;
  clearTimeout(peeking);
  // 从一排上面扫过去不算想看，停一下才换
  peeking = window.setTimeout(() => peekWater(isWater(w) ? w : undefined), 90);
};
let peeking = 0;
const click = (e: Event) => {
  const swatch = (e.target as HTMLElement).closest<HTMLElement>(".waters [data-id]");
  if (swatch) { clearTimeout(peeking); return chooseWater(swatch); }
  const menu = (e.target as HTMLElement).closest<HTMLElement>(".picklist");
  if (menu) { e.stopPropagation(); return pick(menu); }
  const b = (e.target as HTMLElement).closest<HTMLElement>("[data-set]"); if (b) ACT[b.dataset.set!]?.(b.dataset.id ?? ""); };
const input = (e: Event) => { if ((e.target as HTMLInputElement).id === "apiurl") updateApiWarning(); };
const keydown = (e: Event) => {
  const swatch = (e.target as HTMLElement).closest<HTMLElement>(".waters [data-id]"), way = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[(e as KeyboardEvent).key];
  if (swatch && way) {
    const all = [...swatch.parentElement!.querySelectorAll<HTMLElement>("[data-id]")];
    e.preventDefault(); chooseWater(all[(all.indexOf(swatch) + way + all.length) % all.length]!); return;
  }
  const k = e as KeyboardEvent, b = (k.target as HTMLElement).closest<HTMLElement>(".settings-nav [data-id]");
  if (!b || !host) return;
  const list = [...host.querySelectorAll<HTMLElement>(".settings-nav [data-id]")], i = list.indexOf(b);
  if (i < 0 || !["ArrowDown", "ArrowUp", "ArrowRight", "ArrowLeft", "Home", "End"].includes(k.key)) return;
  k.preventDefault();
  const next = k.key === "Home" ? 0 : k.key === "End" ? list.length - 1 : (i + (k.key === "ArrowDown" || k.key === "ArrowRight" ? 1 : -1) + list.length) % list.length;
  const id = list[next]?.dataset.id; if (id) ACT.category(id);
};
const submit = (e: Event) => {
  const f = (e.target as HTMLElement).closest<HTMLElement>("[data-form]"); if (!f) return;
  e.preventDefault(); e.stopPropagation();
  if (f.dataset.form === "management") {
    const id = f.dataset.id!, mgmt = field("mgmt");
    if (!mgmt || validating) return;
    const member: ApiMember | undefined = apis().find(m => m.id === id);
    previousFailure = member?.mgmtFailure?.n ?? 0;
    validating = id;
    clear("mgmt");
    redrawSettings();
    void call("api.set", { id, mgmt }).catch(e => {
      if (validating === id) validating = "";
      say(e);
      redrawSettings();
    });
    return;
  }
  if (f.dataset.form === "api") {
    const key = field("apikey"), v = A.vendors.find((x) => x.id === vendor); if (!key || !v || sending) return f.querySelector<HTMLInputElement>("#apikey")?.focus();
    if (v.custom && !field("apiurl")) return f.querySelector<HTMLInputElement>("#apiurl")?.focus();
    const url = field("apiurl"), apiModel = field("apimodel");
    sending = true; apiError = ""; redrawSettings();
    void call("api.add", { vendor, key, ...(url ? { url } : {}), ...(apiModel ? { model: apiModel } : {}) }).then(({ id }) => { flashApi = id; setTimeout(() => { if (flashApi === id) { flashApi = ""; redrawSettings(); } }, 900); open = ""; clear("apikey", "apiurl", "apimodel"); toast(v.tool ? t("{name} 已连接", { name: v.name }) : t("{name} 已连接并加入备选池", { name: v.name })); }).catch((e) => {
      if (vendor !== v.id) return;
      apiError = e instanceof Error ? e.message : String(e);
    }).finally(() => {
      sending = false;
      redrawSettings();
      if (!apiError || section !== "api" || vendor !== v.id) return;
      const target = /地址|address|url|endpoint/i.test(apiError) ? "#apiurl"
        : v.custom && /模型|model/i.test(apiError) ? "#apimodel" : "#apikey";
      host?.querySelector<HTMLInputElement>(target)?.focus();
    });
    return;
  }
  const name = field("agname"), job = field("agjob"); if (!name) return f.querySelector<HTMLInputElement>("#agname")?.focus(); if (!job) return f.querySelector<HTMLInputElement>("#agjob")?.focus();
  const was = edit, done = () => { open = edit = ""; clear("agname", "agjob"); toast(was ? t("已保存，下次派活时生效") : t("已创建「{name}」并加入备选池", { name })); redrawSettings(); };
  void (was ? call("agent.set", { id: was, name, job, model, effort }) : call("agent.add", { name, of, model, effort, job })).then(done, say);
};
function markSection(id: SettingsSection) {
  section = id;
  for (const b of host!.querySelectorAll<HTMLButtonElement>(".settings-nav [data-id]")) {
    const on = b.dataset.id === section;
    b.setAttribute("aria-current", on ? "location" : "false");
    b.tabIndex = on ? 0 : -1;
    if (on && b.parentElement!.scrollWidth > b.parentElement!.clientWidth)
      b.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
}
function showSection(id: SettingsSection) {
  const sheet = host?.querySelector<HTMLElement>(".sheet");
  if (!sheet) return;
  markSection(id);
  if (id === "account") sheet.scrollTop = 0;
  else sheet.querySelector(`[data-settings-category="${id}"]`)?.scrollIntoView({ block: "start" });
}
function trackSection(e: Event) {
  const sheet = e.target as HTMLElement;
  if (!sheet.matches(".sheet")) return;
  const first = sheet.querySelector<HTMLElement>("[data-settings-category]");
  if (!first) return;
  const line = sheet.getBoundingClientRect().top + parseFloat(getComputedStyle(first).scrollMarginTop) + 2;
  let next: SettingsSection = "account";
  for (const panel of sheet.querySelectorAll<HTMLElement>("[data-settings-category]")) {
    if (panel.getBoundingClientRect().top > line) break;
    next = panel.dataset.settingsCategory as SettingsSection;
  }
  if (section !== next) markSection(next);
}
type RoutingKey = "lean" | "preferReuse";
const changing = new Map<RoutingKey, { value: boolean; accepted: boolean }>();
function routingFeedback() {
  if (!host) return;
  for (const [key, change] of changing) {
    const button = host.querySelector<HTMLElement>(`[data-set="${key}"]`);
    if (!button) continue;
    const done = change.accepted && A.settings[key] === change.value;
    button.setAttribute("aria-busy", String(!done));
    const label = button.closest(".srow")?.querySelector(".srow-name");
    if (done && label && !label.querySelector(".set-check")) {
      const check = document.createElement("span");
      check.className = "set-check";
      check.textContent = " ✓";
      label.append(check);
    }
  }
}
async function toggleRouting(key: RoutingKey) {
  if (changing.get(key)?.accepted === false) return;
  const change = { value: !A.settings[key], accepted: false };
  const clear = () => {
    if (changing.get(key) !== change) return;
    changing.delete(key);
    const button = host?.querySelector(`[data-set="${key}"]`);
    button?.removeAttribute("aria-busy");
    button?.closest(".srow")?.querySelector(".set-check")?.remove();
  };
  changing.set(key, change);
  host?.querySelector(`[data-set="${key}"]`)?.closest(".srow")?.querySelector(".set-check")?.remove();
  routingFeedback();
  try {
    await call("settings.set", { [key]: change.value });
    change.accepted = true;
    routingFeedback();
    window.setTimeout(clear, 1400);
  } catch (e) { clear(); say(e); }
}
const WIRE = [["click", click], ["submit", submit], ["keydown", keydown], ["input", input], ["pointerover", hoverWater], ["pointerleave", hoverWater]] as const;
export function openSettings(h: HTMLElement, say: typeof toast, at = "") {
  if (host !== h) routeSnapshot = copyRoute();
  host = h; toast = say; open = at; sure = edit = ""; section = sectionFor(at || section);
  if (document.visibilityState === "visible") void call("member.check", { soft: true }).catch(() => {});
  delete h.dataset.h; redrawSettings();
  if (section !== "account") showSection(section);
  h.addEventListener("scroll", trackSection, true);
  for (const [k, f] of WIRE) h.addEventListener(k, f);
}
export function closeSettings() {
  if (!host) return;
  clearTimeout(peeking); peekWater();
  host.removeEventListener("scroll", trackSection, true);
  for (const [k, f] of WIRE) host.removeEventListener(k, f);
  delete host.dataset.h; host.innerHTML = ""; host = null; validating = management = open = sure = edit = "";
}
