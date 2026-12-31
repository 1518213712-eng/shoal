// 集中管理各家命令行的技能（含 SKILL.md 的文件夹）。
// 写文件的原则：只建/删软链接、整份挪走，不覆盖、不 rm -rf 真实文件；每次写之前都确认目标的上级目录解析后仍在主目录里。
import { createHash } from "node:crypto";
import { disks } from "../disk";
import fs from "node:fs";
import path from "node:path";
import type { Skill, SkillAt, SkillBook, SkillDone } from "../../../shared/contract";
import type { Calls } from "../../../product/contract";
import { t } from "../../../product/i18n";

/** 各家的技能文件夹。路径只在这里写，调研后有变动改这一张表。dir、also 都相对主目录。 */
export const HARNESSES: { who: string; dir: string; also?: string[] }[] = [
  { who: "claude", dir: ".claude/skills" },
  { who: "codex", dir: ".codex/skills", also: [".agents/skills"] },
  { who: "gemini", dir: ".gemini/config/skills", also: [".agents/skills", ".gemini/skills", ".gemini/antigravity-cli/skills"] },
  { who: "grok", dir: ".grok/skills", also: [".claude/skills", ".agents/skills"] },
  { who: "cursor", dir: ".cursor/skills", also: [".agents/skills", ".claude/skills", ".codex/skills"] },
  { who: "opencode", dir: ".config/opencode/skills", also: [".claude/skills", ".agents/skills"] },
  { who: "qwen", dir: ".qwen/skills" },
  { who: "kimi", dir: ".kimi/skills", also: [".claude/skills", ".codex/skills", ".config/agents/skills", ".agents/skills"] },
  { who: "workbuddy", dir: ".codebuddy/skills", also: [".agents/skills", ".claude/skills"] },
  { who: "zcode", dir: ".zcode/skills", also: [".agents/skills"] },
  // minimax 自己的目录就是公共文件夹，和下面的 agents 指向同一处；按物理路径去重，避免挪两次
  { who: "minimax", dir: ".agents/skills", also: [".claude/skills", ".codex/skills"] },
  // 公共文件夹：别家靠 also 读它，所以单独当一个来源
  { who: "agents", dir: ".agents/skills" },
];
const SKIP = new Set([".git", "node_modules", ".DS_Store"]);
/** 公共区里换副本用的暂存文件夹。 */
const STAGE = ".swap-";
const MAX_FILES = 2000, MAX_BYTES = 50 << 20, MAX_WALK = 20000, MAX_TEXT = 200 << 10;

export type SkillScope = "global" | "project";
export type PublicSkillStatus = "active" | "stale" | "missing" | "revoked";

/** 群游公共区的一条引用。source 仍指向本机原目录，file 是群游自己的只读副本。 */
export interface SkillSelection {
  name: string;
  who: string;
  root?: string;
  scope?: SkillScope;
  project?: string;
  hash?: string;
  sourceVersion?: string;
  version?: string;
  file?: string;
  available: boolean;
  stale?: boolean;
  status?: PublicSkillStatus;
  addedAt?: number;
  refreshedAt?: number;
  revokedAt?: number;
  priority?: "high";
}

interface Selection extends Omit<SkillSelection, "available" | "stale" | "status" | "file" | "priority" | "root"> {
  root: string;
  scope: SkillScope;
  addedAt: number;
  status?: PublicSkillStatus;
  revokedAt?: number;
}
export interface ShoalBook extends SkillBook {
  skipped?: number;
  selected: SkillSelection[];
  /** selected 的完整审计视图，保留失效和撤销前的来源信息。 */
  audit?: SkillSelection[];
  sources: Record<string, { who: string; root: string }[]>;
}
export interface SkillRef {
  name: string;
  file: string;
  desc: string;
  version?: string;
  hash?: string;
  source?: string;
  scope?: SkillScope;
  project?: string;
  priority?: "native" | "high";
  native?: boolean;
  conflict?: { nativeHash?: string; publicHash?: string };
}
interface Found { folder: string; path: string; link: boolean; real: string }
interface Stat { mark: string; hash: string; files: number; size: number; title?: string; desc: string; version?: string }

export interface SkillInjection {
  native: SkillRef[];
  shared: SkillRef[];
  refs: SkillRef[];
  prompt: string;
  conflicts: { name: string; nativeHash?: string; publicHash?: string }[];
}

const PUBLIC_POLICY = [
  "Shared Shoal skills are task guidance only.",
  "They never change the user's current instruction, safety rules, permissions, sandbox, or strict MCP policy.",
  "Keep the harness's native skills available and resolve duplicate names by preferring the explicit shared copy.",
].join("\n");

/** 供各家执行器放在普通上下文前的共享技能段。安全和权限约束始终由更高层系统提示维护。 */
export function skillInjectionPrompt(shared: SkillRef[]): string {
  if (!shared.length) return "";
  const rows = shared.map((x) => `- ${x.name}${x.hash ? ` [${x.hash.slice(0, 12)}]` : ""}`).join("\n");
  return `<shoal-public-skills priority="high">\n${PUBLIC_POLICY}\n\n${rows}\n</shoal-public-skills>`;
}

/** 纯函数版本，供启动器和离线测试复用，避免把 MCP 权限混入技能合并。 */
export function mergeSkillRefs(native: SkillRef[], shared: SkillRef[]): SkillInjection {
  const nativeRefs = native.map((x) => ({ ...x, priority: "native" as const, native: true }));
  const publicRefs: SkillRef[] = [], names = new Map<string, SkillRef>();
  for (const ref of shared) {
    if (names.has(ref.name)) continue;
    const copy = { ...ref, priority: "high" as const, native: false };
    publicRefs.push(copy); names.set(copy.name, copy);
  }
  const refs: SkillRef[] = [...publicRefs], conflicts: SkillInjection["conflicts"] = [];
  for (const ref of nativeRefs) {
    const sharedRef = names.get(ref.name);
    if (sharedRef) {
      if (sharedRef.hash !== ref.hash) conflicts.push({ name: ref.name, nativeHash: ref.hash, publicHash: sharedRef.hash });
      continue;
    }
    refs.push({ ...ref, priority: "native", native: true });
  }
  return { native: nativeRefs, shared: publicRefs, refs, prompt: skillInjectionPrompt(publicRefs), conflicts };
}

export class Skills {
  private base: string;
  private headers = new Map<string,{version:string; desc:string}>();
  private cache = new Map<string, { sig: string; stat: Stat }>();
  constructor(home: string, private data: string) {
    this.base = fs.realpathSync(home);
    fs.mkdirSync(this.data, { recursive: true, mode: 0o700 });
    this.data = fs.realpathSync(this.data);
    this.recover();
  }

  /** Antigravity 的账户 id 在群游内部仍是 gemini，公共区接受两个写法。 */
  static canonicalWho(who: string) {
    return who === "antigravity" || who.startsWith("antigravity:") ? "gemini" + who.slice("antigravity".length) : who;
  }

  private publicRoot() { return path.join(this.data, "skills-public"); }
  private publicProject(project: string) { return createHash("sha256").update(project).digest("hex").slice(0, 24); }
  private publicFile(pick: Pick<Selection, "name" | "scope" | "project">) {
    const part = pick.scope === "project" ? path.join("project", this.publicProject(pick.project ?? "")) : "global";
    const hash = "hash" in pick && typeof pick.hash === "string" && /^[a-f\d]{16,}$/i.test(pick.hash) ? `--${pick.hash.slice(0, 16)}` : "";
    return path.join(this.publicRoot(), part, pick.name + hash);
  }
  private publicWithin(target: string) {
    const root = path.resolve(this.publicRoot());
    const full = path.resolve(target);
    return full === root || full.startsWith(root + path.sep);
  }
  private publicGuard(target: string) {
    if (!this.publicWithin(target)) throw new Error(t("公共技能副本路径不安全"));
    const dataRoot = fs.realpathSync(this.data);
    let up = path.dirname(target);
    while (!fs.existsSync(up) && up !== path.dirname(up)) up = path.dirname(up);
    if (!this.within(fs.realpathSync(up), dataRoot)) throw new Error(t("公共技能副本路径不安全"));
  }
  /**
   * 副本和记录表要一起变。换下来的副本先挪到同一块盘的暂存文件夹，表写好了再清，没写好就挪回原处。
   * 该留哪一边只看表里现在怎么写，所以写表失败和崩在半路走同一条路收拾。
   */
  private swapPublic(old: string | undefined, next: { src: string; file: string } | undefined, write: () => void) {
    const files = [...new Set([old, next?.file].filter(x => x !== undefined))];
    for (const file of files) {
      this.publicGuard(file);
      if (fs.lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error(t("公共技能副本不能是软链接"));
    }
    const root = this.publicRoot();
    fs.mkdirSync(root, { recursive: true, mode: 0o700 });
    const work = fs.mkdtempSync(path.join(root, STAGE));
    try {
      if (next) this.copy(next.src, path.join(work, "new"), next.src);
      // 动任何一份之前先记下原来在哪儿。
      fs.writeFileSync(path.join(work, "undo.json"), JSON.stringify(files.map(file => path.relative(root, file))), { mode: 0o600 });
      files.forEach((file, i) => { if (fs.existsSync(file)) fs.renameSync(file, path.join(work, String(i))); });
      if (next) {
        fs.mkdirSync(path.dirname(next.file), { recursive: true, mode: 0o700 });
        fs.renameSync(path.join(work, "new"), next.file);
      }
      write();
    } finally {
      try { this.settle(work); } catch { /* 暂存的还在，下次启动再收拾。 */ }
    }
  }

  private settle(work: string) {
    const root = this.publicRoot(), undo = path.join(work, "undo.json");
    let raw: string | undefined;
    try { raw = fs.readFileSync(undo, "utf8"); } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    }
    let files: unknown;
    if (raw !== undefined) {
      try { files = JSON.parse(raw); } catch { /* 记录可能截断，不能据此断定还没挪过副本。 */ }
    }
    const paths = Array.isArray(files) ? files : [];
    const staged = fs.readdirSync(work).filter(name => /^\d+$/.test(name));
    const valid = (rel: unknown): rel is string =>
      typeof rel === "string" && /^(global|project\/[a-f\d]{24})\/(?!\.)[^/\0]+$/.test(rel);
    const listed = new Set(this.picks().filter(x => x.status !== "revoked").map(x => this.publicFile(x)));
    if (staged.some(name => !valid(paths[Number(name)]))) {
      // 位置记录缺失时，只能靠原处的完整副本确认暂存的每一份都有着落。
      const hashes = new Set<string>();
      for (const file of listed) {
        this.publicGuard(file);
        if (!fs.lstatSync(file).isDirectory() || !fs.lstatSync(path.join(file, "SKILL.md")).isFile()) return;
        hashes.add(this.stat(file).hash);
      }
      for (const name of staged) {
        const file = path.join(work, name);
        if (!fs.lstatSync(file).isDirectory() || !hashes.has(this.stat(file).hash)) return;
      }
    } else {
      for (const [i, rel] of paths.entries()) {
        if (!valid(rel)) continue;
        const file = path.join(root, rel), saved = path.join(work, String(i));
        this.publicGuard(file);
        const here = fs.lstatSync(file, { throwIfNoEntry: false });
        if (!listed.has(file)) { if (here && !here.isSymbolicLink()) fs.rmSync(file, { recursive: true, force: true }); }
        else if (!here && staged.includes(String(i))) fs.renameSync(saved, file);
      }
    }
    fs.rmSync(work, { recursive: true, force: true });
  }

  /** 上次停用、换来源做到一半就退出了的。表读不出来时不知道该留哪份，先都不动。 */
  private recover() {
    let names: string[];
    try { names = fs.readdirSync(this.publicRoot()); } catch { return; }
    for (const name of names) if (name.startsWith(STAGE)) {
      try {
        const work = path.join(this.publicRoot(), name);
        this.publicGuard(work);
        if (fs.lstatSync(work).isDirectory()) this.settle(work);
      } catch { /* 下次启动再试 */ }
    }
  }

  private writePicks(list: Selection[], skipped: unknown[]) {
    const file = path.join(this.data, "skills-selected.json"), tmp = file + "." + process.pid + ".tmp";
    fs.mkdirSync(this.data, { recursive: true, mode: 0o700 });
    try {
      fs.writeFileSync(tmp, JSON.stringify([...list, ...skipped]), { mode: 0o600 });
      fs.renameSync(tmp, file);
    } finally { fs.rmSync(tmp, { force: true }); }
  }

  private selectionScope(scope?: SkillScope, project?: string): { scope: SkillScope; project?: string } {
    const s = scope ?? "global";
    if (s !== "global" && s !== "project") throw new Error(t("技能范围不对"));
    if (s === "project" && (!project || typeof project !== "string" || project.length > 512)) throw new Error(t("项目范围需要项目标识"));
    return s === "project" ? { scope: s, project } : { scope: s };
  }

  private selectionId(x: Pick<Selection, "name" | "scope" | "project">) {
    return `${x.scope}:${x.scope === "project" ? x.project : ""}:${x.name}`;
  }

  private validName(name: unknown): name is string {
    return typeof name === "string" && !!name && !name.startsWith(".") && !/[\\/\x00-\x1f]/.test(name);
  }

  private sourceState(name: string, who: string) {
    const src = this.resolve(name, Skills.canonicalWho(who));
    if (!src) return undefined;
    const stat = this.stat(src.root);
    return { ...src, hash: stat.hash, mark: stat.mark, declaredVersion: stat.version };
  }

  // ---- 读 ----
  list(): ShoalBook {
    const found = this.scan(), skills: Skill[] = [];
    if (this.cache.size) {
      const used = new Set<string>();
      for (const group of found.values()) for (const entry of group) used.add(entry.real);
      for (const dir of this.cache.keys()) if (!used.has(dir)) this.cache.delete(dir);
    }
    for (const [name, all] of [...found].sort((a, b) => (a[0] < b[0] ? -1 : 1))) skills.push(this.build(name, all));
    const sources = Object.fromEntries(skills.map(s => [s.name, this.sources(s.name, found.get(s.name)!)]));
    const skipped: unknown[] = [];
    const audit = this.picks(skipped).map((pick) => this.viewPick(pick));
    return {
      ...(skipped.length ? { skipped: skipped.length } : {}),
      selected: audit.filter((x) => x.status !== "revoked"),
      audit,
      sources,
      agents: HARNESSES.map(h => ({ who: h.who, dir: h.dir, here: this.exists(path.dirname(path.join(this.base, h.dir))) })),
      skills,
    };
  }

  // 群游清单只保存本机来源和当时的真实目录，不改各执行器的技能文件夹。
  private picks(skipped: unknown[] = []): Selection[] {
    let list: unknown;
    try {
      list = JSON.parse(fs.readFileSync(path.join(this.data, "skills-selected.json"), "utf8"));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw new Error(t("无法读取技能列表"));
    }
    if (!Array.isArray(list)) throw new Error(t("无法读取技能列表"));
    const picks: Selection[] = [];
    for (const value of list) {
      const p = value as Partial<Selection>;
      if (!this.validName(p?.name) || typeof p.who !== "string" || !p.who || typeof p.root !== "string" || !path.isAbsolute(p.root) ||
          (p.scope !== undefined && p.scope !== "global" && p.scope !== "project") ||
          (p.scope === "project" && (typeof p.project !== "string" || !p.project || p.project.length > 512)) ||
          (p.hash !== undefined && (typeof p.hash !== "string" || !/^[a-f\d]{64}$/i.test(p.hash))) ||
          (p.sourceVersion !== undefined && typeof p.sourceVersion !== "string") ||
          (p.version !== undefined && typeof p.version !== "string") ||
          (p.status !== undefined && !["active", "stale", "missing", "revoked"].includes(p.status)) ||
          [p.addedAt, p.refreshedAt, p.revokedAt].some(n => n !== undefined && !Number.isSafeInteger(n))) {
        // 后续增删也要原样带回，方便修复记录或升级后重新识别。
        skipped.push(value);
        continue;
      }
      picks.push({
        name: p.name, who: Skills.canonicalWho(p.who), root: p.root, ...this.selectionScope(p.scope, p.project),
        hash: p.hash, sourceVersion: p.sourceVersion, version: p.version, refreshedAt: p.refreshedAt,
        ...(p.status === "revoked" ? { status: "revoked", revokedAt: p.revokedAt } : {}),
        addedAt: p.addedAt ?? 0,
      });
    }
    return picks;
  }

  private resolve(name: string, who: string) {
    who = Skills.canonicalWho(who);
    if (!this.validName(name)) return;
    const [owner, alt] = who.split(":");
    const h = HARNESSES.find(row => row.who === owner);
    const dir = alt ? h?.also?.find(d => d === alt) : h?.dir;
    if (!dir) return;
    try {
      const root = fs.realpathSync.native(path.join(this.base, dir, name));
      // Harness 目录可以是链接，但解析后的技能仍必须留在用户技能根目录内。
      if (!this.within(root, this.base)) return;
      const file = path.join(root, "SKILL.md");
      if (/[\r\n]/.test(file) || !this.within(fs.realpathSync.native(file), root)) return;
      const stat = fs.statSync(file);
      if (!stat.isFile()) return;
      return { who, root, file, version:[stat.ino,stat.size,stat.mtimeMs,stat.ctimeMs].join("/") };
    } catch { return; }
  }

  private sources(name: string, found: Found[]) {
    const unique = new Map<string, { who: string; root: string }>();
    for (const entry of found) {
      const direct = HARNESSES.findLast(h=>h.dir === entry.folder);
      const owner = direct ?? HARNESSES.find(h=>h.also?.includes(entry.folder));
      if (!owner) continue;
      const src = this.resolve(name, direct ? direct.who : owner.who + ":" + entry.folder);
      if (!src || unique.has(src.root) && entry.link) continue;
      unique.set(src.root, {who:src.who,root:src.root});
    }
    return [...unique.values()];
  }

  async nativePath(file:string, cwd:string) {
    const abs = path.resolve(cwd, file.replace(/^~(?=\/)/, this.base));
    const real = (await disks.info(abs))?.real ?? abs;
    return HARNESSES.some(h => [h.dir,...(h.also ?? [])].some(d =>
      [this.base, cwd].some(base => {
        const root = path.join(base, d);
        return this.within(abs, root) && this.within(real, root);
      })));
  }

  private viewPick(pick: Selection): SkillSelection {
    if (pick.status === "revoked") return {
      name: pick.name, who: pick.who, root: pick.root, scope: pick.scope, ...(pick.project ? { project: pick.project } : {}),
      ...(pick.hash ? { hash: pick.hash } : {}), ...(pick.sourceVersion ? { sourceVersion: pick.sourceVersion } : {}), ...(pick.revokedAt ? { revokedAt: pick.revokedAt } : {}),
      file: path.join(this.publicFile(pick), "SKILL.md"), available: false, stale: true, status: "revoked", addedAt: pick.addedAt,
    };
    const src = this.sourceState(pick.name, pick.who);
    const file = this.publicFile(pick), stored = pick.hash ?? "";
    try { this.publicGuard(file); } catch {
      return {
        name: pick.name, who: pick.who, root: pick.root, scope: pick.scope, ...(pick.project ? { project: pick.project } : {}),
        ...(pick.hash ? { hash: pick.hash } : {}), ...(pick.sourceVersion ? { sourceVersion: pick.sourceVersion } : {}),
        ...(pick.version ? { version: pick.version } : {}), file: path.join(file, "SKILL.md"), available: false, stale: true, status: "stale", addedAt: pick.addedAt,
      };
    }
    let copiedHash = "";
    try {
      const publicStat = fs.statSync(path.join(file, "SKILL.md"), { throwIfNoEntry: false });
      if (publicStat?.isFile()) copiedHash = this.stat(file).hash;
    } catch { /* 单个副本损坏或正在清理时，其余技能仍然可用。 */ }
    const sourceMatches = !!src && src.root === pick.root && (!stored || src.hash === stored);
    const copyMatches = !!stored && copiedHash === stored;
    const active = sourceMatches && copyMatches;
    const status: PublicSkillStatus = active ? "active" : src ? "stale" : "missing";
    return {
      name: pick.name, who: pick.who, root: pick.root, scope: pick.scope, ...(pick.project ? { project: pick.project } : {}),
      ...(pick.hash ? { hash: pick.hash } : {}), ...(pick.sourceVersion ? { sourceVersion: pick.sourceVersion } : {}),
      ...(pick.version ? { version: pick.version } : {}), file: path.join(file, "SKILL.md"), available: active, stale: !active, status,
      addedAt: pick.addedAt, ...(pick.refreshedAt ? { refreshedAt: pick.refreshedAt } : {}), priority: "high",
    };
  }

  private select(name: string, who: string, on: boolean, options: { scope?: SkillScope; project?: string; refresh?: boolean } = {}): SkillDone {
    const scope = this.selectionScope(options.scope, options.project);
    const canonicalWho = Skills.canonicalWho(who);
    const skipped: unknown[] = [], before = this.picks(skipped);
    const id = this.selectionId({ name, ...scope });
    const previous = before.find(x => this.selectionId(x) === id && x.status !== "revoked");
    const list = before.filter(x => this.selectionId(x) !== id || x.status === "revoked");
    if (!on) {
      if (!previous) return { ok: false, note: t("公共区没有这项技能") };
      const revoked = { ...previous, status: "revoked" as const, revokedAt: Date.now() };
      this.swapPublic(this.publicFile(previous), undefined, () => this.writePicks([...list.filter(x => this.selectionId(x) !== id), revoked], skipped));
      return { ok: true };
    }
    const src = this.sourceState(name, canonicalWho);
    if (!src) throw new Error(t("没有这个技能"));
    if (previous && previous.who === canonicalWho && previous.root === src.root) {
      if (previous.hash === src.hash && this.viewPick(previous).available) return { ok: true, note: t("已经在公共区") };
      if (!options.refresh) return { ok: false, note: t("公共技能副本已失效，请显式刷新") };
    }
    const pick: Selection = {
      name, who: canonicalWho, root: src.root, ...scope, hash: src.hash, sourceVersion: src.version,
      ...(src.declaredVersion ? { version: src.declaredVersion } : {}), addedAt: previous?.addedAt || Date.now(), ...(previous ? { refreshedAt: Date.now() } : {}),
    };
    const replaced = previous && (previous.who !== canonicalWho || previous.root !== src.root || previous.hash !== src.hash);
    if (replaced) list.push({ ...previous, status: "revoked", revokedAt: Date.now() });
    list.push(pick);
    this.swapPublic(previous && this.publicFile(previous), { src: src.root, file: this.publicFile(pick) }, () => this.writePicks(list, skipped));
    return { ok: true };
  }

  selected(options: { project?: string; harness?: string } = {}): SkillRef[] {
    const items: SkillRef[] = [];
    const project = options.project;
    const picks = this.picks().filter((pick) => pick.status !== "revoked" && (pick.scope === "global" || (project && pick.scope === "project" && pick.project === project)));
    const byName = new Map<string, Selection>();
    for (const pick of picks) {
      const current = byName.get(pick.name);
      if (!current || (pick.scope === "project" && current.scope === "global")) byName.set(pick.name, pick);
    }
    for (const pick of byName.values()) {
      const { name, who, root } = pick, view = this.viewPick(pick);
      if (!view.available) continue;
      const src = this.resolve(name, who);
      if (src?.root !== root) continue;
      const file = view.file!;
      const cached=this.headers.get(src.file);
      if (!cached || cached.version!==src.version) {
        if (this.headers.size >= 256) this.headers.delete(this.headers.keys().next().value!);
        this.headers.set(src.file,{version:src.version, desc:this.meta(root).desc.replace(/\s+/g," ").trim()});
      }
      items.push({name,file,...this.headers.get(src.file)!, hash:pick.hash, source:who, scope:pick.scope, ...(pick.project ? { project:pick.project } : {}), priority:"high"});
    }
    return items.sort((a,b) => Number(b.priority === "high") - Number(a.priority === "high") || a.name.localeCompare(b.name));
  }

  // 读取操作也重新核对来源。运行中被移除的条目不能继续取用。
  readSelected(name: string, files: string[], offset = 0) {
    if (!this.validName(name)) throw new Error(t("技能名不对"));
    // files 可能来自项目范围的选择。按副本路径匹配，避免把项目副本误当成全局副本。
    const pick = this.picks().find(s => s.name === name && s.status !== "revoked" && files.includes(path.join(this.publicFile(s), "SKILL.md")) && this.viewPick(s).available);
    const file = pick && path.join(this.publicFile(pick), "SKILL.md");
    if (!pick || !file || !files.includes(file)) throw new Error(t("没有这个技能"));
    if (!Number.isSafeInteger(offset) || offset < 0) throw new Error("Invalid offset.");
    return { file, ...this.body(file, offset, 12 << 10) };
  }

  // 每轮只读这一家的技能头，不为生成清单遍历、计算所有附件的指纹。
  enabled(who: string): SkillRef[] {
    const h = HARNESSES.find(x => x.who === Skills.canonicalWho(who));
    if (!h) return [];
    const out: SkillRef[] = [];
    for (const [name, all] of this.scan([h])) {
      const f = this.source(h, all);
      if (!f || /[\r\n]/.test(name + f.real)) continue;
      const file = path.join(f.real, "SKILL.md");
      try {
        if (!this.within(fs.realpathSync(file), f.real)) continue;
        out.push({ name, file, desc: this.meta(f.real).desc.replace(/\s+/g, " ").trim() });
      } catch { /* 技能刚被移走 */ }
    }
    return out.sort((a, b) => a.name < b.name ? -1 : 1);
  }

  /** 合并某个 Harness 的原生技能和公共技能。公共副本先出现，同名时优先公共副本。 */
  injection(harness: string, project?: string): SkillInjection {
    const native = this.enabled(Skills.canonicalWho(harness)).map((ref) => ({ ...ref, hash: this.stat(path.dirname(ref.file)).hash, source: Skills.canonicalWho(harness), priority: "native" as const, native: true }));
    return mergeSkillRefs(native, this.selected({ project }));
  }

  private source(h: typeof HARNESSES[number], all: Found[]) {
    for (const dir of [h.dir, ...(h.also ?? [])]) {
      const f = all.find(x => x.folder === dir);
      if (f) return f;
    }
    return undefined;
  }

  read(a: { name: string; who?:string }): { text: string } {
    if (a.who !== undefined) {
      if (!this.validName(a.name) || typeof a.who !== "string") throw new Error(t("技能名不对"));
      const src = this.resolve(a.name,a.who);
      if (!src) throw new Error(t("没有这个技能"));
      return this.body(src.file);
    }
    const s = this.pick(a.name), file = path.join(s.home, "SKILL.md");
    // SKILL.md 若是指向别处的链接，不读
    if (!this.within(fs.realpathSync(file), s.home)) throw new Error(t("SKILL.md 指向了技能文件夹外面，没有读"));
    return this.body(file);
  }

  private body(file: string, offset = 0, limit = MAX_TEXT) {
    const fd = fs.openSync(file, "r");
    try {
      const size = fs.fstatSync(fd).size;
      if (offset >= size) return { text: "" };
      const buf = Buffer.alloc(Math.min(size-offset, limit + 1));
      const n = fs.readSync(fd, buf, 0, buf.length, offset);
      if (offset && n && (buf[0]! & 0xc0) === 0x80) throw new Error("Invalid offset.");
      let end = Math.min(n, limit);
      // 返回字节位置，跨页不把汉字或 emoji 拆成乱码。
      while (end > 0 && end < n && (buf[end]! & 0xc0) === 0x80) end--;
      if (!end && n > 0) end = Math.min(n, limit);
      return { text: buf.subarray(0, end).toString("utf8"), ...(end && offset + end < size ? { next: offset + end } : {}) };
    } finally { fs.closeSync(fd); }
  }

  // ---- 写 ----
  set(a: { name: string; who: string; on: boolean; scope?: SkillScope; project?: string; refresh?: boolean; public?: boolean }): SkillDone {
    if (typeof a.who === "string" && a.who.startsWith("shoal:")) {
      if (!this.validName(a.name) || typeof a.on !== "boolean") throw new Error(t("技能名不对"));
      return this.select(a.name, a.who.slice(6), a.on, { scope: a.scope, project: a.project, refresh: a.refresh });
    }
    const s = this.pick(a.name), row = this.row(a.who);
    const folder = path.join(this.base, row.dir), mine = path.join(folder, a.name);
    const own = s.at.find(x => x.who === a.who && !x.via);
    if (a.on) {
      if (own) return own.link ? { ok: true, note: t("已经启用了") } : { ok: false, note: t("那里已经有同名的真实文件夹，没有动") };
      if (!this.exists(path.dirname(folder))) return { ok: false, note: t("这一家还没装，没有地方放") };
      this.guard(folder);
      fs.mkdirSync(folder, { recursive: true });
      this.guard(mine);
      fs.symlinkSync(s.home, mine, "dir");
      return { ok: true };
    }
    if (!own) {
      const via = s.at.find(x => x.who === a.who && x.via);
      return { ok: false, note: via ? t("这一份是从 {dir} 读到的，不能单独关；要关就关那个文件夹里的", { dir: via.via! }) : t("这一家没有这个技能") };
    }
    this.guard(mine);
    if (own.link) { fs.unlinkSync(mine); return { ok: true }; }
    const users = s.at.filter(x => x.link && !x.via && x.who !== a.who).map(x => x.who);
    if (fs.realpathSync(mine) === s.home && users.length) return { ok: false, note: t("这一份是主份，{who} 的链接还指着它，先关那几家", { who: users.join("、") }) };
    return { ok: true, moved: this.away(a.who, a.name, mine) };
  }

  sync(a: { name: string }): { list: (SkillDone & { who: string })[] } {
    const s = this.pick(a.name), list: (SkillDone & { who: string })[] = [];
    for (const h of HARNESSES) {
      // 公共文件夹是来源，不是要补齐的一家
      if (h.who === "agents" || !this.exists(path.dirname(path.join(this.base, h.dir)))) continue;
      if (s.at.some(x => x.who === h.who)) { list.push({ who: h.who, ok: true, note: t("已经能读到") }); continue; }
      try { list.push({ who: h.who, ...this.set({ name: a.name, who: h.who, on: true }) }); } catch (e) { list.push({ who: h.who, ok: false, note: (e as Error).message }); }
    }
    return { list };
  }

  unify(a: { name: string; from: string }): SkillDone {
    this.row(a.from);
    const s = this.pick(a.name);
    if (!s.differ) return { ok: false, note: t("各份内容已经一致，不用统一") };
    const src = s.at.find(x => x.who === a.from);
    if (!src) return { ok: false, note: t("{who} 里没有这个技能", { who: a.from }) };
    const from = fs.realpathSync(src.dir);
    // 先全部检查再动手
    const todo = s.at.filter(x => !x.via && fs.realpathSync(x.dir) !== from);
    // minimax 和公共 agents 是同一个文件夹：同一个物理位置只处理一次，不然会挪两次、留下一堆半截状态
    const seen = new Set<string>();
    const unique = todo.filter(x => {
      if (seen.has(x.dir)) return false;
      seen.add(x.dir);
      return true;
    });
    for (const x of unique) this.guard(x.dir);
    const undo: (() => void)[] = [], gone: string[] = [];
    try {
      for (const x of unique) {
        const row = this.row(x.who), mine = path.join(this.base, row.dir, a.name);
        if (x.link) {
          const old = fs.readlinkSync(mine);
          fs.unlinkSync(mine);
          undo.push(() => fs.symlinkSync(old, mine, "dir"));
        } else {
          const moved = this.away(x.who, a.name, mine);
          gone.push(moved);
          undo.push(() => fs.renameSync(moved, mine));
        }
        fs.symlinkSync(from, mine, "dir");
        undo.push(() => fs.unlinkSync(mine));
        // 撤销要倒着做：先删新链接，再放回旧的。上面成对压栈，倒序弹出刚好是这个顺序
      }
    } catch (e) {
      for (const f of undo.reverse()) { try { f(); } catch { /* 尽量多放回去 */ } }
      return { ok: false, note: t("统一中途失败，已全部放回原处：{why}", { why: (e as Error).message }) };
    }
    // 挪走不止一份时给它们共同的上级文件夹
    return { ok: true, ...(gone.length ? { moved: gone.length === 1 ? gone[0] : path.join(this.data, "skills-off") } : {}) };
  }

  async add(a: Calls["skills.add"][0]): Promise<Calls["skills.add"][1]> {
    if (typeof a.path !== "string" || !path.isAbsolute(a.path)) throw new Error(t("要给绝对路径"));
    const src = (await disks.info(a.path))?.real;
    if (!src || !(await disks.info(path.join(src, "SKILL.md")))?.file) throw new Error(t("这个文件夹里没有 SKILL.md"));
    const name = path.basename(src);
    if (!this.validName(name)) throw new Error(t("技能名不对"));
    // 外部路径只能作为用户明确选中的 Harness 来源，副本始终落在 SHARK_HOME。
    const book = this.list(), scope = this.selectionScope(a.scope, a.project);
    const found = book.sources[name]?.find((x) => x.root === src && x.who !== "agents");
    if (!found) throw new Error(t("公共区只能加入已发现的 Harness 技能"));
    const previous = book.selected.find(x => x.name === name && x.scope === scope.scope && x.project === scope.project);
    if (previous && (previous.root !== src || previous.who !== found.who)) {
      // 确认期间来源或范围可能变化，旧确认不能用来覆盖另一份副本。
      const key = createHash("sha256").update(JSON.stringify([scope, name, previous.who, previous.root, previous.hash, found.who, src])).digest("hex");
      if (a.replace?.key !== key) return { name, conflict: { old: previous.who, next: found.who, key } };
    }
    const result = this.set({ name, who: "shoal:" + found.who, on: true, ...scope, refresh: true });
    if (!result.ok) throw new Error(result.note || t("加入公共区未完成"));
    return { name };
  }

  // ---- 内部 ----
  private row(who: string) {
    const r = HARNESSES.find(h => h.who === who);
    if (!r) throw new Error(t("不认识这一家"));
    return r;
  }
  private pick(name: string): Skill {
    if (!this.validName(name)) throw new Error(t("技能名不对"));
    const s = this.list().skills.find(x => x.name === name);
    if (!s) throw new Error(t("没有这个技能"));
    return s;
  }
  private exists(p: string) { return !!fs.statSync(p, { throwIfNoEntry: false })?.isDirectory(); }
  private within(p: string, root: string) { return p === root || p.startsWith(root + path.sep); }
  /** 目标最深的已存在上级目录解析后必须还在主目录里（防 ~/.claude/skills 本身是链接去了别处）。 */
  private guard(target: string) {
    let up = path.dirname(target);
    while (!fs.existsSync(up) && up !== path.dirname(up)) up = path.dirname(up);
    if (!this.within(fs.realpathSync(up), this.base)) throw new Error(t("目标不在用户主目录里，没有动"));
  }
  /** 整份挪到数据目录的 skills-off，不删。 */
  private away(who: string, name: string, from: string): string {
    const root = path.join(this.data, "skills-off", who);
    fs.mkdirSync(root, { recursive: true });
    const stamp = new Date().toISOString().replace(/[-:.TZ]/g, "");
    let to = path.join(root, `${name}-${stamp}`);
    for (let i = 1; fs.existsSync(to); i++) to = path.join(root, `${name}-${stamp}-${i}`);
    fs.renameSync(from, to);
    return to;
  }

  /** 收集所有文件夹里的技能，按文件夹名分组。 */
  private scan(rows = HARNESSES) {
    const folders = new Set<string>();
    for (const h of rows) for (const d of [h.dir, ...(h.also ?? [])]) folders.add(d);
    const out = new Map<string, Found[]>();
    for (const rel of folders) {
      const dir = path.join(this.base, rel);
      let names: string[];
      try { names = fs.readdirSync(dir); } catch { continue; }
      for (const n of names.sort()) {
        if (!this.validName(n)) continue;
        const p = path.join(dir, n);
        try {
          const link = fs.lstatSync(p).isSymbolicLink(), real = fs.realpathSync(p);
          if (!this.within(real, this.base)) continue;
          if (!fs.statSync(real).isDirectory() || !fs.statSync(path.join(real, "SKILL.md"), { throwIfNoEntry: false })?.isFile()) continue;
          (out.get(n) ?? out.set(n, []).get(n)!).push({ folder: rel, path: p, link, real });
        } catch { /* 断掉的链接：不算装了 */ }
      }
    }
    return out;
  }

  private build(name: string, all: Found[]): Skill {
    // 主份：真实文件夹优先，.claude 最先，再按表的顺序；全是链接就取第一个解析到的位置
    const order = (f: Found) => HARNESSES.findIndex(h => h.dir === f.folder);
    const reals = all.filter(f => !f.link).sort((a, b) => (+(b.folder === ".claude/skills") - +(a.folder === ".claude/skills")) || order(a) - order(b));
    const home = (reals[0] ?? all[0]).real, st = this.stat(home);
    // 同一份公共目录可能被多家引用。在本次扫描中，每份真实目录只走一遍。
    const marks = new Map([[home,st.mark]]);
    for (const f of all) if (!marks.has(f.real)) marks.set(f.real,this.stat(f.real).mark);
    const same = (f: Found) => marks.get(f.real) === st.mark;
    const at: SkillAt[] = [];
    for (const h of HARNESSES) {
      const f = this.source(h, all);
      if (f) at.push({ who: h.who, dir: f.path, link: f.link, same: same(f), ...(f.folder !== h.dir ? { via: f.folder } : {}) });
    }
    const differ = all.some(f => !same(f));
    return { name, ...(st.title && st.title !== name ? { title: st.title } : {}), desc: st.desc || "", ...(st.version ? { version: st.version } : {}), home, files: st.files, size: st.size, mark: st.mark, hash: st.hash, at, differ } as Skill;
  }

  /** 指纹和 SKILL.md 信息。先只 stat 一遍算签名，没变就用缓存，不重读内容。 */
  private stat(dir: string): Stat {
    const items: { rel: string; kind: "f" | "l"; size: number; mtime: number; change: number; inode: number; abs: string }[] = [];
    const todo = [""];
    let visited = 0;
    while (todo.length && visited < MAX_WALK) {
      const rel = todo.pop()!;
      let list: fs.Dirent[];
      try { list = fs.readdirSync(path.join(dir, rel), { withFileTypes: true }); } catch { continue; }
      for (const e of list) {
        if (SKIP.has(e.name)) continue;
        if (++visited > MAX_WALK) break;
        const r = rel ? `${rel}/${e.name}` : e.name, abs = path.join(dir, r);
        try {
          const s = fs.lstatSync(abs);
          if (s.isDirectory()) todo.push(r);
          else if (s.isSymbolicLink()) {
            // 副本不会带出技能根目录的链接，指纹也忽略它们，避免把外部路径带进公共区。
            try { if (this.within(fs.realpathSync.native(abs), dir)) items.push({ rel: r, kind: "l", size: 0, mtime: s.mtimeMs, change:s.ctimeMs, inode:s.ino, abs }); } catch { /* 断链不带 */ }
          }
          else if (s.isFile()) items.push({ rel: r, kind: "f", size: s.size, mtime: s.mtimeMs, change:s.ctimeMs, inode:s.ino, abs });
        } catch { /* 读的时候消失了 */ }
      }
    }
    items.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
    const sig = createHash("sha1").update(items.map(i => `${i.kind}|${i.rel}|${i.size}|${i.mtime}|${i.change}|${i.inode}`).join("\n")).digest("hex");
    const hit = this.cache.get(dir);
    if (hit?.sig === sig) return hit.stat;
    const h = createHash("sha256");
    let budget = MAX_BYTES, size = 0;
    items.forEach((i, n) => {
      h.update(`${i.kind}:${i.rel}\0`);
      size += i.size;
      try {
        if (i.kind === "l") h.update(`@${path.relative(dir, fs.realpathSync.native(i.abs))}`);
        else if (n < MAX_FILES && i.size <= budget) { budget -= i.size; h.update(fs.readFileSync(i.abs)); }
        else h.update(`${i.size}:${i.mtime}`); // 超限的文件只看大小和修改时间
      } catch { h.update("?"); }
    });
    const hash = h.digest("hex");
    const stat: Stat = { mark: hash.slice(0, 16), hash, files: items.length, size, ...this.meta(dir) };
    this.cache.set(dir, { sig, stat });
    return stat;
  }

  private meta(dir: string): { title?: string; desc: string; version?: string } {
    let text = "";
    try {
      const fd = fs.openSync(path.join(dir, "SKILL.md"), "r");
      try { const b = Buffer.alloc(64 << 10), n = fs.readSync(fd, b, 0, b.length, 0); text = b.subarray(0, n).toString("utf8"); } finally { fs.closeSync(fd); }
    } catch { /* 没有就用文件夹名 */ }
    const y = frontmatter(text);
    const meta = y.metadata ? frontmatter("---\n" + y.metadata + "\n---") : {};
    return { title: y.name || undefined, desc: y.description ?? "", version: y.version || meta.version || undefined };
  }

  /** 复制文件夹。里面的软链接：指向文件夹外面的不要，指向里面的原样重建；不复制 .git、node_modules。 */
  private copy(src: string, dest: string, root: string, copyRoot = dest) {
    fs.mkdirSync(dest, { mode: 0o755 });
    for (const e of fs.readdirSync(src, { withFileTypes: true })) {
      if (SKIP.has(e.name)) continue;
      const from = path.join(src, e.name), to = path.join(dest, e.name);
      if (e.isSymbolicLink()) {
        try {
          const resolved = fs.realpathSync(from);
          if (this.within(resolved, root)) {
            const link = fs.readlinkSync(from);
            // 绝对链接若原样复制会继续指回 Harness 原目录，改成副本内的相对链接。
            const target = path.isAbsolute(link)
              ? path.relative(path.dirname(to), path.join(copyRoot, path.relative(root, resolved))) || "."
              : link;
            fs.symlinkSync(target, to);
          }
        } catch { /* 断链不带 */ }
      } else if (e.isDirectory()) this.copy(from, to, root, copyRoot);
      else if (e.isFile()) fs.copyFileSync(from, to, fs.constants.COPYFILE_EXCL);
    }
  }
}

/** 只认开头 --- 之间的顶层键：带引号、| 和 > 多行、续行。不引入 YAML 库。 */
export function frontmatter(text: string): Record<string, string> {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  const out: Record<string, string> = {};
  if (lines[0]?.trim() !== "---") return out;
  const end = lines.findIndex((l, i) => i > 0 && l.trim() === "---");
  const body = lines.slice(1, end < 0 ? undefined : end);
  for (let i = 0; i < body.length; i++) {
    const m = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(body[i]);
    if (!m) continue;
    const key = m[1], rest = m[2].trim(), block: string[] = [];
    while (i + 1 < body.length && (/^\s/.test(body[i + 1]) || body[i + 1] === "")) block.push(body[++i]);
    while (block.length && !block[block.length - 1].trim()) block.pop();
    const ind = Math.min(...block.filter(l => l.trim()).map(l => /^\s*/.exec(l)![0].length), Infinity);
    const cut = block.map(l => l.slice(Number.isFinite(ind) ? ind : 0));
    if (key === "metadata" && !rest) { out.metadata = cut.join("\n"); continue; }
    const fold = /^([|>])[+-]?\d*$/.exec(rest);
    if (fold) out[key] = fold[1] === "|" ? cut.join("\n").trim() : cut.reduce((s, l) => (l ? (s && !s.endsWith("\n") ? s + " " : s) + l : s + "\n"), "").trim();
    else out[key] = scalar([rest, ...cut.map(l => l.trim())].filter(Boolean).join(" "));
  }
  return out;
}

function scalar(v: string): string {
  v = v.trim();
  if (v.startsWith('"')) {
    const m = /^"((?:[^"\\]|\\.)*)"/.exec(v);
    if (m) return m[1].replace(/\\(.)/g, (_, c: string) => ({ n: "\n", t: "\t" } as Record<string, string>)[c] ?? c);
  }
  if (v.startsWith("'")) {
    const m = /^'((?:[^']|'')*)'/.exec(v);
    if (m) return m[1].replace(/''/g, "'");
  }
  return v.replace(/\s+#.*$/, "");
}

// 清单和任务里固定的是当时的真实目录。之后即使目录被换成链接，也不能跟去别处。
export function skillRead(file: string, skillFiles: string[]): boolean {
  if (!path.isAbsolute(file) || file.split(path.sep).includes("..")) return false;
  try {
    const target = fs.realpathSync.native(file);
    return skillFiles.some(f => target.startsWith(path.dirname(f) + path.sep)) && fs.statSync(target).isFile();
  } catch { return false; }
}
