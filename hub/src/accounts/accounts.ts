import { checkStitch, Stitch } from "./stitch";
import { canSpeak, speak, type Clip, type Spoken } from "./speech";
import fs from "node:fs";
import os from "node:os";
import { join } from "node:path";
import type { Calls, Harness, Job, Member, Project, Tool, Win } from "../../../product/contract";
import { t } from "../../../product/i18n";
import type { AcpFlavor } from "../engine/acp";
import { childEnv, findBin, isBundled, workerFlavor } from "./bins";
import { SITES, type Site, type WebReport } from "../../../shared/web";
import { validReport } from "./web-quota";
import { choices, vendors, pages } from "./vendors";
import { balance, xaiTeam, baseOf, type Memo, channel, choose, discover, isTool, migrateLegacyChannel, needCli, select, newId, type Channel } from "./api";
import { BENCH_SERVICE, benchToChannel, parseBenchPlist, readBenchPlist, type BenchItem, readInbox, keepInbox, inboxAt } from "./bench";
import { claudeModels, model, modelArg } from "./quota";
import { harnesses, missing, probe, subs } from "./subscriptions";
import { signIn } from "./run";
import { tokenReader } from "./tokens";
import { Relay } from "./relay";
import { harnessSetup } from "./harness";
import { identify, Queue, type Progress } from "../setup/queue";
import { SetupError } from "../setup/app-install";
import { appPath, environment, executor, inspectTool, install, loginInfo, openApp, type Exec } from "../setup/tools";
export { modelArg };

type ClaudeOptions = { dynamic: boolean; toolSearch: boolean };
export interface Launch {
  claudeOptions?: ClaudeOptions;
  profile?: string;
  harness: Harness;
  bin: string;
  env: NodeJS.ProcessEnv;
  args?: string[];
  flavor?: AcpFlavor;
  model?: string;
  lastError?(): string | undefined;
  close(): void;
}
const keys = (c: Channel) => c.mgmtKey ? [c.apiKey, c.mgmtKey] : [c.apiKey];
interface Options {
  dir: string;
  env?: NodeJS.ProcessEnv;
  log: (s: string) => void;
  changed: () => void;
  exec?: Exec;
  fetchFn?: typeof fetch;
  now?: () => number;
  hidden?: () => string[];
  reread?: (sites: Site[]) => void;
  /** 读取 Mac 实用工作台偏好设置 XML plist（测试注入假输出，不读宿主偏好设置）。 */
  benchPlist?: () => string | undefined;
}
type Agent = Calls["agent.add"][0] & { id: string; call: boolean };
interface Store {
  connections: Channel[];
  agents: Agent[];
}

export class Accounts {
  private readonly env: NodeJS.ProcessEnv;
  private readonly now: () => number;
  private readonly file: string;
  private readonly webFile: string;
  private readonly reports = new Map<Site, WebReport>();
  #store: Store = { connections: [], agents: [] };
  private readonly cache = new Map<string, Member & { hasMgmt?: boolean; mgmtFailure?: { n: number; text: string } }>();
  private readonly exhausted = new Map<string, number>();
  private readonly stale = new Map<string, number>();
  /** 套餐用不了的那几家，和给人看的原因。 */
  private readonly blocked = new Map<string, string>();
  private readonly relay = new Relay();
  private readonly stopSignal = new AbortController();
  private readonly logins = new Map<string, Promise<void>>();
  private queue: Queue;
  private versions = new Map<string, Map<string, Promise<Tool>>>();
  /** 命令行更新跑完后记下：这一家在什么时候确认过是哪一版。一天之内、版本没变就标成最新。 */
  private confirmed = new Map<string, { version: string; at: number }>();
  private townList?: { at: number; items: { id: string; name: string }[] };
  private benchList?: { at: number; items: BenchItem[] };
  private special = new Map<string, Win>();
  private authType?: string;
  private checking?: Promise<void>;
  private checked = -Infinity;
  private readonly memo: Memo = new Map();
  private readonly asked = new Map<string, number>();
  vendors = vendors;

  constructor(private o: Options) {
    this.env = { ...(o.env ?? process.env) };
    this.env.HOME ||= os.homedir();
    this.now = o.now ?? Date.now;
    this.queue = new Queue(async ({ who, form, step }, signal, progress) => {
      const exec = this.exec(signal);
      try {
        if (step !== "login") {
          const onVersion = form === "cli" && step === "update" ? (version: string) => {
            this.confirmed.set(who, { version, at: this.now() });
            const target = this.cache.get(who);
            if (target) target.cli = { has: true, version };
          } : undefined;
          return await install(who, form === "cli", step === "update", this.env, signal, progress, exec, o.fetchFn, onVersion);
        }
        if (form === "app") {
          await openApp(who, this.env, exec);
          return t("请在桌面应用中登录");
        }
        await this.doLogin(who, signal, progress);
        return t("已登录");
      } finally {
        // 其它成员可能还要查二十秒，不能让它们拖住停止按钮。
        const recheck = () => {
          if (step !== "login") this.versions.delete(who);
          this.checked = -Infinity;
          void this.check();
        };
        if (this.checking) void this.checking.then(recheck);
        else recheck();
      }
    }, o.changed, this.now);
    this.file = join(o.dir, "channels.json");
    if (fs.existsSync(this.file)) {
      try {
        const data = JSON.parse(fs.readFileSync(this.file, "utf8"));
        if (!Array.isArray(data.connections) || data.connections.some((c: Channel) => !c.apiKey || !URL.canParse(c.baseUrl))) throw new Error();
        const connections = data.connections.map((c: Channel) => migrateLegacyChannel(c));
        const agents = data.agents ?? [];
        this.#store = { connections, agents };
        if (connections.some((c: Channel, i: number) => c !== data.connections[i])) {
          try { fs.writeFileSync(this.file, JSON.stringify({ connections, agents }), { mode: 0o600 }); } catch { throw new Error(t("无法保存账号文件")); }
        }
      } catch {
        throw new Error(t("无法读取账号文件"));
      }
    }
    this.webFile = join(o.dir, "web-quota.json");
    try {
      const reports = JSON.parse(fs.readFileSync(this.webFile, "utf8"));
      if (Array.isArray(reports)) for (const row of reports) {
        const report = this.validate(row);
        if (report?.state === "in") this.reports.set(report.site, report);
      }
    } catch { /* 第一次启动还没有缓存 */ }
    this.sync();
  }

  private validate(input: WebReport) {
    const report = validReport(input, this.now());
    const reading = report?.reading;
    if (reading && this.#store.connections.some(c => keys(c).some(key => reading.plan?.includes(key) || reading.money?.unit.includes(key)))) return;
    return report;
  }

  web(input: WebReport): void {
    const report = this.validate(input);
    if (!report) return;
    const { site, state, at } = report;
    if (state === "fail") return this.o.log("quota web " + site + ": fail");
    if ((this.reports.get(site)?.at ?? -1) > at) return;
    if (state === "out") this.reports.delete(site);
    else this.reports.set(site, report);
    const tmp = this.webFile + "." + newId("api");
    try {
      fs.mkdirSync(this.o.dir, { recursive: true, mode: 0o700 });
      fs.writeFileSync(tmp, JSON.stringify([...this.reports.values()]), { mode: 0o600, flag: "wx" });
      fs.renameSync(tmp, this.webFile);
    } catch {
      try { fs.unlinkSync(tmp); } catch {}
      this.o.log("quota web: write failed");
    }
    this.o.changed();
  }

  private site(m: Member, preset?: string): Site | undefined {
    if (m.kind === "sub") {
      const h = m.harness;
      if (h === "kimi" || h === "minimax" || h === "workbuddy" || h === "qwen") return h;
      // ZCode 有智谱 API 密钥时直接问到了（上面 withQuota 先看 wins），走到这里是只有账号登录：去官网读
      if (h === "zcode") return "zcode";
    } else if (preset === "xai" && m.money) return;
    else if (preset === "stitch" || preset === "anthropic" || preset === "openai" || preset === "xai") return preset;
    else if (preset === "gemini") return "google";
    else if (preset === "qwen") return "aliyun";
    else if (preset === "doubao") return "volc";
    // MiniMax 的套餐密钥读得到窗口时，不需要去官网看按量余额。
    else if (preset === "minimax" && !m.wins?.length) return "minimaxpay";
  }

  /** 用户在群游里加的智谱 GLM 渠道（国内站或国际站）：ZCode 读额度时优先用它的密钥。 */
  private zhipuChannel() {
    const c = this.#store.connections.find(c => { if (isTool(c)) return false; try { const h = new URL(c.baseUrl).hostname; return h === "api.z.ai" || /(^|\.)bigmodel\.cn$/.test(h); } catch { return false; } });
    return c && { apiKey: c.apiKey, baseUrl: c.baseUrl };
  }

  private hiddenSet() {
    return new Set((this.o.hidden?.() ?? []).filter((id) => (harnesses as readonly string[]).includes(id)));
  }

  webSites(): Site[] {
    const active = new Set<Site>();
    const hidden = this.hiddenSet();
    for (const m of this.cache.values()) {
      if (m.kind === "sub" && (hidden.has(m.id) || !m.cli?.has)) continue;
      const site = this.site(m, this.#store.connections.find(c => c.id === m.id)?.preset);
      if (site) active.add(site);
    }
    return SITES.filter(site => active.has(site));
  }

  // 网页读数只在读取时合并，过期、退出不会污染命令行和接口缓存。
  private withQuota(m: Member): Member {
    // 命令行的令牌问到了但没有额度数据（Kimi 套餐不含 Kimi Code）：照实说读过了，不再催用户去官网。
    if (m.wins?.length || m.money || m.quota?.via === "cli") return m;
    const preset = m.kind === "api" ? this.#store.connections.find(c => c.id === m.id)?.preset : undefined;
    const site = this.site(m, preset);
    if (site) {
      const report = this.reports.get(site);
      if (report && this.now() - report.at <= 86400000)
        return { ...m, ...report.reading, quota: { via: "web", at: report.at } };
      return { ...m, quota: { via: "web", need: true, ...(preset && pages[preset] ? { page: pages[preset] } : {}) } };
    }
    if (preset && pages[preset]) return { ...m, quota: { page: pages[preset] } };
    return m;
  }

  private sync() {
    const prepare = (id: string, h: Harness, name: string, api?: Channel) => {
      const old = this.cache.get(id);
      const tool = !!api && isTool(api);
      const bin = tool ? undefined : findBin(h, this.env);
      const installed = tool || !!bin;
      const state = installed ? (old && old.state !== "missing" ? old.state : api ? "ready" : "checking") : "missing";
      this.cache.set(id, {
        id,
        kind: api ? "api" : "sub",
        name,
        base: api ? baseOf(api) : h === "gemini" ? "antigravity" : h,
        models: tool ? [] : api?.models ?? (h === "claude" ? claudeModels : []),
        ...(({ name: _, harnesses: __, ...rest }) => rest)((old ?? {}) as Partial<Member>), // 名字不留旧的：换了语言也要换
        state,
        harness: h,
        why: installed ? (old?.state === "missing" ? undefined : old?.why) : api ? needCli(api) : missing(h),
        ...(api ? {
          ...(api.preset === "xai" ? { hasMgmt: !!api.mgmtKey } : {}),
          ...(old?.hasMgmt && !api.mgmtKey ? { money: undefined, quota: undefined } : {}),
          ...(tool ? { tool: true, models: [] } : { harnesses: choices(api.preset, api.protocol) }),
          plan: old?.quota?.via === "api" ? old.plan : vendors().find((v) => v.id === api.preset)?.name,
        } : {
          cli: bin
            ? (() => {
                const base: Tool = old?.cli?.has ? { ...old.cli } : { has: true };
                if (isBundled(bin)) base.bundled = true;
                else delete base.bundled;
                return base;
              })()
            : { has: false },
          app: appPath(h, this.env) ? old?.app?.has ? old.app : { has: true } : { has: false },
        }),
      });
    };
    for (const h of harnesses) prepare(h, h, t(subs[h][0]));
    for (const c of this.#store.connections) prepare(c.id, choose(c, this.env), c.name, c);
  }

  private save(connections: Channel[], agents = this.#store.agents) {
    for (const c of connections) {
      if (agents.some((a) => [a.name, a.model, a.job].some((v) => keys(c).some(key => v?.includes(key))))) throw new Error(t("不要在自建 agent 信息中填写密钥"));
    }
    const tmp = this.file + "." + newId("api");
    try {
      fs.mkdirSync(this.o.dir, { recursive: true, mode: 0o700 });
      fs.writeFileSync(tmp, JSON.stringify({ connections, agents }), { mode: 0o600, flag: "wx" });
      fs.renameSync(tmp, this.file);
    } catch {
      try {
        fs.unlinkSync(tmp);
      } catch { }
      throw new Error(t("无法保存账号文件"));
    }
    for (const old of this.#store.connections)
      if (!connections.some(c => c.id === old.id)) {
        this.cache.delete(old.id);
        this.relay.drop(old.id);
      }
    this.#store = { connections, agents };
    this.sync();
    this.o.changed();
  }

  private current(w: Win): Win {
    return w.reset !== undefined && w.reset <= this.now() ? { ...w, left: 100, guess: true } : w;
  }
  private withLatest(m: Member): Member {
    if (m.kind !== "sub" || !m.cli?.has || m.cli.bundled || !m.cli.version) return m;
    const ok = this.confirmed.get(m.id);
    if (!ok || ok.version !== m.cli.version) return m;
    const age = this.now() - ok.at;
    if (age < 0 || age > 86400000) return m;
    return { ...m, cli: { ...m.cli, latest: ok.at } };
  }
  members(): Member[] {
    const hidden = this.hiddenSet();
    const result = Array.from(this.cache.values())
      .filter((raw) => !(raw.kind === "sub" && hidden.has(raw.id)))
      .map((raw) => {
        const m = this.withLatest(this.withQuota(raw));
        return { ...m, wins: m.wins?.map(w => this.current(w)) };
      });
    for (const { id, name, ...agent } of this.#store.agents) {
      const base = result.find((m) => m.id === agent.of);
      if (base) result.push({ ...base, id, name, agent, kind: "agent" });
    }
    for (const m of result) {
      const until = this.exhausted.get(m.agent?.of ?? m.id);
      if (until && until > this.now()) m.spent = until;
      if (m.state === "ready" && (this.stale.get(m.agent?.of ?? m.id) ?? 0) > this.now()) Object.assign(m, { state: "login", why: t("登录已过期，请重新登录") });
      const no = this.blocked.get(m.agent?.of ?? m.id);
      if (no && m.state === "ready") Object.assign(m, { state: "off", why: no });
      if (m.tool) m.note = t("出图工具。放进分工表后，总控派的出图任务由它生成设计图，保存在项目的 design/stitch/");
      else if (m.harness === "gemini") m.note = t("修改项目内文件不询问，运行命令和修改项目外文件时询问");
      else if (m.harness === "minimax") m.note = t("它判定安全的命令和修改不询问，仅联网操作询问");
    }
    return structuredClone(result);
  }
  private source(id: string) {
    return this.#store.agents.find((a) => a.id === id)?.of ?? id;
  }
  /** 干活时才发现登录过期了：有的家列模型不用登录，光看那个会一直以为它在。重新登录之前（最多半小时）不派给它。 */
  expired(id: string) {
    this.stale.set(this.source(id), this.now() + 1800000);
    this.o.changed();
  }
  /** 套餐用不了：登录是好的，查起来也是「就绪」，只有真跑了才知道。记着，别再派给它；点「再试一次」会重新算。 */
  barred(id: string, why: string) {
    this.blocked.set(this.source(id), why);
    this.o.changed();
  }
  /** 用户点了「再试一次」：也许已经续费了，重新算。 */
  unbar() {
    this.blocked.clear();
  }
  spent(id: string, until = this.now() + 1800000) {
    this.exhausted.set(this.source(id), until);
    this.o.changed();
  }
  left(id: string): number | null {
    const agent = this.#store.agents.find((a) => a.id === id);
    return this.modelLeft(id, agent?.model ?? "");
  }
  modelLeft(id: string, model: string): number | null {
    const base = this.source(id);
    if ((this.exhausted.get(base) ?? -Infinity) > this.now()) return 0;
    const wins = this.modelWindows(id, model);
    return wins.length ? Math.min(...wins.map(w => w.left)) : null;
  }
  /** 保留模型独有的窗口和猜测标记，等恢复时不能只看通用额度。 */
  modelWindows(id: string, model: string) {
    const base = this.source(id), m = this.cache.get(base);
    const wins = [...(m ? this.withQuota(m).wins ?? [] : [])];
    if (base === "claude") for (const [key, win] of this.special) if (model.toLowerCase().includes(key)) wins.push(win);
    return wins.map(w => this.current(w));
  }

  private deadline(ms = 20000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), ms);
    return { signal: AbortSignal.any([this.stopSignal.signal, controller.signal]), clear: () => clearTimeout(timer) };
  }
  /** within：距上一轮不到这么久就不再问（毫秒）。界面看得见窗口时带 soft 来问，这里放宽到 45 秒。 */
  check(force = false, within = 180000): Promise<void> {
    if (this.checking) return this.checking;
    if (this.stopSignal.signal.aborted || (!force && this.now() - this.checked < within)) return Promise.resolve();
    if (force) this.versions.clear();
    this.sync();
    const snapshot = this.#store.connections;
    const hidden = this.hiddenSet();
    const active = [...this.cache.values()].filter((m) => !(m.kind === "sub" && hidden.has(m.id)));
    this.checking = Promise.all(active.flatMap((m) => m.kind === "sub" ? [this.refresh(m), this.detect(m)] : [this.refresh(m)]))
      .then(() => {
        for (const m of this.members()) {
          const summary = [m.quota?.via ?? "none", ...(m.wins ?? []).map(w => w.name + " " + w.left)];
          if (m.money) summary.push("money");
          this.o.log("quota " + m.id + ": " + summary.join(" "));
        }
        if (this.#store.connections === snapshot) this.checked = this.now();
      })
      .finally(() => {
        this.checking = undefined;
      });
    return this.checking;
  }
  /** 活做完后只查涉及的成员，20 秒内不重复问。等额度到点时强制重查。 */
  async fresh(ids: string[], force = false): Promise<void> {
    if (this.stopSignal.signal.aborted) return;
    if (this.checking) await this.checking.catch(() => undefined);
    const at = this.now();
    const hidden = this.hiddenSet();
    const todo = [...new Set(ids.map((id) => this.source(id)))].flatMap((id) => {
      const m = this.cache.get(id);
      return m && !(m.kind === "sub" && hidden.has(m.id)) && m.state !== "missing" && (force || at - (this.asked.get(id) ?? -Infinity) >= 20000) ? [m] : [];
    });
    if (!todo.length) return;
    if (force && todo.some(m => this.withQuota(m).quota?.via === "web")) {
      const sites = this.webSites();
      if (sites.length) this.o.reread?.(sites);
    }
    for (const m of todo) this.asked.set(m.id, at);
    await Promise.all(todo.map((m) => this.refresh(m)));
    this.o.changed();
  }
  private exec(signal: AbortSignal) {
    return this.o.exec ?? executor(this.clean(), signal);
  }
  private async detect(m: Member) {
    const cache = this.versions.get(m.id) ?? new Map<string, Promise<Tool>>();
    this.versions.set(m.id, cache);
    const read = (path: string | undefined, app: boolean) => {
      const key = JSON.stringify([app, path]);
      if (!cache.has(key)) cache.set(key, inspectTool(path, app, this.exec(this.stopSignal.signal)).catch(() => ({ has: !!path, ...(!app && isBundled(path) ? { bundled: true } : {}) })));
      return cache.get(key)!;
    };
    const [cli, app] = await Promise.all([read(findBin(m.harness, this.env), false), read(appPath(m.harness, this.env), true)]);
    const target = this.cache.get(m.id);
    if (target && !this.stopSignal.signal.aborted) {
      Object.assign(target, { cli, app });
      this.o.changed();
    }
  }
  private async refresh(m: Member, parent?: AbortSignal) {
    const deadline = this.deadline();
    const signal = parent ? AbortSignal.any([parent, deadline.signal]) : deadline.signal;
    const c = this.#store.connections.find((c) => c.id === m.id);
    let patch: Partial<Member> = {};
    this.asked.set(m.id, this.now());
    try {
      if (c && isTool(c)) {
        const status = await checkStitch(c, signal);
        patch = status === "ok"
          ? { state: "ready", why: undefined, models: [] }
          : { state: "off", why: status === "auth" ? t("密钥验证未通过，请更换后重试") : t("无法连接接口，请检查接口地址和网络") };
      } else if (c) {
        let why: string | undefined;
        const [found, usage] = await Promise.all([discover(c, this.env, signal).catch((e: Error) => { why = e.message; return undefined; }), balance(c, signal, this.now(), this.memo).catch(() => undefined)]);
        const models = found?.models;
        if (found) {
          c.protocol = found.protocol;
          c.harness = found.harness;
          patch.harnesses = choices(c.preset, found.protocol);
          patch.harness = found.harness;
        }
        if (c.preset === "xai" && !usage?.money) Object.assign(patch, { money: undefined, quota: undefined });
        if (models?.length) patch.models = models;
        if (usage) {
          const { none, ...rest } = usage;
          Object.assign(patch, rest);
          if (usage.money || usage.wins?.length) patch.quota = { via: "api", at: this.now() };
          else if (none) patch.quota = { none: true };
          else if ("wins" in usage) patch.quota = undefined;
        }
        if (m.state !== "missing")
          Object.assign(patch, models ? { state: "ready", why: undefined } : { state: "off", why });
      } else if (m.state !== "missing") {
        const cwd = fs.mkdtempSync(join(os.tmpdir(), "shark-check-"));
        try {
          const r = await probe(m.harness, { bin: findBin(m.harness, this.env)!, env: this.clean(), cwd, signal }, this.now());
          patch = r.member;
          if (patch.wins?.length) patch.quota = { via: "cli", at: this.now() };
          if (r.special && r.member.wins) this.special = r.special;
          if (m.id === "qwen") this.authType = r.authType;
          // 命令行自己不给查额度的几家：探测完（它自己会刷新令牌）再拿它存的登录问官方接口。
          const read = patch.state === "ready" ? tokenReader(m.harness) : undefined;
          const got = read && (await read({ home: this.env.HOME!, now: this.now(), signal, channel: m.harness === "zcode" ? this.zhipuChannel() : undefined }).catch(() => undefined));
          if (got) {
            if (got.wins?.length) patch.wins = got.wins;
            else if (got.none) patch.wins = undefined;
            if (got.plan) patch.plan = got.plan;
            patch.quota = { via: "cli", at: this.now(), ...(got.none ? { none: true } : {}) };
          }
        } finally {
          fs.rmSync(cwd, { recursive: true, force: true });
        }
      }
    } catch {
      patch = { state: "off", why: t("未收到命令行响应") };
    }
    deadline.clear();
    const target = this.cache.get(m.id);
    if (target && !parent?.aborted && !this.stopSignal.signal.aborted && (!c || this.#store.connections.includes(c))) {
      Object.assign(target, patch);
      this.o.changed();
    }
  }

  setups() { return this.queue.list(); }
  setup(a: Calls["tool.setup"][0]) { return this.queue.add(a); }
  stopTool(who: string) { this.queue.stop(identify(who)); }
  async open(who: string) { await openApp(identify(who), this.env, this.exec(this.stopSignal.signal)); }

  async login(id: string): Promise<void> {
    const running = this.logins.get(id);
    if (running) return running;
    const task = this.setup({ who: id, form: "cli", step: "login" }).finally(() => this.logins.delete(id));
    this.logins.set(id, task);
    return task;
  }
  private async doLogin(h: Harness, parent: AbortSignal, progress: Progress) {
    const bin = findBin(h, this.env);
    if (!bin) throw new SetupError(missing(h));
    this.sync();
    await this.refresh(this.cache.get(h)!, parent);
    parent.throwIfAborted();
    const state = this.cache.get(h)?.state;
    if (state === "ready" && (h === "workbuddy" || !this.stale.has(h))) return;
    // WorkBuddy 重新认证会先退出，没查清时也不要冒险。
    if (h === "workbuddy" && state !== "login") throw new SetupError(t("暂无法检测登录状态"));
    const deadline = this.deadline(600000);
    const signal = AbortSignal.any([parent, deadline.signal]);
    const note = t("请在浏览器中登录");
    progress(note);
    let url: string | undefined, code: string | undefined;
    const output = (raw: string) => {
      const info = loginInfo(h, raw);
      url = info.url ?? url;
      code = info.code ?? code;
      if (url || code) progress(note, url, code);
    };
    const cwd = fs.mkdtempSync(join(os.tmpdir(), "shark-login-"));
    const stop = new AbortController();
    try {
      const login = signIn(h, { bin, output, env: environment(this.clean()), cwd, signal: AbortSignal.any([signal, stop.signal]) }).catch(() => false);
      while (!signal.aborted) {
        const ended = await Promise.race([login, new Promise<undefined>((r) => setTimeout(() => r(undefined), 3000).unref())]);
        if (ended === undefined && this.stale.has(h)) continue;
        if (signal.aborted) break;
        await this.refresh(this.cache.get(h)!, signal);
        if (this.cache.get(h)?.state === "ready" && (!this.stale.has(h) || ended)) {
          this.stale.delete(h);
          return;
        }
        if (ended !== undefined) break;
      }
      throw new SetupError(signal.aborted ? t("登录已取消或超时") : t("未检测到登录状态，请重试"));
    } finally {
      deadline.clear();
      stop.abort();
      fs.rmSync(cwd, { recursive: true, force: true });
    }
  }

  private async verifyChannel(c: Channel) {
    if (!isTool(c)) {
      if (c.harness) select(c, c.harness, this.env);
      else {
        c.harness = choose(c, this.env);
        if (!findBin(c.harness, this.env)) throw new Error(needCli(c));
      }
    }
    const { signal, clear } = this.deadline();
    try {
      if (isTool(c)) {
        const status = await checkStitch(c, signal);
        if (status === "auth") throw new Error(t("密钥验证未通过，请更换后重试"));
        if (status !== "ok") throw new Error(t("无法连接接口，请检查接口地址和网络"));
        c.models = [];
      } else {
        let found: Channel;
        try {
          found = await discover(c, this.env, signal);
        } catch (err) {
          // 有些兼容网关不提供模型目录，用户填了模型名时仍可直接接入。
          if (c.defaultModel && err instanceof Error && err.message === t("接口没有返回可用模型，请检查接口地址或填写模型名")) {
            c.models = [model(c.defaultModel)];
            c.harness ??= choose(c, this.env);
            if (!findBin(c.harness, this.env)) throw new Error(needCli(c));
            return;
          }
          throw err;
        }
        c.protocol = found.protocol;
        c.harness = found.harness;
        c.models = found.models;
      }
    } finally {
      clear();
    }
  }
  async addApi(a: Calls["api.add"][0]) {
    const c = channel(a);
    await this.verifyChannel(c);
    this.save([...this.#store.connections, c]);
    this.checked = -Infinity;
    return { id: c.id };
  }
  setApi({ id, harness, mgmt }: Calls["api.set"][0]) {
    const c = this.#store.connections.find(c => c.id === id);
    if (!c) throw new Error(t("未找到该账号"));
    const next = { ...c };
    if (harness !== undefined) {
      // 自定义网关两种协议都能用时，命令行选择就是用户对协议的选择。
      const protocol = c.preset === "custom"
        ? harness === "claude" ? "anthropic" : harness === "codex" || harness === "qwen" || harness === "gemini" ? "openai" : c.protocol
        : c.protocol;
      const candidate = protocol === c.protocol ? c : { ...c, protocol };
      next.protocol = protocol;
      next.harness = select(candidate, harness, this.env);
    }
    const commit = () => {
      if (!this.#store.connections.includes(c)) throw new Error(t("未找到该账号"));
      this.save(this.#store.connections.map(old => old === c ? next : old));
    };
    if (mgmt === undefined) {
      if (next.harness !== c.harness) commit();
      return;
    }
    const invalid = t("管理密钥验证未通过，请检查后重试");
    if (c.preset !== "xai") throw new Error(invalid);
    if (mgmt === null) {
      delete next.mgmtKey;
      return commit();
    }
    if (typeof mgmt !== "string" || !mgmt.trim()) throw new Error(invalid);
    next.mgmtKey = mgmt.trim();
    const task = xaiTeam(next, AbortSignal.timeout(15000)).then(team => {
      if (!team) throw new Error(invalid);
      commit();
      const member = this.cache.get(id);
      if (member) {
        delete member.mgmtFailure;
        void this.refresh(member);
      }
    });
    // api.set 的入口立即应答。界面靠成员推送确认保存或失败，重复失败也要能分辨。
    void task.catch(() => {
      const member = this.cache.get(id);
      if (!member) return;
      member.mgmtFailure = { n: (member.mgmtFailure?.n ?? 0) + 1, text: invalid };
      this.o.changed();
    });
    return task;
  }
  dropApi(id: string) {
    const remaining = this.#store.connections.filter((c) => c.id !== id);
    if (remaining.length === this.#store.connections.length) return;
    if (this.#store.agents.some((a) => a.of === id)) throw new Error(t("请先删除使用此 API 的自建 agent"));
    this.save(remaining);
  }
  #town(): Channel[] {
    try {
      const data = JSON.parse(fs.readFileSync(join(this.env.HOME!, ".baigongzhen/channels.json"), "utf8"));
      return data.connections.filter(
        (c: Channel) =>
          typeof c.apiKey === "string" &&
          c.apiKey &&
          typeof c.id === "string" &&
          typeof c.name === "string" &&
          !c.id.includes(c.apiKey) &&
          !c.name.includes(c.apiKey),
      );
    } catch {
      return [];
    }
  }
  town() {
    const at = this.now();
    if (!this.townList || at - this.townList.at >= 30000)
      this.townList = { at, items: this.#town().map(({ id, name }) => ({ id, name })) };
    return structuredClone(this.townList.items);
  }
  importTown(ids: string[]) {
    const imported = this.#town()
      .filter((c) => ids.includes(c.id))
      .map((c) =>
        channel(
          {
            vendor: c.preset,
            name: c.name,
            url: c.baseUrl,
            key: c.apiKey,
            model: c.defaultModel,
            harness: (c.harness as string) === "antigravity" ? "gemini" : c.harness,
          },
          c.protocol,
        ),
      );
    if (imported.length) this.save([...this.#store.connections, ...imported]);
    this.checked = -Infinity;
  }
  #bench(): BenchItem[] {
    // 工作台交过来的收件文件里有的排在前面（那几条不用再问钥匙串）；清单里另有的照旧。
    const inbox = readInbox(this.o.dir, this.now()).map(({ key: _key, ...item }) => item);
    const seen = new Set(inbox.map((item) => item.id));
    return [...inbox, ...parseBenchPlist(this.o.benchPlist ? this.o.benchPlist() : readBenchPlist(this.env)).filter((item) => !seen.has(item.id))];
  }
  bench(): { id: string; name: string }[] {
    const at = this.now();
    if (!this.benchList || at - this.benchList.at >= 30000)
      this.benchList = { at, items: this.#bench() };
    const existing = new Set(this.#store.connections.map((c) => c.name.trim()));
    return structuredClone(
      this.benchList.items
        .filter((item) => item.brand !== "opencode" && !existing.has(item.name))
        .map(({ id, name }) => ({ id, name })),
    );
  }
  async importBench(ids: string[]): Promise<{ added: number; skipped: string[] }> {
    const want = [...new Set(Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : [])];
    const items = this.#bench().filter((item) => item.brand !== "opencode");
    this.benchList = { at: this.now(), items };
    const byId = new Map(items.map((item) => [item.id, item]));
    let added = 0;
    const skipped: string[] = [];
    const exec = this.exec(this.stopSignal.signal);
    const exportedAt = inboxAt(this.o.dir);
    let inbox = readInbox(this.o.dir, this.now());
    const hadInbox = inbox.length > 0;
    for (const id of want) {
      if (this.stopSignal.signal.aborted) break;
      const item = byId.get(id);
      if (!item) continue;
      const handed = inbox.find((x) => x.id === id);
      if (this.#store.connections.some((c) => c.name.trim() === item.name)) {
        skipped.push(item.name);
        continue;
      }
      // 密钥由系统钥匙串交出，系统会自己弹窗；输出绝不进日志、返回值和报错。
      // 工作台已经交过来的直接用，不再问钥匙串（它的条目只认工作台自己的签名，别的程序去读每条都要输密码）。
      const res = handed ? { ok: true, stdout: handed.key, stderr: "" } : await exec("/usr/bin/security", ["find-generic-password", "-s", BENCH_SERVICE, "-a", item.id, "-w"], { timeout: 120000 }).catch(() => ({
        ok: false,
        stdout: "",
        stderr: "",
      }));
      const apiKey = res.ok ? res.stdout.replace(/[\r\n]+$/, "") : "";
      if (!apiKey) {
        skipped.push(item.name);
        continue;
      }
      try {
        const { add, protocol } = benchToChannel(item, apiKey);
        const c = channel(add, protocol);
        await this.verifyChannel(c);
        this.save([...this.#store.connections, c]);
        added++;
        inbox = inbox.filter((x) => x.id !== id);
      } catch {
        skipped.push(item.name);
      }
    }
    // 取走的从收件文件里去掉，取完就删；群游里已经有同名渠道的那几条也不留。
    if (hadInbox) keepInbox(this.o.dir, inbox.filter((x) => !this.#store.connections.some((c) => c.name.trim() === x.name)), exportedAt);
    if (added) this.checked = -Infinity;
    return { added, skipped };
  }
  addAgent(a: Calls["agent.add"][0]) {
    const base = this.cache.get(a.of);
    if (!base || (base.kind === "sub" && this.hiddenSet().has(a.of))) throw new Error(t("未找到该账号"));
    if (base.tool) throw new Error(t("{name} 是出图工具，不能直接接活", { name: base.name }));
    const id = newId("ag");
    this.save(this.#store.connections, [...this.#store.agents, { ...a, id, call: true }]);
    return { id };
  }
  setAgent(a: Calls["agent.set"][0]) {
    const agents = this.#store.agents.map((old) => (old.id === a.id ? { ...old, ...a, of: old.of } : old));
    this.save(this.#store.connections, agents);
  }
  dropAgent(id: string) {
    this.save(
      this.#store.connections,
      this.#store.agents.filter((a) => a.id !== id),
    );
  }

  /** 给命令行的环境：里面不能有用户存在这里的任何一把密钥。 */
  private clean(): NodeJS.ProcessEnv {
    const env = childEnv(this.env);
    for (const c of this.#store.connections) for (const apiKey of keys(c)) for (const k of Object.keys(env)) if (env[k] === apiKey || (apiKey.length >= 12 && env[k]?.includes(apiKey))) delete env[k]; // 本机模型的密钥常常随手填个 local，按「包含」删会把 PATH 也删了
    return env;
  }
  private readonly stitch = new Stitch();
  async draw(p: Project, job: Job, signal: AbortSignal) {
    const c = this.#store.connections.find(c => c.id === job.who && c.preset === "stitch");
    if (!c) throw new Error(t("账号不可用"));
    return this.stitch.draw(this.o.dir, c, p, job, AbortSignal.any([signal, this.stopSignal.signal]));
  }
  /** 能生成配音的账号：官方 OpenAI 接口，暂停使用的不算。 */
  private voice() { return this.#store.connections.find((c) => canSpeak(c) && this.members().find((m) => m.id === c.id)?.state === "ready"); }
  speaker = (): string | undefined => this.voice()?.name;
  speak(root: string, clips: Clip[], signal: AbortSignal): Promise<Spoken> {
    const c = this.voice(); if (!c) throw new Error(t("账号不可用"));
    return speak(c, root, clips, AbortSignal.any([signal, this.stopSignal.signal]));
  }
  // 同路径升级、切换软链后，账号列表上的版本可能还没刷新。
  private claudeHelp?: { key: string; result: Promise<ClaudeOptions | undefined> };
  private async claudeOptions(bin: string, version?: string) {
    const stat = fs.statSync(bin, { throwIfNoEntry: false });
    if (!stat) return;
    const key = JSON.stringify([bin, version, stat.dev, stat.ino, stat.ctimeMs, stat.size]);
    if (this.claudeHelp?.key !== key) {
      const result = this.exec(this.stopSignal.signal)(bin, ["--help"], { timeout: 3000 }).then(({ ok, stdout }) =>
        ok ? {
          dynamic: /^\s*--exclude-dynamic-system-prompt-sections(?:\s|$)/m.test(stdout),
          toolSearch: /\bToolSearch\b/.test(stdout),
        } : undefined,
      ).catch(() => undefined);
      this.claudeHelp = { key, result };
    }
    return this.claudeHelp.result;
  }
  async launch(id: string, model?: string): Promise<Launch> {
    const m = this.members().find((m) => m.id === id);
    if (!m || this.stopSignal.signal.aborted) throw new Error(t("账号不可用"));
    if (m.tool) throw new Error(t("{name} 是出图工具，不能直接接活", { name: m.name }));
    const harness = m.harness;
    // ZCode 的命令行一次只能说一句、跑完就退（--prompt），没有逐步问批准的协议（官方文档 05-permissions：没有批准端时需要批准的工具直接失败），接不进群游的批准流程。只能由外面的会话照分工表去派。
    if (harness === "zcode") throw new Error(t("ZCode 的命令行没有逐步询问的接口，暂时只能由外面的会话照分工表派给它"));
    const bin = findBin(harness, this.env);
    const c = this.#store.connections.find((c) => c.id === this.source(id));
    if (!bin) throw new Error(c ? needCli(c) : missing(harness));
    const env = this.clean();
    if (this.#store.connections.some((x) => keys(x).some(key => model?.includes(key)))) throw new Error(t("模型名称无效"));
    if (m.agent) model = modelArg(m, model || m.agent.model, m.agent.effort);
    else if (model && m.harness === "gemini") model = modelArg(m, model);
    if (!c) {
      const flavor =
        harness === "claude" || harness === "codex" || harness === "gemini" || harness === "grok"
          ? undefined
          : workerFlavor(harness, { authType: this.authType });
      const claudeOptions = harness === "claude" ? await this.claudeOptions(bin, m.cli?.version).catch(() => undefined) : undefined;
      if (this.stopSignal.signal.aborted) throw new Error(t("账号不可用"));
      return { harness, bin, env, model, flavor, claudeOptions, close() { } };
    }
    model ||= c.defaultModel || m.models[0]?.id;
    if (!model) throw new Error(t("请先选择模型"));
    const ticket = await this.relay.open(c, model).catch(() => {
      throw new Error(t("无法启动本机中转"));
    });
    try {
      if (!this.#store.connections.includes(c) || this.stopSignal.signal.aborted) throw new Error();
      const selected = choose(c, this.env);
      if (selected !== harness) throw new Error();
      const setup = harnessSetup({ harness: selected, model, env, protocol: c.protocol, dir: this.o.dir, url: ticket.url, token: ticket.token });
      return { bin, harness, ...setup, close: ticket.close, lastError: ticket.lastError };
    } catch {
      ticket.close();
      throw new Error(t("无法准备命令行配置"));
    }
  }
  stop() {
    this.queue.stop();
    this.stopSignal.abort();
    this.relay.stop();
  }
}
