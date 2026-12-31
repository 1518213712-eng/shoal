// 技能页：按来源挑选群游清单，另在管理模式下操作本机目录。
import "./skills.css";
import { confirmDanger } from "./confirm";
import type { SkillConflict } from "../../product/contract";
import type { Skill } from "../../shared/contract";
import type { SkillScope, SkillSelection } from "../../hub/src/skills/skills";
import { t } from "../../product/i18n";
import { ai } from "./data";
import { call, shell } from "./live";
import { S } from "./state";
import { colorOf } from "./water";
import { esc, fold, ic, logo, pageHeadRow } from "./bits";
import { md } from "./md";
import {
  applyOptimisticSet,
  cellState,
  countSyncWrites,
  distinctCopies,
  filterSkills,
  formatBytes,
  isUnsynced,
  localSkills,
  type LocalBook,
  type LocalFilter,
  missingAgents,
  orderAgents,
  realAgents,
  shortenHome,
  selectionState,
  type AgentCol,
  type CellKind,
  type SkillFilter,
} from "./skills-logic";

interface ReadEntry {
  state: "loading" | "ok" | "err";
  text?: string;
  error?: string;
  mark: string;
}

interface Notice {
  kind: "info" | "err";
  text: string;
  moved?: string;
}

/** Cursor 不在 app/icons 里，这里直接画官方等距立方体标志，随明暗主题自动反色。 */
const cursorSvg = (n = 18) =>
  `<svg class="sk-cursor-ic" viewBox="0 0 24 24" width="${n}" height="${n}" aria-hidden="true">` +
  `<path fill="currentColor" opacity=".32" d="M12 2L20.66 7v10L12 22 3.34 17V7z"/>` +
  `<path fill="currentColor" opacity=".68" d="M12 2L20.66 7 12 12 3.34 7z"/>` +
  `<path fill="currentColor" d="M12 12l8.66-5v10L12 22z"/>` +
  `</svg>`;

const agentName = (who: string) => (who === "cursor" ? "Cursor" : who === "agents" ? t("公共区") : who.split(":")[0] === "gemini" ? t("Antigravity") : ai(who.split(":")[0]!).name);
const agentIcon = (who: string, n = 18) => (who === "cursor" ? cursorSvg(n) : who === "agents" ? ic("folder") : logo(who.split(":")[0]!, n));
const agentColor = (who: string) => (who === "cursor" ? colorOf("grok") : who === "agents" ? (S.night ? "#b4bcc6" : "#47505b") : colorOf(who));

const errMsg = (e: unknown) => {
  const m = e instanceof Error ? e.message : String(e ?? "");
  return m === "offline" ? t("后台服务未连接") : m || t("操作未完成");
};

let host: HTMLElement | null = null;
let toast = (_: string, _u?: () => void) => {};
let book: (LocalBook & { skipped?: number }) | null = null;
let loading = false;
let loadError = "";
let query = "";
function highlight(text: string) {
  const word = query.trim();
  if (!word) return esc(text);
  const terms = managing ? [word] : word.split(/\s+/);
  const pattern = new RegExp(terms.map(s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"), "igu");
  let at = 0, html = "";
  for (const found of text.matchAll(pattern)) {
    html += esc(text.slice(at, found.index)) + "<mark>" + esc(found[0]) + "</mark>";
    at = found.index + found[0].length;
  }
  return html + esc(text.slice(at));
}
let filter: SkillFilter = "all";
let expanded: string | null = null;
let hoverCol = "";
let confirmSyncAll = false;
let syncingAll = false;
let syncProgress: { done: number; total: number } | null = null;
let addingOpen = false;
let addingPath = "";
let addingBusy = false;
let unifying: string | null = null;
let notice: Notice | null = null;
let composing = false;
let loadSeq = 0;
let ro: ResizeObserver | null = null;

const pending = new Set<string>();
const syncingOne = new Set<string>();
const reads = new Map<string, ReadEntry>();
const detailNotice = new Map<string, Notice>();

const cellKey = (name: string, who: string) => `${name}::${who}`;

function syncViewportVar() {
  if (!host) return;
  const sc = host.querySelector<HTMLElement>(".sk-scroll");
  if (sc && sc.clientWidth > 0) sc.style.setProperty("--sk-vw", `${sc.clientWidth}px`);
}

function attachResizeObserver() {
  ro?.disconnect();
  ro = null;
  if (!host) return;
  const sc = host.querySelector<HTMLElement>(".sk-scroll");
  if (!sc) return;
  syncViewportVar();
  if (typeof ResizeObserver !== "undefined") {
    ro = new ResizeObserver(syncViewportVar);
    ro.observe(sc);
  }
}

function applyHoverCol(next: string) {
  hoverCol = next;
  if (!host) return;
  for (const el of host.querySelectorAll<HTMLElement>(".col-hot")) el.classList.remove("col-hot");
  if (next) {
    for (const el of host.querySelectorAll<HTMLElement>(`[data-col="${CSS.escape(next)}"]`)) el.classList.add("col-hot");
  }
  const peek = host.querySelector<HTMLElement>(".sk-col-peek");
  if (!peek) return;
  const col = next && book ? book.agents.find((a) => a.who === next) : undefined;
  if (col) {
    const colColor = agentColor(col.who);
    peek.style.setProperty("--col-who", colColor);
    peek.innerHTML = `<i aria-hidden="true"></i><span>${esc(agentName(col.who))}</span><code>~/${esc(col.dir)}</code>`;
    peek.classList.add("on");
  } else {
    peek.classList.remove("on");
    peek.innerHTML = "";
  }
}

function cellTooltip(skill: Skill, col: AgentCol, kind: CellKind, via?: string, link?: boolean): string {
  const name = agentName(col.who);
  if (kind === "absent") return t("{name} 尚未安装，未找到目录 ~/{dir}", { name, dir: col.dir });
  if (kind === "empty") return t("{name} 未启用，点击启用", { name });
  if (kind === "via") return t("从 ~/{dir} 读取，不能单独关闭；请关闭该目录中的副本", { dir: via ?? "" });
  if (kind === "diff-via") return t("从 ~/{dir} 读取且内容与主份不同，不能单独关闭；点技能名统一版本", { dir: via ?? "" });
  if (kind === "diff-own") return t("{name} 的本地副本与主份内容不同，点击关闭或点技能名统一版本", { name });
  return link ? t("{name} 已启用（软链接），点击关闭", { name }) : t("{name} 已启用（本地副本），点击关闭", { name });
}

function cellAria(skill: Skill, col: AgentCol, kind: CellKind, via?: string): string {
  const name = agentName(col.who);
  if (kind === "absent") return t("{skill}，{name}，未安装", { skill: skill.name, name });
  if (kind === "empty") return t("{skill}，{name}，未启用", { skill: skill.name, name });
  if (kind === "via") return t("{skill}，{name}，经由 ~/{dir} 读取，不能单独关闭", { skill: skill.name, name, dir: via ?? "" });
  if (kind === "diff-via") return t("{skill}，{name}，经由 ~/{dir} 读取且内容不同，不能单独关闭", { skill: skill.name, name, dir: via ?? "" });
  if (kind === "diff-own") return t("{skill}，{name}，内容与主份不同", { skill: skill.name, name });
  return t("{skill}，{name}，已启用", { skill: skill.name, name });
}

function renderDetail(skill: Skill, cols: AgentCol[]): string {
  const miss = book ? missingAgents(skill, book.agents) : [];
  const syncing = syncingOne.has(skill.name);
  const copies = distinctCopies(skill);
  const entry = reads.get(skill.name);
  const dn = detailNotice.get(skill.name);
  const homeShort = shortenHome(skill.home);

  const metaParts: string[] = [];
  if (skill.version) metaParts.push(`<span>${esc(t("版本 {v}", { v: skill.version }))}</span>`);
  metaParts.push(`<span>${esc(t("{n} 个文件", { n: skill.files }))}</span>`);
  metaParts.push(`<span>${esc(formatBytes(skill.size))}</span>`);
  metaParts.push(`<code title="${esc(skill.home)}">${esc(homeShort)}</code>`);

  const unifyHtml = skill.differ
    ? `<div class="sk-unify">
        <div class="sk-unify-head">${esc(t("各目录副本内容不一致"))}</div>
        <p class="sk-unify-note">${esc(t("统一后会以所选版本为准，其余真实副本会移至备份目录（skills-off），不会删除"))}</p>
        <div class="sk-copies">${copies.map((c) => {
          const names = c.whos.map((w) => agentName(w)).join(" / ");
          const tag = c.isMain ? t("主份") : c.same ? t("与主份一致") : t("内容不同");
          const kindLabel = c.link ? t("软链接") : t("独立副本");
          const busy = unifying === skill.name;
          return `<div class="sk-copy">
            <span class="sk-copy-who">${agentIcon(c.who, 16)}<span>${esc(names)}</span></span>
            <code class="sk-copy-path" title="${esc(c.dir)}">${esc(shortenHome(c.dir))}</code>
            <span class="sk-copy-tag${c.same ? "" : " amber"}">${esc(tag)} · ${esc(kindLabel)}</span>
            <button type="button" class="btn" data-sk="unify" data-name="${esc(skill.name)}" data-from="${esc(c.who)}"${busy ? " disabled" : ""}>${esc(busy ? t("正在统一") : t("以这份为准"))}</button>
          </div>`;
        }).join("")}</div>
      </div>`
    : "";

  const dnHtml = dn
    ? `<div class="sk-d-notice${dn.kind === "err" ? " err" : ""}">${esc(dn.text)}${dn.moved ? ` <code title="${esc(dn.moved)}">${esc(shortenHome(dn.moved))}</code>` : ""}</div>`
    : "";

  let docHtml = "";
  if (!entry || entry.state === "loading") {
    docHtml = `<p class="sk-d-desc muted">${esc(t("正在读取 SKILL.md"))}</p>`;
  } else if (entry.state === "err") {
    docHtml = `<div class="sk-d-notice err">${esc(t("无法读取 SKILL.md：{why}", { why: entry.error ?? "" }))} <button type="button" class="lk" data-sk="reread" data-name="${esc(skill.name)}">${esc(t("重试"))}</button></div>`;
  } else {
    // 保留 SKILL.md 全文；开头的 YAML frontmatter 在 md() 里会把收尾 --- 混进段落，转成 yaml 代码块更易读。
    const raw = entry.text ?? "";
    const formatted = raw.replace(/^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/, "```yaml\n$1\n```\n\n");
    docHtml = `<div class="say sk-md">${md(formatted,true)}</div>`;
  }

  return `<tr class="sk-detail-row"><td colspan="${cols.length + 1}"><div class="sk-detail">
    <div class="sk-d-top">
      <div class="sk-d-info">
        <p class="sk-d-desc${skill.desc ? "" : " muted"}">${esc(skill.desc || t("暂无说明"))}</p>
        <div class="sk-d-meta">${metaParts.join("")}</div>
      </div>
      <div class="sk-d-acts">
        ${!miss.length && skill.differ ? "" : `<button type="button" class="btn${miss.length ? " ink" : ""}" data-sk="sync1" data-name="${esc(skill.name)}"${!miss.length || syncing ? " disabled" : ""}>${esc(syncing ? t("正在同步") : miss.length ? t("同步到全部") : t("已同步到全部"))}</button>`}
        <button type="button" class="ib" data-sk="toggle" data-name="${esc(skill.name)}" aria-label="${esc(t("收起详情"))}" title="${esc(t("收起"))}">${ic("close")}</button>
      </div>
    </div>
    ${unifyHtml}
    ${dnHtml}
    <div class="sk-doc">
      <div class="sk-doc-label">SKILL.md</div>
      ${docHtml}
    </div>
  </div></td></tr>`;
}

// “本机”展示可选来源。只有进入管理模式才会修改任何原生目录。
const freshFilter = (): LocalFilter => ({ source: "", status: "all", differ: false, scope: "global" });
let localFilter = freshFilter();
let localQuery = "";
let managing = false, selecting = false;
type Picked = { name: string; who: string };
type Target = { scope: SkillScope; project?: string };
type Undo = Picked & { on: boolean; target: Target };
let dragging: Picked | undefined, undoPick: Undo | undefined;
let replacing: (Picked & { old: string; target: Target; folder?: { path: string; conflict: SkillConflict } }) | undefined;
let inspecting: (Picked & {text?:string}) | undefined;
let scope: SkillScope = "global";

const currentProject = () => S.project || "";
const currentScope = () => ({ scope, ...(scope === "project" && currentProject() ? { project: currentProject() } : {}) });
const matchesTarget = (x: Pick<SkillSelection, "scope" | "project">, target: Target) => (x.scope ?? "global") === target.scope && x.project === target.project;
const isTargetSelection = (x: SkillSelection) => matchesTarget(x, currentScope());

async function inspect(pick:Picked) {
  if (inspecting?.who === pick.who && inspecting.name === pick.name) {
    inspecting = undefined; redrawSkills(); return;
  }
  inspecting = pick;
  redrawSkills();
  try {
    const doc = await call("skills.read",pick);
    if (inspecting === pick) inspecting.text = doc.text;
  } catch (err) { if (inspecting === pick) inspecting.text = errMsg(err); }
  if (host && inspecting === pick) redrawSkills();
}
const selected = () => book?.selected ?? [];

function sourceName(who: string) {
  const suffix = who.indexOf(":");
  return agentName(who) + (suffix < 0 ? "" : " · ~/" + who.slice(suffix + 1));
}

const foldedSources = new Set<string>();
function localRows(local: ReturnType<typeof localSkills> | null) {
  if (!local) return renderMatrix();
  if (!book?.skills.length || !local.total) return `<div class="sk-state">
    <h3>${book?.skills.length ? t("本机没有可用的技能来源") : t("本机尚未发现技能")}</h3>
    <button type="button" class="btn" data-sk="reload">${t("重新扫描")}</button>
  </div>`;
  if (!local.rows.length) return `<div class="sk-state">
    <h3>${esc(t("没有匹配的技能"))}</h3>
    <button type="button" class="btn" data-sk="reset">${esc(t("清除筛选"))}</button>
  </div>`;

  const groups = new Map<string, { count: number; first: number; active: number }>();
  if (!query.trim()) local.rows.forEach(({ name, added }, i) => {
    const group = groups.get(name) ?? { count: 0, first: i, active: i };
    group.count++;
    if (added) group.active = i;
    groups.set(name, group);
  });
  return local.rows.map(({ name, who, root, added, stale, pick, differ, desc, version }, i) => {
    const group = groups.get(name);
    const folded = group && group.count > 1 && foldedSources.has(name);
    if (folded && i !== group.active) return "";
    const fold = group && group.count > 1 && i === (folded ? group.active : group.first)
      ? `<button type="button" class="sk-group" data-sk="sources" data-name="${esc(name)}" aria-expanded="${!folded}">${ic("down")}${t("{n} 个来源", { n: group.count })}</button>` : "";
    const peek = inspecting?.who === who && inspecting.name === name;
    const action = stale ? t("刷新副本") : added ? t("已加入") : pick ? t("换用此来源") : t("加入");
    const source = sourceName(who);
    const path = shortenHome(root);
    const info = desc || path;
    const identity = `data-name="${esc(name)}" data-who="${esc(who)}"`;
    return `<div class="sk-option" ${identity} draggable="${!added && !selecting}">
      <i class="sk-grip" aria-hidden="true"></i>
      <div class="sk-info">
        <div class="sk-title">
          <button class="sk-view" type="button" aria-expanded="${peek}" data-sk="inspect" ${identity}
            aria-label="${esc(name + " · " + source)}" title="${esc(name + " · " + path)}">${highlight(name)}</button>
          ${version ? `<span class="sk-version" title="${esc(version)}">${highlight(version)}</span>` : ""}
          ${fold}
          ${differ ? `<span class="sk-different">${esc(t("同名多版本"))}</span>` : ""}
        </div>
        <div class="sk-description" title="${esc(info)}">${highlight(info)}</div>
      </div>
      <span class="sk-origin" title="${esc(source + " · " + path)}">${agentIcon(who, 17)}<span>${highlight(source)}</span></span>
      <button type="button" class="btn${added ? " sk-added" : stale ? " sk-stale" : ""}" data-sk="choose" ${identity}
        aria-label="${esc(action + " " + name + " " + source)}"${added || selecting ? " disabled" : ""}>${added ? ic("check") : ""}${esc(action)}</button>
    </div>${peek ? `<div class="sk-document"><small>${esc(path)}</small><pre tabindex="0">${esc(inspecting?.text ?? t("正在读取…"))}</pre></div>` : ""}`;
  }).join("");
}

function replacementQuestion() {
  if (!replacing) return "";
  return `<div class="sk-change" role="alert"><span>${esc(t("「{name}」从 {old} 换成 {next}？",{name:replacing.name, old:sourceName(replacing.old), next:sourceName(replacing.who)}))}</span>
    <button type="button" class="btn" data-sk="keep">${esc(t("取消"))}</button>
    <button type="button" class="btn ink" data-sk="replace">${esc(t("更换来源"))}</button></div>`;
}

function shelf() {
  const list = selected().filter(isTargetSelection);
  const buttons = list.map(x => {
    const state = selectionState(x), label = x.name + " · " + sourceName(x.who), attrs = `data-name="${esc(x.name)}" data-who="${esc(x.who)}"`;
    const meta = [x.scope === "project" ? t("当前项目") : t("所有项目"), x.version ? t("版本 {v}", { v: x.version }) : "", x.sourceVersion ? t("来源版本 {v}", { v: x.sourceVersion.slice(0, 24) }) : "", x.hash ? t("哈希 {h}", { h: x.hash.slice(0, 12) }) : ""].filter(Boolean).join(" · ");
    const status = state.selected ? t("高优先级") : state.status === "missing" ? t("来源已消失") : t("已失效");
    return `<div class="sk-picked${!state.selected ? " expired" : ""}" title="${esc(label + " · " + meta)}">
      ${agentIcon(x.who,16)}<span>${esc(x.name)}<small>${esc(sourceName(x.who) + " · " + status)}</small><small>${esc(meta)}</small></span>
      ${!state.selected ? `<button type="button" data-sk="refresh" ${attrs} title="${esc(t("刷新副本"))}" aria-label="${esc(t("刷新副本")+" "+label)}"${selecting ? " disabled" : ""}>${ic("refresh")}</button>` : ""}
      <button type="button" data-sk="unpick" ${attrs} title="${esc(t("撤销加入"))}" aria-label="${esc(t("撤销加入")+" "+label)}"${selecting ? " disabled" : ""}>${ic("close")}</button>
    </div>`;
  }).join("");
  const audit = (book?.audit ?? []).filter(x => x.status === "revoked" && isTargetSelection(x));
  const auditHtml = audit.length
    ? fold("audit", `${esc(t("审计"))} <b>${audit.length}</b>`, `<div class="sk-audit-list">${audit.map(x => {
          const scopeLabel = x.scope === "project" ? t("当前项目") : t("所有项目");
          const meta = [scopeLabel, x.version ? t("版本 {v}", { v: x.version }) : "", x.sourceVersion ? t("来源版本 {v}", { v: x.sourceVersion.slice(0, 24) }) : "", x.hash ? t("哈希 {h}", { h: x.hash.slice(0, 12) }) : ""].filter(Boolean).join(" · ");
          return `<div class="sk-audit-row"><span>${esc(x.name)}<small>${esc(sourceName(x.who))}</small></span><small>${esc(meta)} · ${esc(t("已撤销"))}</small></div>`;
        }).join("")}</div>`, false, "sk-audit")
    : "";
  return `<div class="sk-caption"><strong>${ic("skills")}${esc(t("公共区"))}<b>${list.filter(x=>x.available).length}</b></strong>
    <span>${esc(t("加入清单的技能，所有 agent 都能用"))}</span>
    ${undoPick ? `<button type="button" data-sk="undoPick" class="btn" title="${esc(undoPick.name)}">${esc(t("撤销"))}</button>` : ""}</div>
    ${replacementQuestion()}<div class="sk-tray">${buttons || `<div class="sk-invite">${ic("down")}<span>${esc(t("把技能拖到这里，或点「加入」。清单为空时不启用任何技能。"))}</span></div>`}</div>${auditHtml}`;
}
function choiceFocus(pick: Picked, added: boolean) {
  if (!host || managing) return;
  const identity = `[data-name="${CSS.escape(pick.name)}"][data-who="${CSS.escape(pick.who)}"]`;
  const next = host.querySelector<HTMLElement>(`[data-sk="${added ? "inspect" : "choose"}"]${identity}:enabled`)
    ?? host.querySelector<HTMLElement>(`[data-sk="unpick"]${identity}:enabled`)
    ?? host.querySelector<HTMLElement>("#sk-q");
  next?.focus({preventScroll:true}); next?.scrollIntoView({block:"nearest"});
}
function cancelChange() {
  if (!replacing) return;
  const pick = replacing;
  replacing = undefined; redrawSkills(); choiceFocus(pick,false);
}

async function setChoice(pick: Picked, on: boolean, force = false, undo?: Undo) {
  if (selecting || !pick.who) return;
  const target = undo?.target ?? currentScope();
  const old = selected().find(x => x.name === pick.name && matchesTarget(x, target));
  if (on && old && !force) {
    replacing = { ...pick, old: old.who, target };
    redrawSkills();
    host?.querySelector<HTMLElement>('[data-sk="keep"]')?.focus();
    return;
  }
  const root = host, first = document.activeElement, keyboard = first?.matches("button:focus-visible") ?? false;
  selecting = true; replacing = undefined;
  root?.setAttribute("aria-busy","true");
  let saved = false;
  try {
    const res = await call("skills.set", { name: pick.name, who: "shoal:" + pick.who, on, ...target, ...(force && on ? { refresh: true } : {}) });
    if (!res.ok) throw new Error(res.note);
    // 失效项的原路径不在快照里，按 who 重新加入可能授权另一个目录。
    if (undo || (!on && !old?.available)) undoPick = undefined;
    else if (old?.available) undoPick = { name: old.name, who: old.who, on: true, target };
    else undoPick = { name: pick.name, who: pick.who, on: false, target };
    await fetchList(true);
    saved = true;
  } catch (err) { toast((err as Error).message); }
  finally {
    selecting = false; root?.removeAttribute("aria-busy");
    redrawSkills();
    if (root && root === host && !managing) {
      if (saved && on) {
        const chip = root.querySelector<HTMLElement>(`.sk-picked [data-name="${CSS.escape(pick.name)}"]`)?.parentElement;
        chip?.scrollIntoView({block:"nearest"});
        if (!matchMedia("(prefers-reduced-motion: reduce)").matches) chip?.animate([{opacity:0,transform:"translateY(-5px)"},{opacity:1,transform:"none"}],{duration:230,easing:"cubic-bezier(.2,.7,.2,1)"});
      }
      if (keyboard && (document.activeElement === first || document.activeElement?.matches("body,#sk-q"))) choiceFocus(pick,saved && on);
    }
  }
}

async function refreshPick(pick: Picked) {
  const old = selected().find((x) => x.name === pick.name && isTargetSelection(x));
  if (!old) return;
  await setChoice({ name: pick.name, who: old.who }, true, true);
}
function onStartSkill(e: DragEvent) {
  const el = (e.target as Element).closest<HTMLElement>(".sk-option[draggable=true]");
  if (!el || !e.dataTransfer) return;
  dragging = { name: el.dataset.name!, who: el.dataset.who! };
  e.dataTransfer.setData("text/plain", dragging.name);
  e.dataTransfer.effectAllowed = "copy"; host?.classList.add("sk-drag");
}
function stopDrag() { dragging = undefined; host?.classList.remove("sk-drag","sk-over"); }

function renderMatrix(): string {
  if (loading && !book) {
    return `<div class="sk-skeleton" aria-busy="true" aria-label="${esc(t("正在扫描本机技能"))}">
      ${Array.from({ length: 8 }, (_, i) => `<div class="sk-skel-row"><i style="width:${120 + ((i * 37) % 90)}px"></i><i style="width:12px"></i><i style="width:12px"></i><i style="width:12px"></i><i style="width:12px"></i></div>`).join("")}
    </div>`;
  }
  if (loadError && !book) {
    return `<div class="sk-state" role="alert">
      <h3>${esc(t("无法读取技能列表"))}</h3>
      <p>${esc(loadError)}</p>
      <button type="button" class="btn ink" data-sk="reload">${esc(t("重试"))}</button>
    </div>`;
  }
  if (!book || !book.skills.length) {
    return `<div class="sk-state">
      <h3>${esc(t("本机尚未发现技能"))}</h3>
      <p>${esc(t("可将本机 Harness 的技能文件夹拖到这里，或点击「添加技能」导入公共目录"))}</p>
      <button type="button" class="btn ink" data-sk="add">${esc(t("添加技能"))}</button>
    </div>`;
  }

  const cols = orderAgents(book.agents);
  const rows = filterSkills(book, query, filter);

  if (!rows.length) {
    return `<div class="sk-state">
      <h3>${esc(t("没有匹配的技能"))}</h3>
      <p>${esc(query.trim() ? t("未找到包含「{q}」的技能", { q: query.trim() }) : t("当前筛选条件下没有技能"))}</p>
      <button type="button" class="btn" data-sk="reset">${esc(t("清除筛选"))}</button>
    </div>`;
  }

  let sepShared = false;
  let sepMissing = false;
  const colFlags = cols.map((c) => {
    let sep = false;
    if (c.shared && c.here && !sepShared) { sep = true; sepShared = true; }
    else if (!c.here && !sepMissing) { sep = true; sepMissing = true; }
    return sep;
  });

  const headCols = cols
    .map((c, ci) => {
      const name = agentName(c.who);
      const colColor = agentColor(c.who);
      const tip = c.shared
        ? t("公共文件夹（~/{dir}），多家可直接读取", { dir: c.dir })
        : c.here
          ? `${name} · ~/${c.dir}`
          : t("{name}（未安装，~/{dir}）", { name, dir: c.dir });
      const cls = `sk-col-agent${colFlags[ci] ? " sk-sep" : ""}${!c.here ? " sk-dim" : ""}`;
      return `<th scope="col" class="${cls}" data-col="${esc(c.who)}" style="--col-who:${colColor}" title="${esc(tip)}" aria-label="${esc(name)}"><div class="sk-head-agent">${agentIcon(c.who, 20)}</div></th>`;
    })
    .join("");

  const bodyRows = rows
    .map((skill, ri) => {
      const isOpen = expanded === skill.name;
      const nameTip = [skill.name, skill.version ? `v${skill.version}` : "", skill.desc].filter(Boolean).join(" — ");
      const cells = cols
        .map((c, ci) => {
          const st = cellState(skill, c.who, c.here);
          const colColor = agentColor(c.who);
          const key = cellKey(skill.name, c.who);
          const isSaving = pending.has(key);
          const blocked = st.kind === "absent" || st.kind === "via" || st.kind === "diff-via";
          const tip = cellTooltip(skill, c, st.kind, st.at?.via, st.at?.link);
          const aria = cellAria(skill, c, st.kind, st.at?.via);
          const pressed = st.kind === "own" || st.kind === "via" || st.kind === "diff-own" || st.kind === "diff-via";
          const tdCls = `sk-col-agent${colFlags[ci] ? " sk-sep" : ""}${!c.here ? " sk-dim" : ""}`;
          return `<td class="${tdCls}" data-col="${esc(c.who)}" style="--col-who:${colColor}">
            <button type="button" class="sk-cell${isSaving ? " saving" : ""}" data-sk="cell" data-name="${esc(skill.name)}" data-who="${esc(c.who)}" data-grid-r="${ri}" data-grid-c="${ci + 1}" aria-pressed="${pressed}"${blocked ? ' aria-disabled="true"' : ""} aria-label="${esc(aria)}" title="${esc(tip)}" style="--who:${colColor}"><i class="sk-px ${st.kind}" aria-hidden="true"></i></button>
          </td>`;
        })
        .join("");

      const mainRow = `<tr class="sk-row${isOpen ? " open" : ""}" data-skill="${esc(skill.name)}">
        <td class="sk-col-name">
          <button type="button" class="sk-name-btn" data-sk="toggle" data-name="${esc(skill.name)}" data-grid-r="${ri}" data-grid-c="0" aria-expanded="${isOpen}" title="${esc(nameTip)}">
            <span class="sk-chev" aria-hidden="true">${ic("right")}</span>
            <span class="sk-name-txt">${highlight(skill.name)}</span>
            ${skill.differ ? `<i class="sk-diff-flag" title="${esc(t("内容不一致"))}" aria-hidden="true"></i>` : ""}
            ${skill.version ? `<span class="sk-ver">${highlight(skill.version)}</span>` : ""}
          </button>
        </td>
        ${cells}
      </tr>`;

      return isOpen ? mainRow + renderDetail(skill, cols) : mainRow;
    })
    .join("");

  return `<table class="sk-table" aria-label="${esc(t("技能矩阵"))}">
    <thead><tr><th scope="col" class="sk-col-name">${esc(t("技能"))}</th>${headCols}</tr></thead>
    <tbody>${bodyRows}</tbody>
  </table>`;
}

function captureFocus(): { key: string; caret?: [number, number] } | null {
  if (!host) return null;
  const a = document.activeElement as HTMLElement | null;
  if (!a || !host.contains(a)) return null;
  if (a.id) {
    const caret: [number, number] | undefined =
      a instanceof HTMLInputElement && a.selectionStart !== null && a.selectionEnd !== null
        ? [a.selectionStart, a.selectionEnd]
        : undefined;
    return { key: `#${CSS.escape(a.id)}`, caret };
  }
  if (a.dataset.sk && a.dataset.name && a.dataset.who) {
    return { key: `[data-sk="${a.dataset.sk}"][data-name="${CSS.escape(a.dataset.name)}"][data-who="${CSS.escape(a.dataset.who)}"]` };
  }
  if (a.dataset.sk === "toggle" && a.dataset.name) {
    return { key: `.sk-name-btn[data-name="${CSS.escape(a.dataset.name)}"]` };
  }
  if (a.dataset.sk) {
    const extra = a.dataset.v ? `[data-v="${CSS.escape(a.dataset.v)}"]` : a.dataset.name ? `[data-name="${CSS.escape(a.dataset.name)}"]` : "";
    return { key: `[data-sk="${CSS.escape(a.dataset.sk)}"]${extra}` };
  }
  return null;
}

const rendered = new WeakMap<HTMLElement,string>();
function setSlot(el: HTMLElement | null, html: string): boolean {
  if (!el || rendered.get(el) === html) return false;
  el.innerHTML = html;
  rendered.set(el,html);
  return true;
}

export function redrawSkills() {
  if (!host) return;
  // 壳子只建一次，搜索框 #sk-q 常驻 DOM，输入与中文拼音组词不会被重绘打断。
  if (!host.querySelector(".sk-shell")) {
    host.innerHTML = `<div class="sk-shell">
      <header class="sk-head pg-head"></header>
      <p class="sk-sum pg-sub" role="status"></p>
      <div class="sk-tools">
        <label class="sk-search">
          ${ic("search")}
          <input id="sk-q" type="search" autocomplete="off">
          <button type="button" class="sk-clear" data-sk="clearq" hidden>${ic("close")}</button>
        </label>
        <div class="sk-scope sk-choice" data-choice="scope"><button type="button" class="sk-select" id="sk-scope" data-sk="choiceToggle" data-choice="scope" aria-haspopup="listbox" aria-expanded="false"><span></span>${ic("down")}</button><div class="sk-choice-menu" role="listbox" data-choice-menu="scope" hidden></div></div>
        <div class="sk-source sk-choice" data-choice="source"><button type="button" class="sk-select" id="sk-source" data-sk="choiceToggle" data-choice="source" aria-haspopup="listbox" aria-expanded="false"><span></span>${ic("down")}</button><div class="sk-choice-menu" role="listbox" data-choice-menu="source" hidden></div></div>
        <div class="seg" role="group" data-sk-slot="filters"></div>
        <div class="sk-local-tools"></div>
        <div class="sk-actions" data-sk-slot="actions"></div>
      </div>
      <div data-sk-slot="bars"></div>
      <div class="sk-legend" aria-hidden="true" data-sk-slot="legend"></div>
      <div class="sk-scroll"></div>
      <section class="sk-shelf" aria-live="polite"></section>
    </div>`;
    attachResizeObserver();
  }

  const sc = host.querySelector<HTMLElement>(".sk-scroll")!;
  const scrollTop = sc.scrollTop;
  const scrollLeft = sc.scrollLeft;
  const focus = captureFocus();

  if (!managing && scope === "project" && !currentProject()) scope = "global";
  if (!managing) { localFilter.scope = scope; localFilter.project = scope === "project" ? currentProject() : undefined; }
  if (replacing && !matchesTarget(currentScope(), replacing.target)) replacing = undefined;
  const local = !managing && book ? localSkills(book, query, localFilter) : null;
  const totalSkills = book?.skills.length ?? 0;
  const totalAgents = book ? realAgents(book.agents).length : 0;
  const syncInfo = managing && book ? countSyncWrites(book) : { skills: 0, writes: 0 };
  const diffCount = managing && book ? book.skills.filter((s) => s.differ).length : 0;

  setSlot(
    host.querySelector<HTMLElement>(".sk-head"),
    pageHeadRow(S.side, t("技能"), `<button type="button" class="btn" data-sk="manage">${esc(managing ? t("返回群游清单") : t("管理本机目录"))}</button>`),
  );

  const summaryHtml = !book
    ? esc(loading ? t("正在扫描本机技能") : t("技能列表暂不可用"))
    : local ? `<strong>${esc(t("本机技能 · 显示 {shown} / {total} 项", { shown: local.rows.length, total: local.total }))}</strong>
        <span>${esc(t("每个来源单列，加入清单不会改动本机目录。"))}</span>`
    : `${esc(t("{n} 个技能", { n: totalSkills }))} · ${esc(t("{n} 个 agent", { n: totalAgents }))} · ${
        syncInfo.skills > 0
          ? `<span class="amber">${esc(t("{n} 项未同步", { n: syncInfo.skills }))}</span>`
          : esc(t("均已同步"))
      }${diffCount > 0 ? ` · <span class="amber">${esc(t("{n} 项内容不一致", { n: diffCount }))}</span>` : ""}`;
  setSlot(host.querySelector<HTMLElement>(".sk-sum"), summaryHtml);

  const qInput = host.querySelector<HTMLInputElement>("#sk-q");
  if (qInput) {
    if (!composing && qInput.value !== query) qInput.value = query;
    qInput.placeholder = t("搜索技能名或说明");
    qInput.setAttribute("aria-label", t("搜索技能"));
  }
  const clearBtn = host.querySelector<HTMLButtonElement>(".sk-clear");
  if (clearBtn) {
    clearBtn.hidden = !query;
    clearBtn.setAttribute("aria-label", t("清除搜索"));
  }

  const tray = host.querySelector<HTMLElement>(".sk-shelf")!;
  tray.hidden = managing || !book;
  if (!tray.hidden) setSlot(tray, shelf());

  const source = host.querySelector<HTMLButtonElement>("#sk-source")!;
  source.parentElement!.hidden = managing;
  const scopeSelect = host.querySelector<HTMLButtonElement>("#sk-scope")!;
  scopeSelect.parentElement!.hidden = managing;
  if (!managing) {
    const hasProject = !!currentProject();
    scopeSelect.setAttribute("aria-label", t("技能范围"));
    if (!hasProject && scope === "project") scope = "global";
    const scopeOptions = [{ value: "global", label: t("所有项目") }, { value: "project", label: hasProject ? t("当前项目") : t("当前项目未选择"), disabled: !hasProject }];
    const scopeMenu = host.querySelector<HTMLElement>('[data-choice-menu="scope"]')!;
    setSlot(scopeSelect.querySelector<HTMLSpanElement>("span"), esc(scopeOptions.find(x => x.value === scope)?.label ?? t("所有项目")));
    setSlot(scopeMenu, scopeOptions.map(x => `<button type="button" role="option" data-sk="choiceOption" data-choice="scope" data-v="${x.value}" aria-selected="${scope === x.value}"${x.disabled ? " disabled" : ""}>${esc(x.label)}${scope === x.value ? ic("check") : ""}</button>`).join(""));
  }
  if (!managing) {
    source.setAttribute("aria-label", t("技能来源"));
    const options = local?.sources ?? [];
    if (localFilter.source && !options.includes(localFilter.source)) options.push(localFilter.source);
    const sourceOptions = [{ value: "", label: t("全部来源") }, ...options.sort().map(who => ({ value: who, label: sourceName(who) }))];
    const sourceMenu = host.querySelector<HTMLElement>('[data-choice-menu="source"]')!;
    setSlot(source.querySelector<HTMLSpanElement>("span"), esc(sourceOptions.find(x => x.value === localFilter.source)?.label ?? t("全部来源")));
    source.title = localFilter.source ? sourceName(localFilter.source) : t("全部来源");
    setSlot(sourceMenu, sourceOptions.map(x => `<button type="button" role="option" data-sk="choiceOption" data-choice="source" data-v="${esc(x.value)}" aria-selected="${localFilter.source === x.value}">${esc(x.label)}${localFilter.source === x.value ? ic("check") : ""}</button>`).join(""));
  }
  const filters = managing ? [
    ["all", t("全部")],
    ["unsynced", syncInfo.skills ? `${t("未同步")} ${syncInfo.skills}` : t("未同步")],
    ["differ", diffCount ? `${t("内容不一致")} ${diffCount}` : t("内容不一致")],
  ] : [["all", t("全部")], ["added", t("已加入")], ["missing", t("未加入")]];
  const filterSlot = host.querySelector<HTMLElement>('[data-sk-slot="filters"]')!;
  filterSlot.setAttribute("aria-label", t("筛选技能"));
  setSlot(filterSlot, filters.map(([v, label]) =>
    `<button type="button" aria-pressed="${(managing ? filter : localFilter.status) === v}" data-sk="filter" data-v="${v}">${esc(label)}</button>`
  ).join(""));
  const localTools = host.querySelector<HTMLElement>(".sk-local-tools")!;
  localTools.hidden = managing;
  const filtered = query || localFilter.source || localFilter.status !== "all" || localFilter.differ;
  setSlot(localTools, `<button type="button" class="btn" data-sk="differ" aria-pressed="${localFilter.differ}">${esc(t("同名多版本"))}</button>
    <button type="button" class="sk-reset" data-sk="reset"${filtered ? "" : " disabled"}>${esc(t("清除筛选"))}</button>`);

  // 全部同步仍按整本清单执行，不能让筛选隐藏其中一部分写入目标。
  const hiddenWrites = managing && book && (query.trim() || filter === "differ") &&
    countSyncWrites({ agents: book.agents, skills: filterSkills(book, query, filter) }).skills < syncInfo.skills;
  const syncAllLabel = syncingAll && syncProgress
    ? t("正在同步 {done}/{total}", { done: syncProgress.done, total: syncProgress.total })
    : syncInfo.skills > 0
      ? t("全部同步（{n}）", { n: syncInfo.skills })
      : t("全部同步");
  const actions = host.querySelector<HTMLElement>('[data-sk-slot="actions"]')!;
  actions.hidden = !managing;
  setSlot(actions, managing ?
    `<button type="button" class="btn" data-sk="add"${addingBusy ? " disabled" : ""}>${ic("plus")}${esc(t("添加技能"))}</button>` +
      `<button type="button" class="btn${syncInfo.skills > 0 ? " ink" : ""}" data-sk="syncAll"${hiddenWrites ? ` disabled title="${esc(t("清除筛选后可全部同步"))}"` : !book || syncInfo.skills === 0 || syncingAll ? " disabled" : ""}>${esc(syncAllLabel)}</button>` : "",
  );

  const confirmHtml = confirmSyncAll && book && syncInfo.writes > 0
    ? `<div class="sk-strip" role="region" aria-label="${esc(t("确认全部同步"))}">
        <span class="sk-strip-msg">${esc(t("将为 {skills} 个技能写入 {writes} 个软链接，不覆盖已有真实文件夹", { skills: syncInfo.skills, writes: syncInfo.writes }))}</span>
        <button type="button" class="btn ink" data-sk="syncAllDo"${syncingAll ? " disabled" : ""}>${esc(t("确认同步"))}</button>
        <button type="button" class="btn" data-sk="syncAllNo"${syncingAll ? " disabled" : ""}>${esc(t("取消"))}</button>
      </div>`
    : "";

  const addHtml = addingOpen
    ? `<div class="sk-strip">
        <form class="sk-addform" data-sk-form="add">
          <input id="sk-add-path" type="text" value="${esc(addingPath)}" placeholder="${esc(t("输入本机 Harness 技能文件夹绝对路径，例如 /Users/name/my-skill"))}" aria-label="${esc(t("技能文件夹路径"))}" autocomplete="off"${addingBusy ? " disabled" : ""}>
          <button type="submit" class="btn ink"${addingBusy ? " disabled" : ""}>${esc(addingBusy ? t("正在添加") : t("添加"))}</button>
          <button type="button" class="btn" data-sk="addCancel"${addingBusy ? " disabled" : ""}>${esc(t("取消"))}</button>
        </form>
      </div>`
    : "";

  const noticeHtml = notice
    ? `<div class="sk-strip${notice.kind === "err" ? " err" : ""}" role="${notice.kind === "err" ? "alert" : "status"}">
        <span class="sk-strip-msg">${esc(notice.text)}${notice.moved ? ` <code title="${esc(notice.moved)}">${esc(shortenHome(notice.moved))}</code>` : ""}</span>
        <button type="button" class="ib" data-sk="dismiss" aria-label="${esc(t("关闭提示"))}">${ic("close")}</button>
      </div>`
    : "";
  const warning = book?.skipped ? `<div class="sk-strip err" role="alert">${esc(t("已跳过 {n} 条格式异常的技能记录，原记录已保留", { n: book.skipped }))}</div>` : "";
  setSlot(host.querySelector<HTMLElement>('[data-sk-slot="bars"]'), warning + (managing ? replacementQuestion() : "") + confirmHtml + addHtml + noticeHtml);

  const legendSlot = host.querySelector<HTMLElement>('[data-sk-slot="legend"]');
  if (legendSlot) {
    legendSlot.hidden = !managing || !(book && book.skills.length);
    setSlot(
      legendSlot,
      `<span><i class="sk-px own" style="--who:var(--soft)"></i>${esc(t("已启用"))}</span>` +
        `<span><i class="sk-px via" style="--who:var(--soft)"></i>${esc(t("经由其他目录"))}</span>` +
        `<span><i class="sk-px diff-own"></i>${esc(t("内容不一致"))}</span>` +
        `<span><i class="sk-px empty"></i>${esc(t("未启用"))}</span>` +
        `<span class="sk-col-peek"></span>`,
    );
  }

  if (setSlot(sc, managing ? renderMatrix() : localRows(local))) {
    sc.scrollTop = scrollTop;
    sc.scrollLeft = scrollLeft;
    syncViewportVar();
  }
  if (hoverCol) applyHoverCol(hoverCol);
  if (focus && !host.contains(document.activeElement)) {
    const target = host.querySelector<HTMLElement>(focus.key);
    if (target && !target.matches(":disabled")) {
      target.focus({ preventScroll: true });
      if (focus.caret && target instanceof HTMLInputElement) target.setSelectionRange(...focus.caret);
    } else {
      qInput?.focus();
    }
  }
}

async function fetchList(silent = false) {
  const seq = ++loadSeq;
  if (!silent) {
    loading = true;
    loadError = "";
    redrawSkills();
  }
  try {
    const next = await call("skills.list", {});
    if (seq !== loadSeq || !host) return;
    book = next;
    loading = false;
    loadError = "";
    if (expanded && !next.skills.some((s) => s.name === expanded)) expanded = null;
    confirmSyncAll = false;
    redrawSkills();
    if (expanded) {
      const s = next.skills.find((x) => x.name === expanded);
      if (s) void ensureRead(s);
    }
  } catch (e) {
    if (seq !== loadSeq || !host) return;
    loading = false;
    const msg = errMsg(e);
    if (!book) loadError = msg;
    else notice = { kind: "err", text: t("刷新技能列表失败：{why}", { why: msg }) };
    redrawSkills();
  }
}

async function ensureRead(skill: Skill, force = false) {
  const cur = reads.get(skill.name);
  if (!force && cur && cur.mark === skill.mark && (cur.state === "ok" || cur.state === "loading")) return;
  reads.set(skill.name, { state: "loading", mark: skill.mark });
  redrawSkills();
  try {
    const res = await call("skills.read", { name: skill.name });
    if (!host) return;
    reads.set(skill.name, { state: "ok", text: res.text, mark: skill.mark });
    redrawSkills();
  } catch (e) {
    if (!host) return;
    reads.set(skill.name, { state: "err", error: errMsg(e), mark: skill.mark });
    redrawSkills();
  }
}

async function toggleCell(name: string, who: string, trigger: HTMLElement) {
  if (!book) return;
  const skill = book.skills.find((s) => s.name === name);
  const col = book.agents.find((a) => a.who === who);
  if (!skill || !col) return;

  const st = cellState(skill, who, col.here);
  if (st.kind === "absent") {
    toast(t("{name} 尚未安装，未找到目录 ~/{dir}", { name: agentName(who), dir: col.dir }));
    return;
  }
  if (st.kind === "via" || st.kind === "diff-via") {
    const msg = t("从 ~/{dir} 读取，不能单独关闭；请关闭该目录中的副本", { dir: st.at?.via ?? "" });
    notice = { kind: "info", text: msg };
    toast(msg);
    redrawSkills();
    return;
  }

  const key = cellKey(name, who);
  if (pending.has(key)) return;
  const nextOn = st.kind === "empty";
  const snapshot = book;
  if (!nextOn) {
    const linked = st.at?.link;
    const ok = await confirmDanger({
      title: t("在 {agent} 中关闭「{name}」？", { agent: agentName(who), name }),
      body: linked ? t("将移除该目录的技能链接，原文件保留。通过该链接读取的工具也将无法使用它。")
        : t("整个技能文件夹将移到 skills-off 备份目录。依赖这份副本的工具将无法再读取它。"),
      action: linked ? t("移除技能链接") : t("移到备份目录"), trigger,
    });
    if (!ok || !host || !managing || book !== snapshot || pending.has(key)) return;
  }
  pending.add(key);
  notice = null;
  book = applyOptimisticSet(book, name, who, nextOn);
  redrawSkills();

  try {
    const res = await call("skills.set", { name, who, on: nextOn });
    pending.delete(key);
    if (!res.ok) {
      book = snapshot;
      const reason = res.note || t("操作未完成");
      notice = { kind: "err", text: reason };
      toast(reason);
      redrawSkills();
      return;
    }
    if (res.moved) {
      notice = {
        kind: "info",
        text: t("已关闭 {agent} 中的「{skill}」，原副本已移至", { agent: agentName(who), skill: name }),
        moved: res.moved,
      };
      toast(t("已关闭 {agent} 中的「{skill}」，原副本已移至备份目录", { agent: agentName(who), skill: name }));
    }
    await fetchList(true);
  } catch (e) {
    pending.delete(key);
    book = snapshot;
    const reason = errMsg(e);
    notice = { kind: "err", text: reason };
    toast(reason);
    redrawSkills();
  }
}

async function syncOneSkill(name: string) {
  if (syncingOne.has(name)) return;
  syncingOne.add(name);
  detailNotice.delete(name);
  redrawSkills();
  try {
    const res = await call("skills.sync", { name });
    syncingOne.delete(name);
    const failed = res.list.filter((x) => !x.ok);
    if (failed.length) {
      const msg = failed.map((f) => `${agentName(f.who)}${t("：")}${f.note || t("未写入")}`).join(t("；"));
      detailNotice.set(name, { kind: "err", text: t("部分目录未同步：{why}", { why: msg }) });
      toast(t("部分目录未同步"));
    } else {
      const added = res.list.filter((x) => !x.note).length;
      const msg = added ? t("已同步到 {n} 个目录", { n: added }) : t("所有已安装的 agent 均已可读");
      detailNotice.set(name, { kind: "info", text: msg });
      toast(msg);
    }
    await fetchList(true);
  } catch (e) {
    syncingOne.delete(name);
    const msg = errMsg(e);
    detailNotice.set(name, { kind: "err", text: msg });
    toast(msg);
    redrawSkills();
  }
}

async function syncAllUnsynced() {
  if (!managing || !confirmSyncAll || !book || syncingAll) return;
  const targets = book.skills.filter((s) => isUnsynced(s, book!.agents));
  if (!targets.length) {
    confirmSyncAll = false;
    redrawSkills();
    return;
  }
  confirmSyncAll = false;
  syncingAll = true;
  syncProgress = { done: 0, total: targets.length };
  notice = null;
  redrawSkills();

  let written = 0;
  const failures: string[] = [];
  for (const s of targets) {
    try {
      const res = await call("skills.sync", { name: s.name });
      for (const item of res.list) {
        if (!item.ok) failures.push(`${s.name}/${agentName(item.who)}: ${item.note || t("未写入")}`);
        else if (!item.note) written++;
      }
    } catch (e) {
      failures.push(`${s.name}: ${errMsg(e)}`);
    }
    syncProgress = { done: syncProgress.done + 1, total: targets.length };
    redrawSkills();
  }

  syncingAll = false;
  syncProgress = null;
  if (failures.length) {
    notice = { kind: "err", text: t("已写入 {n} 个链接，另有 {fail} 项未完成（{detail}）", { n: written, fail: failures.length, detail: failures.slice(0, 3).join(t("；")) }) };
    toast(t("同步完成，{n} 项未写入", { n: failures.length }));
  } else {
    const msg = t("已同步 {skills} 个技能，写入 {n} 个链接", { skills: targets.length, n: written });
    notice = { kind: "info", text: msg };
    toast(msg);
  }
  await fetchList(true);
}

async function unifySkill(name: string, from: string) {
  if (unifying) return;
  unifying = name;
  detailNotice.delete(name);
  redrawSkills();
  try {
    const res = await call("skills.unify", { name, from });
    unifying = null;
    if (!res.ok) {
      const reason = res.note || t("统一未完成");
      detailNotice.set(name, { kind: "err", text: reason });
      toast(reason);
      redrawSkills();
      return;
    }
    if (res.moved) {
      detailNotice.set(name, {
        kind: "info",
        text: t("已统一为 {name} 的版本，旧副本已移至", { name: agentName(from) }),
        moved: res.moved,
      });
      toast(t("已统一为 {name} 的版本，旧副本已移至备份目录", { name: agentName(from) }));
    } else {
      const msg = t("已统一为 {name} 的版本，旧副本已移至备份目录（skills-off）", { name: agentName(from) });
      detailNotice.set(name, { kind: "info", text: msg });
      toast(msg);
    }
    reads.delete(name);
    await fetchList(true);
  } catch (e) {
    unifying = null;
    const reason = errMsg(e);
    detailNotice.set(name, { kind: "err", text: reason });
    toast(reason);
    redrawSkills();
  }
}

async function addSkillFromPath(folderPath: string, replace?: SkillConflict) {
  const p = folderPath.trim();
  if (!p || addingBusy) return;
  const target = currentScope();
  replacing = undefined;
  addingBusy = true;
  notice = null;
  redrawSkills();
  try {
    const res = await call("skills.add", { path: p, public: true, ...target, ...(replace ? { replace } : {}) });
    addingBusy = false;
    if (res.conflict) {
      replacing = { name: res.name, who: res.conflict.next, old: res.conflict.old, target, folder: { path: p, conflict: res.conflict } };
      redrawSkills();
      host?.querySelector<HTMLElement>('[data-sk="keep"]')?.focus();
      return;
    }
    undoPick = undefined;
    addingOpen = false;
    addingPath = "";
    expanded = res.name;
    const msg = t("已添加「{name}」至公共目录", { name: res.name });
    notice = { kind: "info", text: msg };
    toast(msg);
    await fetchList(true);
  } catch (e) {
    addingBusy = false;
    const reason = errMsg(e);
    notice = { kind: "err", text: reason };
    toast(reason);
    redrawSkills();
  }
}

async function pickSkillFolder() {
  if (shell?.pickFolder) {
    try {
      const picked = await shell.pickFolder({ title: t("选择本机 Harness 技能文件夹") });
      if (picked?.path) await addSkillFromPath(picked.path);
    } catch (e) {
      const reason = errMsg(e);
      notice = { kind: "err", text: reason };
      toast(reason);
      redrawSkills();
    }
    return;
  }
  addingOpen = !addingOpen;
  confirmSyncAll = false;
  redrawSkills();
  if (addingOpen) host?.querySelector<HTMLInputElement>("#sk-add-path")?.focus();
}

function updateFilters(focusSearch = false) {
  inspecting = replacing = undefined;
  stopDrag();
  confirmSyncAll = false;
  const sc = host?.querySelector<HTMLElement>(".sk-scroll");
  if (sc) sc.scrollTop = sc.scrollLeft = 0;
  redrawSkills();
  if (focusSearch) host?.querySelector<HTMLInputElement>("#sk-q")?.focus();
}

function closeChoiceMenus() {
  host?.querySelectorAll<HTMLElement>(".sk-choice-menu:not([hidden])").forEach(menu => { menu.hidden = true; });
  host?.querySelectorAll<HTMLButtonElement>(".sk-select[aria-expanded=true]").forEach(button => button.setAttribute("aria-expanded", "false"));
}

function toggleChoiceMenu(button: HTMLButtonElement) {
  const menu = host?.querySelector<HTMLElement>(`[data-choice-menu="${CSS.escape(button.dataset.choice ?? "")}"]`);
  if (!menu) return;
  const open = menu.hidden;
  closeChoiceMenus();
  menu.hidden = !open;
  button.setAttribute("aria-expanded", String(open));
  if (open) menu.querySelector<HTMLElement>('[aria-selected="true"]')?.focus({ preventScroll: true });
}

function onClick(e: Event) {
  const b = (e.target as HTMLElement).closest<HTMLElement>("[data-sk]");
  if (!b || !host) return;
  if (!b.closest(".sk-choice")) closeChoiceMenus();
  switch (b.dataset.sk) {
    case "choiceToggle":
      toggleChoiceMenu(b as HTMLButtonElement);
      return;
    case "choiceOption": {
      const kind = b.dataset.choice, value = b.dataset.v ?? "";
      closeChoiceMenus();
      if (kind === "scope") {
        scope = value === "project" && currentProject() ? "project" : "global";
        localFilter.scope = scope;
        localFilter.project = scope === "project" ? currentProject() : undefined;
      } else if (kind === "source") {
        localFilter.source = value;
      }
      updateFilters();
      return;
    }
    case "sources": {
      const name = b.dataset.name!;
      if (!foldedSources.delete(name)) foldedSources.add(name);
      redrawSkills();
      host?.querySelector<HTMLElement>(`[data-sk=sources][data-name="${CSS.escape(name)}"]`)?.focus({ preventScroll:true });
      return;
    }
    case "choose": {
      const pick = { name: b.dataset.name!, who: b.dataset.who! };
      if (b.classList.contains("sk-stale")) void refreshPick(pick);
      else void setChoice(pick, true);
      return;
    }
    case "refresh": void refreshPick({ name: b.dataset.name!, who: b.dataset.who! }); return;
    case "unpick": void setChoice({name:b.dataset.name!, who:b.dataset.who!}, false); return;
    case "replace":
      if (!replacing || !matchesTarget(currentScope(), replacing.target)) return cancelChange();
      if (replacing.folder) void addSkillFromPath(replacing.folder.path, replacing.folder.conflict);
      else void setChoice(replacing, true, true);
      return;
    case "keep": cancelChange(); return;
    case "undoPick": if (undoPick) void setChoice(undoPick, undoPick.on, true, undoPick); return;
    case "inspect": return void inspect({ name: b.dataset.name!, who: b.dataset.who! });
    case "manage":
      replacing = undefined; inspecting = undefined; stopDrag();
      if (!managing) localQuery = query;
      managing = !managing;
      query = managing ? "" : localQuery;
      addingOpen = false;
      filter = "all";
      updateFilters();
      return;
    case "filter":
      if (managing) filter = b.dataset.v as SkillFilter;
      else localFilter.status = b.dataset.v as LocalFilter["status"];
      updateFilters();
      return;
    case "differ":
      localFilter.differ = !localFilter.differ;
      updateFilters();
      return;
    case "clearq":
    case "reset":
      query = "";
      if (b.dataset.sk === "reset") {
        if (managing) filter = "all";
        else localFilter = freshFilter();
      }
      updateFilters(true);
      return;
    case "reload":
      void fetchList(false);
      return;
    case "dismiss":
      notice = null;
      redrawSkills();
      return;
    case "add":
      void pickSkillFolder();
      return;
    case "addCancel":
      addingOpen = false;
      addingPath = "";
      redrawSkills();
      return;
    case "syncAll":
      confirmSyncAll = !confirmSyncAll;
      addingOpen = false;
      redrawSkills();
      return;
    case "syncAllNo":
      confirmSyncAll = false;
      redrawSkills();
      return;
    case "syncAllDo":
      void syncAllUnsynced();
      return;
    case "toggle": {
      const name = b.dataset.name ?? "";
      expanded = expanded === name ? null : name;
      redrawSkills();
      if (expanded && book) {
        const s = book.skills.find((x) => x.name === expanded);
        if (s) void ensureRead(s);
      }
      return;
    }
    case "reread": {
      const name = b.dataset.name ?? "";
      const s = book?.skills.find((x) => x.name === name);
      if (s) void ensureRead(s, true);
      return;
    }
    case "cell":
      if (b.dataset.name && b.dataset.who) void toggleCell(b.dataset.name, b.dataset.who, b);
      return;
    case "sync1":
      if (b.dataset.name) void syncOneSkill(b.dataset.name);
      return;
    case "unify":
      if (b.dataset.name && b.dataset.from) void unifySkill(b.dataset.name, b.dataset.from);
      return;
  }
}

function onInput(e: Event) {
  const el = e.target as HTMLInputElement;
  if (el.id === "sk-q") {
    if (composing || query === el.value) return;
    query = el.value;
    updateFilters();
  } else if (el.id === "sk-add-path") {
    addingPath = el.value;
  }
}

function onCompStart(e: Event) {
  if ((e.target as HTMLElement).id === "sk-q") composing = true;
}

function onCompEnd(e: Event) {
  const el = e.target as HTMLInputElement;
  if (el.id === "sk-q") {
    composing = false;
    query = el.value;
    updateFilters();
  }
}

function onSubmit(e: Event) {
  const form = (e.target as HTMLElement).closest<HTMLFormElement>('[data-sk-form="add"]');
  if (!form) return;
  e.preventDefault();
  e.stopPropagation();
  const input = form.querySelector<HTMLInputElement>("#sk-add-path");
  if (input) addingPath = input.value;
  void addSkillFromPath(addingPath);
}

function onKeyDown(e: KeyboardEvent) {
  if (!host) return;
  const target = e.target as HTMLElement;
  if (e.key === "Escape" && !e.isComposing) {
    if (host.querySelector(".sk-choice-menu:not([hidden])")) { e.stopPropagation(); closeChoiceMenus(); return; }
    if (confirmSyncAll) { e.stopPropagation(); confirmSyncAll = false; redrawSkills(); return; }
    if (addingOpen) { e.stopPropagation(); addingOpen = false; redrawSkills(); return; }
    if (replacing) { e.stopPropagation(); e.preventDefault(); cancelChange(); return; }
    if (target.id === "sk-q" && query) { e.stopPropagation(); e.preventDefault(); query = ""; updateFilters(); return; }
  }
  if (/^Arrow(Left|Right|Up|Down)$/.test(e.key) && target.dataset.gridR !== undefined && target.dataset.gridC !== undefined) {
    const r = Number(target.dataset.gridR);
    const c = Number(target.dataset.gridC);
    const dr = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    const dc = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    const next = host.querySelector<HTMLElement>(`[data-grid-r="${r + dr}"][data-grid-c="${c + dc}"]`);
    if (next) {
      e.preventDefault();
      next.focus();
    }
  }
}

function onPointerOver(e: Event) {
  const col = (e.target as HTMLElement).closest<HTMLElement>("[data-col]")?.dataset.col ?? "";
  if (col !== hoverCol) applyHoverCol(col);
}

function onPointerLeave() {
  if (hoverCol) applyHoverCol("");
}

function onFocusIn(e: Event) {
  const col = (e.target as HTMLElement).closest<HTMLElement>("[data-col]")?.dataset.col ?? "";
  if (col !== hoverCol) applyHoverCol(col);
}

function onDragOver(e: DragEvent) {
  if (dragging && e.dataTransfer) {
    e.preventDefault(); e.stopPropagation();
    const inside = !!(e.target as Element).closest(".sk-shelf");
    host?.classList.toggle("sk-over", inside);
    e.dataTransfer.dropEffect = inside ? "copy" : "none";
    return;
  }
  if (!managing) { e.preventDefault(); e.stopPropagation(); return; }
  if (!e.dataTransfer?.types.includes("Files")) return;
  e.preventDefault();
  e.stopPropagation();
  host?.classList.add("sk-drop");
}

function onDragLeave(e: DragEvent) {
  if (!host) return;
  if (!e.relatedTarget || !host.contains(e.relatedTarget as Node)) host.classList.remove("sk-drop","sk-over");
}

function onDrop(e: DragEvent) {
  if (!host) return;
  if (dragging || !managing) {
    e.preventDefault(); e.stopPropagation();
    if (dragging && (e.target as Element).closest(".sk-shelf")) void setChoice(dragging, true);
    stopDrag(); return;
  }
  host.classList.remove("sk-drop");
  const files = [...(e.dataTransfer?.files ?? [])];
  if (!files.length) return;
  e.preventDefault();
  e.stopPropagation();
  const folderPath = shell?.pathOf(files[0]!);
  if (folderPath) {
    void addSkillFromPath(folderPath);
  } else {
    addingOpen = true;
    notice = { kind: "info", text: t("浏览器预览无法读取本地拖拽路径，请在下方输入文件夹绝对路径") };
    redrawSkills();
    host.querySelector<HTMLInputElement>("#sk-add-path")?.focus();
  }
}

export function openSkills(h: HTMLElement, sayToast: typeof toast) {
  host = h;
  toast = sayToast;
  delete h.dataset.h;
  confirmSyncAll = false;
  addingOpen = false;
  hoverCol = "";
  scope = "global";
  localFilter = freshFilter();
  h.addEventListener("click", onClick);
  h.addEventListener("input", onInput);
  h.addEventListener("compositionstart", onCompStart);
  h.addEventListener("compositionend", onCompEnd);
  h.addEventListener("submit", onSubmit);
  h.addEventListener("keydown", onKeyDown);
  h.addEventListener("pointerover", onPointerOver);
  h.addEventListener("pointerleave", onPointerLeave);
  h.addEventListener("focusin", onFocusIn);
  h.addEventListener("dragstart", onStartSkill);
  h.addEventListener("dragend", stopDrag);
  h.addEventListener("dragover", onDragOver);
  h.addEventListener("dragleave", onDragLeave);
  h.addEventListener("drop", onDrop);
  redrawSkills();
  void fetchList(!!book);
}

export function closeSkills() {
  if (!host) return;
  ro?.disconnect();
  ro = null;
  host.removeEventListener("click", onClick);
  host.removeEventListener("input", onInput);
  host.removeEventListener("compositionstart", onCompStart);
  host.removeEventListener("compositionend", onCompEnd);
  host.removeEventListener("submit", onSubmit);
  host.removeEventListener("keydown", onKeyDown);
  host.removeEventListener("pointerover", onPointerOver);
  host.removeEventListener("pointerleave", onPointerLeave);
  host.removeEventListener("focusin", onFocusIn);
  stopDrag();
  inspecting = replacing = undoPick = undefined;
  if (managing) query = localQuery;
  composing = managing = false;
  filter = "all";
  scope = "global";
  host.removeEventListener("dragstart", onStartSkill);
  host.removeEventListener("dragend", stopDrag);
  host.removeEventListener("dragover", onDragOver);
  host.removeEventListener("dragleave", onDragLeave);
  host.removeEventListener("drop", onDrop);
  host.classList.remove("sk-drop");
  delete host.dataset.h;
  host.innerHTML = "";
  host = null;
  hoverCol = "";
}
