import { type Opt, workerBase as childBase, levels as childEfforts } from "../pick";
import { colorOf } from "../water";
import { dot, esc, $, sw, ic, logo, seg } from "../bits";
import {
  ai,
  type Talk,
  modelsOf,
  nameOfModel,
  here,
  canRun,
  agents,
  LEADS,
  member,
  down,
  PROJECTS,
  refresh,
  say,
} from "../data";
import { kilo } from "../charts";
import { type Plan, startPlan, applyPlan, planHtml } from "../plan";
import { popOpen, closePop, openWith, reopen } from "../pop";
import { go } from "./loop";
import { type Calls } from "../../../product/contract";
import { call, A, shell } from "../live";
import { talk, type Pick, S, pickOf, steps, EFFORT, project } from "../state";
import { canUltracode } from "../../../product/speed";
import { t as tr } from "../../../product/i18n";
import { who, hintOf, stuck, setPick, drawBox } from "./composer";
import { selectProject } from "./pages";
import { toast } from "./notice";
import { modeOf, requestMode } from "../mode";
import { modelKey, writeError, writePlan } from "./plan-writes";
import { submit } from "./send";

// ---------- 弹出的单子 ----------
export let opts: Opt[] = [];
const bars = (raw: Record<string, number>) => {
  const l = Object.entries(raw)
      .filter((x) => x[1])
      .sort((a, b) => b[1] - a[1]),
    sum = l.reduce((n, x) => n + x[1], 0);
  return {
    sum,
    html: sum
      ? `<div class="share">${l.map(([w, c]) => `<i style="flex:${c / sum};background:${colorOf(w)}"></i>`).join("")}` +
        `</div>${l.map(([w, c]) => `<p class="kv">${dot(w)}${esc(ai(w).name)}<b>${kilo(c)}</b></p>`).join("")}`
      : "",
  };
};
/** 重读的部分有多少走了缓存：缓存只算一成钱，越高越省。 */
const cached = (l: Talk[]) => {
  let read = 0,
    all = 0;
  for (const k of l)
    for (const x of Object.values(k.raw.tokens)) {
      read += x.read;
      all += x.in + x.read + x.write;
    }
  return all ? Math.round((read / all) * 100) : 0;
};
// 关闭动画期间旧表单还在，重新打开同一个按钮也已经是另一轮操作。
let panelTurn = 0;
function panelGuard() {
  const turn = panelTurn, { project, talk, sub, page } = S;
  return () => turn === panelTurn && popOpen() && S.project === project && S.talk === talk && S.sub === sub && S.page === page;
}
export let plan: Plan;
export function resetPlanDraft() {
  plan = startPlan();
}
export async function switchMode(mode: Talk["mode"], id = S.solo) {
  const k = S.to === "same" ? talk() : undefined, current = panelGuard();
  if (k && modeOf(k) === mode) return;
  const pending = k && requestMode(k, mode);
  if (mode === "solo") {
    if (!k && S.solo !== id) S.next = null;
    S.solo = k?.boss ?? id;
  }
  S.who = mode;
  if (mode === "split") resetPlanDraft();
  go();
  repanel();
  if (!k || !pending) return;
  const result = await pending;
  if (S.talk !== k.id || S.to !== "same") return;
  refresh();
  S.who = result ?? modeOf(talk() ?? k);
  if (S.who === "split" && !result) resetPlanDraft();
  go();
  if (current()) repanel();
}
export async function savePlan(reset: boolean) {
  const current = panelGuard();
  const result = applyPlan(plan, reset);
  if (reset) repanel();
  if (await result && current() && popOpen($("#who"))) drawBox();
}
export let where: Calls["talk.where"][1] | undefined,
  lookup = 0;
async function locate(from: HTMLElement, id: string) {
  const n = ++lookup, current = panelGuard();
  where = undefined;
  const result = await call("talk.where", { talk: id }).catch(() => ({}));
  if (n !== lookup || !current() || !popOpen(from) || talk()?.id !== id) return;
  where = result;
  repanel();
  if (document.activeElement === from) $("#pop button")?.focus({ preventScroll: true });
}
/** ultracode 的开关：只有本机登录的 Claude 有。模型用不了时照样摆着，写明为什么；已经开着的随时能关。 */
function ultraTile(id: string, p: Pick) {
  const base = childBase(id);
  if (base?.kind !== "sub" || base.harness !== "claude") return "";
  const can = canUltracode(base, p.model),
    on = !!p.ultracode,
    split = S.who === "split";
  const hint = !can
    ? on
      ? tr("当前模型用不了 ultracode，关掉后才能发送")
      : tr("当前模型不支持 ultracode")
    : !on
      ? tr("Claude 自己分出一群子 agent 分头做、互相核对。更慢，额度消耗明显更多")
      : [
          split
            ? tr("只在这段对话生效。这群子 agent 都是 Claude，分工表照常派活")
            : tr("只在这段对话生效。这群子 agent 都是 Claude"),
          S.mode === "bypass" ? "" : tr("每次开工前会先问你"),
        ]
          .filter(Boolean)
          .join(tr("。"));
  return (
    `<button type="button" class="ultra" role="switch" aria-checked="${on}" aria-label="ultracode"` +
    ` data-act="ultra" style="--who:${colorOf(id)}"${!can && !on ? " disabled" : ""}>` +
    `<span class="ultra-h"><b>ultracode</b>${sw(on)}</span><canvas class="shoal" data-on="` +
    `${on}" data-who="${colorOf(id)}" aria-hidden="true"></canvas>` +
    `<small>${esc(hint)}</small></button>`
  );
}
export const PANELS: Record<string, () => string> = {
  handoff: () => {
    if (!where) return `<p class="none">${tr("正在处理")}</p>`;
    const { terminal, app } = where;
    if (!terminal && !app) return `<p class="none">${tr("此对话无法在别处打开")}</p>`;
    return `${
      terminal
        ? `<h4>${tr("在终端中继续")}</h4><div class="handoffBox"><code>${esc(terminal)}` +
          `</code><button type="button" class="pk" data-act="copyCommand">${tr("复制命令")}` +
          `</button></div>`
        : ""
    }
      ${app ? `<button type="button" class="line" data-act="showTalk" data-id="${talk()!.id}">${esc(tr("在 {app} 中打开", { app }))}</button>` : ""}
      ${app === "Claude" ? `<p class="lead">${tr("群游会在每轮回复后刷新 Claude 桌面端；未开启辅助功能权限时，需在 Claude 中按 ⌘R")}</p>` : ""}`;
  },
  model: () => {
    const id = who(),
      p = pickOf(id),
      can = steps(id),
      at = Math.max(0, can.indexOf(p.effort)),
      l = modelsOf(id);
    const supports = can.includes("persistent"),
      active = p.effort === "persistent";
    const notice = supports
      ? `<div class="persistent-info"><b aria-hidden="true">∞</b><div>` +
        `<strong>Persistent</strong><span>${tr("拖到最右端可启用，可能消耗更多额度。")}</span>` +
        `<span>${tr("持续处理当前任务，可能消耗更多额度。")}</span></div></div>`
      : "";
    return (
      `<h4>${esc(S.who === "solo" ? tr("{name} 的模型", { name: ai(id).name }) : tr("总控 {name} 的模型", { name: ai(id).name }))}` +
      `</h4>${S.to === "same" && S.talk && writeError(modelKey(S.talk)) ? `<button type="button" class="btn" data-act="retryModel">${tr("重试")}</button>` : ""}<div class="roll"><ul>${
        l
          .map(
            (m) =>
              `<li><button type="button" role="radio" aria-checked="${p.model === m}" class="` +
              `${p.model === m ? "on" : ""}" data-act="model" data-id="${esc(m)}">` +
              `<span>${esc(nameOfModel(id, m))}${hintOf(m) ? `<small>${hintOf(m)}</small>` : ""}` +
              `</span>${p.model === m ? ic("check") : ""}</button></li>`,
          )
          .join("") || `<li class="none">${tr("使用默认模型")}</li>`
      }` +
      `</ul></div>
    ${
      can.length > 1
        ? `<h4>${tr("推理强度")}<b id="efn">${EFFORT(p.effort)}</b></h4><div class="effort"` +
          ` data-persistent="${active}" role="slider" tabindex="0" aria-label="${tr("推理强度")}"` +
          ` aria-valuemin="1" aria-valuemax="${can.length}" aria-valuenow="${at + 1}" aria-valuetext="` +
          `${EFFORT(p.effort)}" data-names="${can.map(EFFORT).join("|")}" style="--k:` +
          `${at};--top:${can.length - 1};--who:${colorOf(id)}"><div class="cells">` +
          `${Array.from({ length: 33 }, (_, i) => `<b style="--i:${i}" class="${i <= (at / (can.length - 1)) * 32 ? "y" : ""}"></b>`).join("")}` +
          `</div><i class="knob"></i></div><p class="ends"><span>${EFFORT(can[0]!)}` +
          `</span><span>${supports ? (can.includes("ultra") ? "Ultra · ∞" : "Persistent") : EFFORT(can.at(-1)!)}` +
          `</span></p>${notice}`
        : ""
    }` +
      `${ultraTile(id, p)}`
    );
  },
  who: () => {
    // 订阅和 API 分开列：一个用本机登录的额度，一个按量花钱
    const group = (name: string, ids: string[]) =>
      ids.length ? `<h4>${name}</h4><ul>${ids.map((id) => one(id, stuck(id))).join("")}</ul>` : "";
    const fixed = S.to === "same" ? talk() : undefined, lead = fixed && childBase(fixed.boss),
      blocked = fixed && (!lead || lead.tool || !LEADS.includes(lead.harness)),
      reason = blocked ? tr("总控仅支持 Claude、GPT、Gemini 或 Grok") : "",
      solo = S.who === "solo",
      one = (id: string, more: string) =>
        `<li><button type="button" data-act="solo" data-id="${id}" role="radio" aria-checked="` +
        `${S.solo === id}" class="${S.solo === id ? "on" : ""}">${logo(id)}` +
        `<span>${esc(ai(id).name)}${more ? `<small>${esc(more)}</small>` : ""}` +
        `</span>${S.solo === id ? ic("check") : ""}</button></li>`;
    return `${seg([
      [tr("分工"), !solo, `data-act="split"${blocked ? ` disabled title="${esc(reason)}"` : ""}`],
      [tr("单独"), solo, `data-act="solo" data-id="${S.solo}"`],
    ])}
    ${reason ? `<p class="lead">${esc(reason)}</p>` : ""}
    ${fixed && !blocked && fixed.state !== "done" ? `<p class="lead">${tr("切到单独后不再派新活，已派的照常交回，切到分工从下一轮开始。")}</p>` : ""}
    ${
      solo && fixed
        ? `<div class="fixedLead">${logo(fixed.boss, 16)}<b>${esc(ai(fixed.boss).name)}</b><small>${tr("主对话的总控固定，更换请新建主对话")}</small></div>`
        : solo
        ? `<p class="lead">${tr("选择一个 AI 全程独立处理，不经总控")}</p><div class="roll">${group(tr("订阅"), here().filter(canRun))}${group(
            "API",
            A.members.filter((m) => m.kind === "api" && !m.tool).map((m) => m.id),
          )}${
            agents().length
              ? `<h4>${tr("自建 agent")}</h4><ul>${agents()
                  .map((g) => one(g.id, stuck(g.id)))
                  .join("")}</ul>`
              : ""
          }</div>`
        : planHtml(plan, leads(plan.boss, "lead"))
    }`;
  },
  use: () => {
    const t = talk(),
      p = project(),
      all = p.talks.reduce(
        (m, x) => {
          for (const [k, v] of Object.entries(x.tokens)) m[k] = (m[k] ?? 0) + v;
          return m;
        },
        {} as Record<string, number>,
      ),
      b = bars(t ? t.tokens : all),
      hit = cached(t ? [t] : p.talks);
    return (
      `${
        t
          ? `<h4>${tr("上下文")}</h4><div class="meter"><i style="width:${t.ctx}%">` +
            `</i></div><p class="kv">${tr("已用 {n}%，接近上限时自动压缩", { n: t.ctx })}` +
            `</p><h4>${tr("当前对话已用 {n} token", { n: kilo(b.sum) })}</h4>`
          : `<h4>${tr("当前项目已用 {n} token", { n: kilo(b.sum) })}</h4>`
      }` +
      `${b.html}${hit ? `<p class="kv dim1">${tr("上下文缓存命中率")}<b>${hit}%</b></p>` : ""}` +
      `<footer><small>${tr("额度由本机所有项目共用")}</small><button type="button" data-act="page"` +
      ` data-id="quota">${tr("查看额度")}</button></footer>`
    );
  },
  newp: () =>
    `<h4>${tr("新建项目")}</h4><form id="np">${
      np.path
        ? `<button class="folder got" type="button" data-act="folder">${ic("folder")}` +
          `<span>${esc(np.path.replace(/^\/Users\/[^/]+/, "~"))}</span><small>${tr("更改")}` +
          `</small></button><input id="npn" value="${esc(np.name)}" placeholder="${tr("项目名称")}"` +
          ` aria-label="${tr("项目名称")}" autocomplete="off">` +
          (np.reads.length ? `<p class="lead">${esc(tr("{list} 将加入共同记忆", { list: np.reads.map((x) => x.split("/").at(-1)!).join(tr("、")) }))}</p>` : "")
        : shell
          ? `<button class="folder" type="button" data-act="folder">${ic("folder")}<span>${tr("选择本地文件夹")}</span>${ic("right")}</button>`
          : `<input id="npp" placeholder="/Users/…" aria-label="${tr("文件夹路径")}" autocomplete="off">`
    }
    <h4>${tr("总控")}</h4>${leads(np.boss, "npboss")}<button class="btn ink" type="submit"` +
    `${np.path || !shell ? "" : " disabled"}>${tr("创建项目")}</button>` +
    `</form>`,
};
/** 总控四选一。用不了的先不能选。 */
const leads = (on: string, act: string) =>
  `<div class="leads" role="radiogroup" aria-label="${tr("总控")}">${LEADS.filter(
    (id) => !member(id)?.tool && !A.settings.hidden?.includes(id),
  )
    .map(
      (id) =>
        `<button type="button" role="radio" aria-checked="${on === id}" data-act="` +
        `${act}" data-id="${id}"${stuck(id) ? ` disabled title="${esc(stuck(id))}"` : ""}>` +
        `${logo(id, 20)}<span>${esc(ai(id).name)}</span></button>`,
    )
    .join("")}` + `</div>`;
export const firstLead = () => LEADS.find((id) => !down(id)) ?? "claude";
const blank = () => ({ path: "", name: "", reads: [] as string[], boss: "" });
export let np = blank();
export const took = (x: { path: string; name: string; reads: string[] }) => {
  if (!popOpen() || !$("#np")) return;
  const old = PROJECTS.find((p) => p.raw?.path === x.path);
  if (old) {
    closePop();
    selectProject(old.id);
    return toast(tr("该文件夹已关联项目「{name}」", { name: old.name }));
  }
  np = { ...np, ...x };
  repanel();
  $<HTMLInputElement>("#npn")?.select();
};
const menuHtml = (list: Opt[]) =>
  list
    .map(
      (o, i) =>
        `${o.head ? `<h4>${esc(o.head)}</h4>` : ""}<button type="button" role="menuitem"` +
        ` data-opt="${i}"${o.disabled ? " disabled" : ""}${o.on || o.back ? ` class="${o.on ? "on" : "backto"}"` : ""}` +
        `>${o.dot ? `<i class="mac-dot" data-stage="${o.dot}"></i>` : ""}${o.back ? ic("right") : o.icon ? logo(o.icon) : ""}<span>${esc(o.label)}` +
        `${o.hint ? `<small>${esc(o.hint)}</small>` : ""}</span>${o.action ? `<b class="mac-action">${esc(o.action)}</b>` : ""}${o.on ? ic("check") : o.more ? ic("right") : ""}` +
        `</button>`,
    )
    .join("");
export const openPop = (from: HTMLElement, list: Opt[]) => {
  panelTurn++;
  opts = list;
  openWith(from, "", menuHtml(list));
};
export const openPanel = (from: HTMLElement, key: string, keepFocus = false) => {
  panelTurn++;
  if (key === "handoff") void locate(from, talk()!.id);
  if (key === "who") plan = startPlan();
  if (key === "newp" && !np.boss) np.boss = firstLead();
  openWith(from, key, PANELS[key]!(), keepFocus);
  if (keepFocus) return;
  $(key === "newp" ? "#np button, #np input" : "#pop .in :is([role=tab], .seg button, button, [tabindex])")?.focus({
    preventScroll: true,
  });
};
export const repanel = () => reopen((key) => PANELS[key]!());
document.addEventListener("submit", (e) => {
  e.preventDefault();
  if ((e.target as HTMLElement).id === "box") return submit();
  if ((e.target as HTMLElement).id !== "np") return;
  const path = np.path || $<HTMLInputElement>("#npp")?.value.trim() || "";
  if (!path) return;
  const name = ($<HTMLInputElement>("#npn")?.value ?? path.split("/").filter(Boolean).at(-1) ?? "").trim();
  if (!name) return $("#npn").focus();
  const current = panelGuard(), form = e.target;
  void call("project.add", { path, name, boss: np.boss || firstLead(), ...(np.reads.length ? { memo: np.reads } : {}) })
    .then(async (r) => {
      for (let i = 0; i < 40 && !A.projects.some((p) => p.id === r.id); i++) await new Promise((x) => setTimeout(x, 25));
      refresh();
      if (!current() || $("#np") !== form) return;
      np = blank();
      closePop();
      selectProject(r.id);
      $("#text").focus();
    })
    .catch(say);
});
export async function saveModel() {
  const own = S.own;
  if (S.to !== "same" || !own || own.talk !== S.talk) return;
  const key = modelKey(own.talk), change = { talk: own.talk, ...own.pick };
  const retry = !!writeError(key);
  await writePlan(key, () => call("talk.plan", change));
  if (S.own === own && (retry || writeError(key)) && popOpen($("#model"))) repanel();
}

document.addEventListener("effort", (e) => {
  const detail = (e as CustomEvent<number | { value: number; lane: number; index: number }>).detail;
  if (typeof detail === "number") {
    setPick({ effort: steps(who())[detail]! });
    void saveModel();
    drawBox();
    return;
  }
  const slot = plan.lanes[detail.lane]?.team[detail.index],
    model = slot?.model ?? (slot && modelsOf(slot.who)[0]) ?? "";
  const levels = slot ? childEfforts(slot.who, model) : [];
  if (!slot) return;
  if (detail.value === 0) delete slot.effort;
  else if (levels[detail.value - 1]) slot.effort = levels[detail.value - 1];
  else return;
  void savePlan(false);
  const selector = `[data-plan-lane="${detail.lane}"][data-plan-index="${detail.index}"]`;
  repanel();
  $(selector)?.focus({ preventScroll: true });
});
