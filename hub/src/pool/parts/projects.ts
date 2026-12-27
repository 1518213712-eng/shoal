import fs from "node:fs";
import path from "node:path";
import { LEADS, type Calls, type Project, type Settings } from "../../../../product/contract";
import { setLang, t } from "../../../../product/i18n";
import { isWater } from "../../../../shared/waters";
import { harnesses } from "../../accounts/subscriptions";
import { clip, str } from "../../engine/text";
import { newId } from "../store";
import { bad, PoolState } from "./state";
import { getMember } from "./models";
import { defaultLanes, exportLanes } from "./lanes";
import { halt } from "./control";
import { pushAsks } from "./approval";

/** 渠道或自建 agent 删掉了：分工表里也去掉。 */
export function forget(ctx: PoolState, who: string) {
  ctx.store.base.trusts = ctx.store.base.trusts.filter((x) => x.who !== who);
  if (ctx.store.base.lanes)
    for (const l of ctx.store.base.lanes) {
      l.team = l.team.filter((x) => x.who !== who);
      l.spare = l.spare.filter((x) => x.who !== who);
    }
  ctx.store.saveBase();
  ctx.o.push({ t: "set", lanes: defaultLanes(ctx), trusts: ctx.store.base.trusts });
}

export function setSettings(ctx: PoolState, v: Partial<Settings>) {
  const s = ctx.settings;
  if (v.lang === "zh" || v.lang === "en") {
    s.lang = v.lang;
    setLang(v.lang);
  }
  if (v.theme === "dark" || v.theme === "light") s.theme = v.theme;
  if (isWater(v.water)) s.water = v.water;
  if (v.font === "serif" || v.font === "sans" || v.font === "system") s.font = v.font;
  if (Array.isArray(v.hidden))
    s.hidden = [
      ...new Set(v.hidden.filter((id): id is string => typeof id === "string" && (harnesses as readonly string[]).includes(id))),
    ];
  if (typeof v.full === "number" && Number.isFinite(v.full)) s.full = Math.min(95, Math.max(60, Math.round(v.full)));
  const wasAuto = s.sync?.claude !== "manual";
  if (typeof v.handoff === "boolean") (s.sync ??= {}).claude = v.handoff ? "auto" : "manual";
  for (const [who, mode] of Object.entries(v.sync ?? {})) {
    if (getMember(ctx, who)?.kind === "sub" && (mode === "auto" || mode === "manual")) (s.sync ??= {})[who] = mode;
  }
  if ((wasAuto && s.sync?.claude === "manual") || s.hidden?.includes("claude")) {
    ctx.desktop?.stop();
    ctx.reload?.stop();
  }
  const changed = typeof v.spread === "boolean" && v.spread !== !!s.spread;
  if (changed) s.spread = v.spread;
  if (changed || Array.isArray(v.hidden)) exportLanes(ctx, changed && !s.spread);
  if (typeof v.lean === "boolean") s.lean = v.lean;
  if (typeof v.preferReuse === "boolean") s.preferReuse = v.preferReuse;
  ctx.store.saveBase();
  ctx.o.push({ t: "set", settings: s, lanes: defaultLanes(ctx) });
}

// ---------- 项目和共同记忆 ----------
export function getProject(ctx: PoolState, id: string): Project {
  return ctx.store.project(id) ?? bad(t("未找到该项目"));
}

export function addProject(ctx: PoolState, c: Calls["project.add"][0]): { id: string } {
  return { id: makeProject(ctx, c).project.id };
}

export function makeProject(
  ctx: PoolState,
  c: Calls["project.add"][0] & { found?: boolean },
): { project: Project; created: boolean } {
  const real = folder(ctx, c.path),
    had = ctx.store.base.projects.find((p) => {
      try {
        return fs.realpathSync(p.path) === real;
      } catch {
        return p.path === real;
      }
    });
  if (had) return { project: had, created: false };
  const dropped = ctx.store.base.dropped;
  if (!c.found && ctx.store.base.dropped?.length) {
    ctx.store.base.dropped = ctx.store.base.dropped.filter((x) => x !== real);
  }
  const p: Project = {
    id: newId("p"),
    name: clip(str(c.name?.trim()) ?? path.basename(real), 60),
    path: real,
    ...(str(c.desc?.trim()) ? { desc: clip(c.desc!.trim(), 400) } : {}),
    boss: checkLead(ctx, c.boss),
    at: Date.now(),
    memo: [],
    keep: true,
    spend: {},
    ...(c.found ? { found: true } : {}),
  };
  for (const x of c.memo ?? []) if (str(x?.trim())) p.memo.push(makeMemo(x, p, /^[~/]/.test(x.trim()) && !x.includes("\n")));
  ctx.store.base.projects.unshift(p);
  if (!ctx.store.saveProject(p, true)) {
    ctx.store.base.projects.shift();
    ctx.store.base.dropped = dropped;
    bad(t("项目还没保存，请重试"));
  }
  return { project: p, created: true };
}

export function checkLead(ctx: PoolState, id: string): string {
  const m = getMember(ctx, id),
    h = m?.agent ? getMember(ctx, m.agent.of)?.harness : m?.harness;
  return m && !m.tool && h && LEADS.includes(h) ? id : bad(t("总控仅支持 Claude、GPT、Gemini 或 Grok"));
}

/** 能当项目的文件夹：打得开，范围不能大到整个主目录。 */
export function folder(ctx: PoolState, raw: unknown): string {
  const dir = path.resolve(String(raw ?? ""));
  let real: string;
  try {
    real = fs.realpathSync(dir);
    if (!fs.statSync(real).isDirectory()) throw 0;
  } catch {
    return bad(t("无法打开该文件夹"));
  }
  const homes = [process.env.HOME, ctx.o.env.HOME]
    .filter((h): h is string => !!h)
    .map((h) => {
      try {
        return fs.realpathSync(h);
      } catch {
        return path.resolve(h);
      }
    });
  // 整个主目录或磁盘当项目，等于什么都让它碰
  if (real === "/" || homes.includes(real) || /^\/(Users|System|Library|Applications|Volumes)\/?$/.test(real))
    return bad(t("目录范围过大，请选择具体的项目文件夹"));
  return real;
}

/** 项目的文件夹还在不在。挪走的标出来，回来了就摘掉。 */
export function folders(ctx: PoolState) {
  for (const p of ctx.store.base.projects) {
    const lost = !fs.existsSync(p.path);
    if (lost !== !!p.lost) {
      if (lost) p.lost = true;
      else delete p.lost;
      ctx.store.saveProject(p);
    }
  }
}

export function setProject(ctx: PoolState, c: Calls["project.set"][0]) {
  const p = getProject(ctx, c.id);
  const before = structuredClone(p), dropped = ctx.store.base.dropped;
  if (c.path !== undefined) {
    // 文件夹挪了地方：重新指过去。共同记忆里记的文件跟着换
    const real = folder(ctx, c.path),
      was = p.path;
    if (ctx.store.base.projects.some((x) => x.id !== p.id && x.path === real)) bad(t("该文件夹已关联其他项目"));
    if (ctx.store.base.dropped?.length) ctx.store.base.dropped = ctx.store.base.dropped.filter((x) => x !== real);
    p.path = real;
    delete p.lost;
    for (const m of p.memo)
      if (m.file && (m.text === was || m.text.startsWith(was + path.sep))) {
        m.text = real + m.text.slice(was.length);
        m.at = Math.max(Date.now(), m.at + 1);
      }
  }
  if (c.name !== undefined) p.name = clip(str(c.name.trim()) ?? p.name, 60);
  if (c.desc !== undefined) {
    const d = c.desc.trim();
    if (d) p.desc = clip(d, 400);
    else delete p.desc;
  }
  if (c.boss !== undefined) p.boss = checkLead(ctx, c.boss);
  for (const k of ["pinned", "quiet", "keep"] as const) if (typeof c[k] === "boolean") p[k] = c[k]!;
  if (!ctx.store.saveProject(p, c.name !== undefined || c.path !== undefined)) {
    for (const key of Object.keys(p)) Reflect.deleteProperty(p, key);
    Object.assign(p, before);
    ctx.store.base.dropped = dropped;
    bad(t("项目还没保存，请重试"));
  }
}

export function dropProject(ctx: PoolState, id: string) {
  const p = getProject(ctx, id);
  let real: string;
  try {
    real = fs.realpathSync(p.path);
  } catch {
    real = path.resolve(p.path);
  }
  const dropped = (ctx.store.base.dropped ??= []);
  if (!dropped.includes(real)) dropped.push(real);
  const seen = (ctx.store.base.seen ??= []);
  const have = new Set(seen);
  const record = (sid?: string) => {
    if (sid && !have.has(sid)) {
      have.add(sid);
      seen.push(sid);
    }
  };
  for (const s of ctx.store.talks.values()) {
    if (s.talk.project !== id) continue;
    record(s.talk.native);
    for (const n of [s.back.boss, ...Object.values(s.back.ses)]) record(n?.id);
    for (const sid of s.back.previous ?? []) record(sid);
    halt(ctx, s, "you", false);
  }
  if (seen.length > 5000) seen.splice(0, seen.length - 5000);
  ctx.asks = ctx.asks.filter((a) => a.project !== id);
  ctx.store.dropProject(id);
  pushAsks(ctx);
}

function makeMemo(text: string, p: Project, file = false, from?: string) {
  let v = text.trim();
  if (file) {
    v = path.resolve(p.path, v.replace(/^~(?=\/)/, process.env.HOME ?? "~"));
    if (!fs.existsSync(v)) bad(t("未找到文件：{file}", { file: v }));
  }
  return { id: newId("m"), text: clip(v, 600), at: Date.now(), ...(file ? { file } : {}), ...(from ? { from } : {}) };
}

export function addMemo(ctx: PoolState, c: Calls["memo.add"][0], from?: string): { id: string } {
  const p = getProject(ctx, c.project);
  if (!str(c.text?.trim())) return bad(t("内容不能为空"));
  const m = makeMemo(c.text, p, c.file, from),
    same = p.memo.find((x) => x.text === m.text && !x.off);
  if (same) return { id: same.id };
  if (p.memo.length >= 200) bad(t("共同记忆已满，请先删除部分条目"));
  p.memo.push(m);
  ctx.store.saveProject(p);
  return { id: m.id };
}

export function setMemo(ctx: PoolState, c: Calls["memo.set"][0]) {
  const p = getProject(ctx, c.project),
    m = p.memo.find((x) => x.id === c.id) ?? bad(t("未找到该条目"));
  if (str(c.text?.trim())) {
    m.text = clip(c.text!.trim(), 600);
    m.at = Math.max(Date.now(), m.at + 1);
  }
  if (typeof c.off === "boolean") m.off = c.off;
  ctx.store.saveProject(p);
}

export function dropMemo(ctx: PoolState, c: Calls["memo.drop"][0]) {
  const p = getProject(ctx, c.project);
  p.memo = p.memo.filter((x) => x.id !== c.id);
  ctx.store.saveProject(p);
}
