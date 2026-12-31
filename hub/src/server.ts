import { disks } from "./disk";
import { translated, originalPicks } from "./language";
import { accepts, mobileReview, origin } from "./remote/reviews";
// 后台的门面：只听 127.0.0.1。
//
// 谁能进来：
// - /api/* 和 /ws 要应用口令。口令由外壳生成，只给自己的窗口：不然 Agent 在终端里 curl 一下，就能替用户点「允许」。
// - /run/mcp 认每一轮的一次性口令（bridge.ts），只能用这一轮给它的几个工具。
// - /f/<口令> 是对话里提到的影音和图片，一个口令只认一个文件（files.ts）。
// - 页面本身（app/dist）谁都能读，里面没有数据。
// Host 只认本机：别的网站把自己的域名解析到 127.0.0.1 也进不来。
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { randomUUID, timingSafeEqual } from "node:crypto";
import { WebSocketServer, type WebSocket } from "ws";
import { KEY_HEADER, type AppState, type Push, type Settings } from "../../product/contract";
import type { AppCalls as Calls } from "./documents";
type Call = keyof Calls;
import { preview } from "./preview";
import { documentKind, type DocumentResult } from "./documents";
import type { SiteReport } from "../../product/web";
import type { Site } from "../../shared/web";
import type { RemoteState } from "../../shared/remote";
import { lang, t } from "../../product/i18n";
import { Accounts } from "./accounts/accounts";
import { Bridge } from "./engine/bridge";
import { startRun } from "./engine/engine";
import { Files } from "./files";
import { lean, phoneBoard, phoneDetail, TalkFeed } from "./pool/board";
import { Pool, type PoolOpts } from "./pool/pool";
import { Remote, executable, type RemoteDeps } from "./remote/remote";
import { Uploads } from "./remote/desk-files";
import { DeskSession } from "./remote/desk";
import { ClipAuto } from "./carry/auto";
import type { Board } from "./carry/clip";
import { Tray } from "./tray";
import { hire, plainEnv } from "./own";
import { PowerError } from "./power/actions";
import { powerService, type Driver } from "./power/service";
import { reminders } from "./notify/events";
import { glance, launch } from "./glance";
import type { FromShell, GlanceReply, GlanceRequest, PermissionFocus, RemoteNotice } from "../../product/shell";
import { Skills } from "./skills/skills";
import { checkFiles } from "./pool/parts/projects";
import { Finder } from "./pool/find";

export interface ServerOpts { onGlance?(m: GlanceReply): void; dir: string; port: number; key: string; root: string; log(s: string): void; /** 碰不碰人真的在用的那块剪贴板。只有装好的应用才是真；不说就用随机的私有剪贴板，跑测试、看演示时不动用户的东西。 */ clipboard?: true; /** 外壳要跟着变的：语言、黑白、手机连没连、有几段在干活、权限申请。 */ tell?(m: { settings: Settings } | RemoteNotice | { busy: number } | { sites: Site[]; request: string } | { perm: "input" | "screen" }): void; env?: NodeJS.ProcessEnv; /** 窗口没了、后台自己留着的时候，重新打开应用会来敲一下：把窗口叫回来。不用口令，能做的也只有开窗口。 */ wake?(look: boolean): object | undefined; /** 试界面用的假引擎和假账号（tools/try/stage.ts）。 */ fake?: { power?: Driver; clip?: Pick<ConstructorParameters<typeof ClipAuto>[0], "invoke" | "watch">; open?(args: string[]): Promise<unknown>; tunnel?: Pick<RemoteDeps, "cloudflared" | "reach" | "network" | "register" | "listen" | "addresses">; command?: PoolOpts["command"]; start: PoolOpts["start"]; accounts(changed: () => void): Accounts } }
const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp", ".woff2": "font/woff2", ".json": "application/json" };
const CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self'; font-src 'self'; connect-src 'self' ws://127.0.0.1:* ws://localhost:*; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const same = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };
/** 哪些后台推送会改变手机板的摘要。成员快照包含总控名字和模型，不能漏掉。 */
export function shouldTellBoard(p: Push): boolean {
  if (p.t === "talk" || p.t === "talk-gone" || "thread" in p) return true;
  return p.t === "project" || p.t === "project-gone" || (p.t === "set" && !!(p.asks || p.members));
}
/** 未知扩展名也可以安全读成源码。这里复用文档预览的边界，不执行或暴露二进制内容。 */
export const previewUnknown = (base: string | undefined, target: string): Promise<DocumentResult> => preview(base, target, true);

export async function serve(o: ServerOpts) {
  let closed = false;
  const watchers = new Set<(p: Push) => void>();
  let events: ReturnType<typeof reminders> | undefined;
  let power: ReturnType<typeof powerService> | undefined;
  const clients = new Set<WebSocket>();
  // 后台窗口或休眠中的客户端读不动时，重连按快照恢复，避免持续积压整段正文。
  const highWater = new WeakMap<WebSocket, number>();
  const push = (p: Push) => {
    if (closed) return;
    for (const fn of watchers) fn(p);
    events?.push(p);
    if (p.t === "talk" || p.t === "talk-gone") later("awake", () => power?.sync());
    if (p.t === "talk-gone") feed.drop(p.id);
    if (p.t === "project-gone") feed.reset();
    if (!clients.size) return feed.reset();
    if (p.t === "talk") return feed.push(p.talk);
    cast(p);
  };
  const cast = (p: Push) => {
    // 多个窗口共用同一份 UTF-8 字节，仍按文本帧发送。
    let message: string | Buffer | undefined;
    for (const client of clients) {
      if (client.readyState !== client.OPEN) continue;
      if (client.bufferedAmount > (highWater.get(client) ?? 8 << 20)) client.terminate();
      else {
        message ??= clients.size === 1 ? JSON.stringify(p) : Buffer.from(JSON.stringify(p));
        client.send(message, { binary: false });
      }
    }
  };
  const feed = new TalkFeed(cast);
  let port = o.port, pool!: Pool;
  const moved = () => later("members", () => { pool?.exportLanes(); push({ t: "set", members: accounts.members(), ...(pool ? { lanes: pool.lanes() } : {}), setups: accounts.setups(), town: accounts.town(), bench: accounts.bench?.() ?? [] }); });
  const accounts: Accounts = o.fake?.accounts(moved) ?? new Accounts({ dir: o.dir, env: o.env ?? process.env, log: o.log, changed: moved, reread: o.tell ? (sites, request) => o.tell?.({ sites, request }) : undefined, hidden: () => pool?.store.base.settings.hidden ?? [] });
  // 一家一家查完都会叫一次：攒一下再推
  const timers = new Map<string, NodeJS.Timeout>();
  const later = (k: string, fn: () => void) => { if (!closed && !timers.has(k)) timers.set(k, setTimeout(() => { timers.delete(k); fn(); }, 80)); };
  const bridge = new Bridge(o.dir, () => `http://127.0.0.1:${port}`);
  let stage: RemoteState["stage"] | undefined;
  let boardAt = 0;
  let boardTimer: NodeJS.Timeout | undefined;
  const source = () => {
    const members = new Map(accounts.members().map(m => [m.id, m]));
    return {
      talks: Array.from(pool.store.talks.values(), s => s.talk), projects: pool.store.base.projects,
      asks: pool.asks.map(translated), thread: (id: string) => pool.store.cachedThread(id),
      member: (id: string) => members.get(id), now: Date.now(),
    };
  };
  const board = () => {
    clearTimeout(boardTimer);
    boardTimer = undefined;
    boardAt = Date.now();
    return phoneBoard(source());
  };
  const tellBoard = (p: Push) => {
    if (closed || stage !== "live") return;
    let id: string | undefined;
    if (p.t === "talk") id = p.talk.id;
    else if (p.t === "talk-gone") id = p.id;
    else if ("thread" in p) {
      if (pool.store.talks.has(p.thread)) id = p.thread;
      else for (const { talk } of pool.store.talks.values()) {
        if (talk.ses.some(s => s.id === p.thread)) { id = talk.id; break; }
      }
    // 成员的额度、名称和模型变化也会影响手机板上的总控信息。只看 asks
    // 会让账号检查后的 set.members 一直留在旧快照里，直到下一条对话事件。
    } else if (!shouldTellBoard(p)) return;
    remote.changed(id);
    if (!boardTimer) boardTimer = setTimeout(() => {
      boardTimer = undefined;
      if (stage === "live") remote.setBoard(remote.local(board));
    }, Math.max(0, boardAt + 1000 - Date.now()));
  };
  const native = (name: string) => {
    const file = path.join(o.root, "native", name, "dist", "sp-" + name);
    return process.platform === "darwin" && executable(file) ? file : "";
  };
  let version = "";
  try {
    const app = JSON.parse(fs.readFileSync(path.join(o.root, "package.json"), "utf8"));
    if (typeof app.version === "string") version = app.version;
  } catch { /* 独立启动时可能没有包信息 */ }
  const input = native("input"), helper = native("power"), clipper = native("clip");
  const pasteboard: Board = { bin: clipper, ...(o.clipboard ? { general: true as const } : { privateName: randomUUID() }) };
  /** 眼下连着的那台的对话门面。推剪贴板里的图片要用它那次连接的 ref。 */
  let desk: DeskSession | undefined;
  const clip = clipper ? new ClipAuto({
    home: o.dir, board: pasteboard, log: o.log, ...o.fake?.clip, peer: () => remote.peer(),
    deliver: given => {
      if (!desk) return false;
      const made = desk.clip(given), sent = remote.push({ t: "clip", clip: made });
      if (!sent) desk.unclip(made);
      return sent;
    },
    rescue: async held => { await ("text" in held ? tray.text(held.text, tray.mac) : tray.copy(held.image, tray.mac, t("剪贴板图片") + ".png")); },
  }) : undefined;
  const name = () => os.hostname().replace(/\.local$/, "");
  const tray = new Tray({
    home: o.dir, name, changed: push, bin: clipper || undefined, link: clip?.link, log: o.log,
    open: o.fake?.open ?? (args => new Promise<void>((done, no) => {
      hire("/usr/bin/open", args, { env: plainEnv(), stdio: "ignore", timeout: 10_000 }).once("error", no).once("close", code => code ? no(new Error("open")) : done());
    })),
  });
  const uploads = new Uploads(o.dir);
  const remote: Remote = new Remote({
    macVersion: version || undefined,
    ...o.fake?.tunnel, home: o.env?.HOME,
    reviews: () => reviews(), activity: injected => power?.activity(injected),
    devicesChanged: () => events?.notify.syncDevices(),
    left: owner => uploads.drop(owner),
    desk: (send, can, device, owner) => {
      can.push("desk", "files");
      const controls = power && (o.fake?.power || executable(helper)) ? power.controls : undefined;
      if (controls) {
        if (executable(input)) can.push("power", "unlock");
        can.push("wake");
      }
      if (clip) can.push("tray");
      if (device) can.push("notify");
      return desk = new DeskSession({
        finder: new Finder(pool.store),
        disconnected: session => { if (desk === session) desk = undefined; },
        sent: (project, sid) => pool.store.sent(project, sid),
        state: () => ({ talks: Array.from(pool.store.talks.values(), s => s.talk), members: accounts.members(), days: pool.store.base.days, projects: pool.store.base.projects, asks: pool.asks.map(translated), settings: pool.store.base.settings, lanes: pool.lanes() }), calls,
        subscribe: fn => { watchers.add(fn); return () => watchers.delete(fn); },
        mac: { name: os.hostname(), os: os.release(), app: version },
        home: o.dir, now: Date.now, log: o.log, push: send, uploads, owner,
        root: id => pool.store.project(id)?.path, thread: id => pool.store.thread(id), tail: (id, o) => pool.store.tail(id, o),
        cached: id => pool.store.cachedThread(id), opened: lang => {
          if (device) events?.notify.language(device, lang);
          remote.refresh();
        },
        power: can.includes("power") ? controls : controls && { wake: controls.wake },
        clip, tray: clip && { tray, from: () => {
          const who = remote.peer();
          return { ...(who?.device ? { id: who.device } : {}), name: who?.name ?? "", kind: who?.kind ?? "phone" };
        } },
        notify: device ? (op, a) => events!.notify.call(device, op, a) : undefined,
      });
    },
    board, detail: async id => {
      const current = source();
      if (current.thread(id)) return phoneDetail(current, id);
      // 先核对可见范围，再从末尾异步读到最近的答复和六步进度。读盘期间可能切换项目。
      if (!phoneDetail(current, id)) return;
      let said = false, steps = 0;
      const items = await pool.store.peek(id, row => {
        if (row.t === "say") said = true;
        if (row.t === "steps") steps += row.list.length;
        return said && steps >= 6;
      });
      return phoneDetail({ ...source(), thread: () => items }, id);
    }, phoneDir: path.join(o.root, "phone/dist"), helper: input, lang, log: o.log, dir: o.dir, ask: (what) => o.tell?.({ perm: what }), water: () => pool.store.base.settings.water ?? "tide", onInstall: (remoteInstall) => push({ t: "set", remoteInstall }) });
  const env = o.env ?? process.env;
  pool = new Pool({ env, quotaStarted: (talk, job) => events?.quota(talk, job), ...(o.fake?.command ? { command: o.fake.command } : {}), dir: o.dir, accounts, start: o.fake?.start ?? ((r) => startRun(r, bridge)), push: (p) => { push(p); tellBoard(p); if ((p.t === "set" && p.asks) || p.t==="project" || p.t==="project-gone") tellPhone(); if (p.t === "talk") working(); }, log: o.log });
  events = reminders(o.dir, pool, remote, () => power);
  const startPower = () => {
    if (!helper && !o.fake?.power) return;
    power = powerService({
      home: o.dir, helper, pool, remote, driver: o.fake?.power,
      report: e => push({ t: "oops", text: e instanceof PowerError ? e.message : t("电源设置没有生效，请再试一次") }),
      battery: () => events?.battery(),
    });
  };
  startPower();
  // 有活在干的时候外壳不让电脑自己睡：睡了网就断，活全停
  let busy = 0;
  const working = () => later("busy", () => { const n = pool.busy(); if (n !== busy) o.tell?.({ busy: (busy = n) }); });
  // 手机只接收后台算好的授权范围。
  const reviews = () => {
    const members = accounts.members();
    return pool.asks.slice(0, 20).map(a => {
      const from = origin(a, members, pool.store.talks.get(a.talk)?.talk);
      return mobileReview(translated(a), from.who, pool.store.project(a.project)?.name, from, pool.store.base.projects);
    });
  };
  const tellPhone = () => remote.setAsks(remote.local(reviews));
  remote.onAnswer((id, ok, picks, keep) => {
    const a = remote.local(reviews).find(x=>x.id===id);
    if (!a || ((ok || keep !== undefined) && !accepts(a,ok,picks,keep))) throw new Error(t("不支持此回复方式"));
    if (keep !== undefined) {
      return pool.answer({id,do:keep});
    }
    if (!picks) return pool.answer({ id, do: ok ? "yes" : "no" });
    const ask = pool.asks.find(a => a.id === id);
    if (!ask) return;
    const original = remote.local(() => originalPicks(ask, picks));
    if (original.every((x): x is string => x !== undefined)) pool.answer({ id, do: "choose", picks: original });
  });
  let phoneIdle = false, capture = false;
  remote.onChange((r) => {
    push({ t: "set", remote: r });
    const changed = r.stage !== stage || phoneIdle !== !!r.phone?.idle;
    if (!changed && capture === remote.needsCapture) return;
    capture = remote.needsCapture;
    phoneIdle = !!r.phone?.idle;
    stage = r.stage;
    if (changed) power?.sync();
    if (stage !== "live") {
      clearTimeout(boardTimer);
      boardTimer = undefined;
    }
    o.tell?.({ stage, idle: phoneIdle, capture });
  });

  const state = (): AppState => ({ spread: pool.spread, syncs: pool.syncs(), settings: pool.store.base.settings, members: accounts.members(), vendors: accounts.vendors(), lanes: pool.lanes(), projects: pool.store.base.projects, talks: [...pool.store.talks.values()].map((s) => s.talk), asks: pool.asks, trusts: pool.store.base.trusts, days: pool.store.base.days, remote: remote.state(), remoteInstall: remote.installState(), setups: accounts.setups(), town: accounts.town(), bench: accounts.bench?.() ?? [] });
  const none = {};
  // 测试的临时主目录从 env.HOME 来
  const skills = new Skills(o.env?.HOME ?? os.homedir(), o.dir), finder = new Finder(pool.store);
  const localPower = () => {
    if (!power) throw new Error(t("这台电脑还不支持"));
    return power.calls;
  };
  const calls: { [K in Call]: (a: Calls[K][0]) => Calls[K][1] | Promise<Calls[K][1]> } = {
    "power.allow": () => localPower()["power.allow"](),
    "power.clean": () => localPower()["power.clean"](),
    "power.state": () => localPower()["power.state"](),
    "power.awake": a => localPower()["power.awake"](a),
    ...tray.local,
    "clip.state": async () => clip ? clip.state() : { on: false, access: "unknown" },
    "clip.auto": async a => {
      if (typeof a.on !== "boolean" || Object.keys(a).length !== 1) throw new Error(t("操作失败，请重试"));
      if (!clip) throw new Error(t("这台电脑还不支持"));
      return clip.auto(a.on);
    },
    "project.add": (a) => pool.openProject(a), "project.set": async (a) => (await pool.setProject(a), none), "project.drop": async (a) => (await pool.dropProject(a.id), none),
    "memo.add": async a => {
      const p = pool.store.project(a.project);
      if (p && a.file) await checkFiles(p.path, [a.text]);
      return pool.addMemo(a);
    }, "memo.set": (a) => (pool.setMemo(a), none), "memo.drop": (a) => (pool.dropMemo(a), none),
    "sync.run": (a) => (pool.sync(a.who), none),
    "outside.list": (a) => pool.outside(a.project), "talk.adopt": (a) => pool.adopt(a),
    "talk.where": (a) => pool.where(a.talk), "talk.show": (a) => pool.show(a.talk),
    "talk.send": (a) => pool.deliver(a), "talk.unsay": (a) => pool.unsay(a.talk, a.item), "talk.find": (a) => finder.find(typeof a.q === "string" ? a.q : ""), "talk.stop": (a) => (pool.stop(a.talk, a.waitOnly === true), none), "talk.resume": (a) => (pool.resume(a.talk), none), "talk.move": (a) => (pool.move(a.talk, a.job), none), "job.stop": (a) => (pool.stopJob(a.talk, a.job), none), "talk.plan": (a) => (pool.plan(a), none), "talk.set": async (a) => (await pool.setTalk(a), none),
    thread: (a) => pool.known(a.id) ? pool.store.view(a.id, { ...(typeof a.before === "string" ? { before: a.before } : {}), ...(typeof a.limit === "number" ? { limit: a.limit } : {}) }) : { items: [] },
    "file.preview": async a => {
      const base = pool.store.project(a.project)?.path;
      const result = await preview(base, a.path);
      return !documentKind(a.path) && "problem" in result && result.problem === "outside" ? previewUnknown(base, a.path) : result;
    },
    "file.look": async (a) => {
      // 对话可能已经被移除。不能让失效的项目扩大到整个主目录。
      const base = pool.store.project(a.project)?.path;
      if (!base || !Array.isArray(a.paths)) return { list: Array.isArray(a.paths) ? a.paths.slice(0,100).map(() => null) : [] };
      const paths = a.paths.slice(0,100);
      return { list: await files.look(base, paths, { pasted: path.join(o.dir, "pasted"), attached: pool.attached(a.project, paths) }) };
    },
    answer: async (a) => {
      if (!pool.asks.some(x => x.id === a.id)) throw new Error(t("此请求已处理或已过期"));
      await pool.answer(a); return none;
    }, "trust.drop": async (a) => (await pool.dropTrust(a.id), none),
    "lanes.set": (a) => (pool.setLanes(a.lanes), none), // 成员上的说明是查的时候写好的话，换了语言重查一遍
    "settings.set": (a) => {
      const was = lang(), wasHidden = JSON.stringify(pool.store.base.settings.hidden ?? []);
      pool.setSettings(a);
      o.tell?.({ settings: pool.store.base.settings });
      if (JSON.stringify(pool.store.base.settings.hidden ?? []) !== wasHidden) changed();
      if (lang() !== was) void accounts.check(true);
      return none;
    },
    "member.check": (a) => {
      if (!a.soft) accounts.unbar?.(a.id);
      void accounts.check(!a.soft, a.id).catch(() => o.log("成员检查未完成"));
      return none;
    },
    // 登录要等人在浏览器里点，几分钟都有可能：先回话，结果从成员状态里看
    "member.login": (a) => { void accounts.login(a.id).catch((e: Error) => push({ t: "oops", text: e.message })); return none; },
    "tool.setup": (a) => { void accounts.setup(a).catch(() => {}); return none; },
    "tool.stop": (a) => { accounts.stopTool(a.who, a.form); return none; },
    "tool.open": async (a) => { await accounts.open(a.who); return none; },
    "api.set": (a) => { accounts.setApi(a); return none; },
    "api.add": async (a) => { const r = await accounts.addApi(a); void accounts.check(true, r.id); return r; },
    "api.drop": async (a) => { accounts.dropApi(a.id); const saved=pool.forget(a.id); changed(); await saved; return none; },
    "api.town": (a) => { accounts.importTown(a.ids); void accounts.check(true); return none; },
    "api.bench": async (a) => { const r = await accounts.importBench(a.ids); if (r.added) void accounts.check(true); return r; },
    "agent.add": (a) => { const r = accounts.addAgent(a); changed(); return r; }, "agent.set": (a) => { accounts.setAgent(a); changed(); return none; },
    "agent.drop": async (a) => { accounts.dropAgent(a.id); const saved=pool.forget(a.id); changed(); await saved; return none; },
    "remote.start": (a) => { void remote.start(a.via === "lan" ? "lan" : a.via === "fixed" ? "fixed" : "tunnel", false, typeof a.address === "string" ? a.address : undefined); return none; }, "remote.install": () => { void remote.install(); return none; }, "remote.install.cancel": () => (remote.cancelInstall(), none), "remote.decide": async (a) => { await remote.decide(a.ok === true, a.keep === true); return none; }, "remote.stop": () => (remote.stop(), none),
    // 固定地址、记住的手机：只有应用自己的窗口点得到这里
    "remote.fixed": (a) => (remote.fix(String(a.host ?? "")), none), "remote.unfix": () => { void remote.unfix(); return none; }, "remote.cf": () => (remote.cloudflare(), none),
    "remote.near": async a => { if (typeof a.on === "boolean") await remote.setNear(a.on); return none; },
    "remote.pair": a => {
      if (typeof a.code !== "string" || !/^\d{6}$/.test(a.code) || Object.keys(a).length !== 1) throw new Error(t("请输入手机上显示的 6 位数字"));
      return remote.pair(a.code);
    },
    "remote.always": (a) => (remote.setAlways(a.on === true), none), "remote.forget": (a) => (remote.forget(String(a.id ?? "")), none),
    "remote.perm": (a) => (remote.askPermission(a.what === "screen" ? "screen" : "input"), none),
    "skills.list": () => skills.list(), "skills.set": (a) => skills.set(a), "skills.sync": (a) => skills.sync(a), "skills.unify": (a) => skills.unify(a),
    "skills.read": (a) => skills.read(a), "skills.add": (a) => skills.add(a),
  };
  const changed = () => push({ t: "set", members: accounts.members(), setups: accounts.setups(), town: accounts.town(), bench: accounts.bench?.() ?? [] });

  const ok = (q: http.IncomingMessage) => /^(127\.0\.0\.1|localhost):\d+$/.test(q.headers.host ?? "") && (!q.headers.origin || /^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(q.headers.origin));
  const body = (q: http.IncomingMessage, max: number) => new Promise<unknown>((r, no) => {
    const l: Buffer[] = []; let n = 0;
    q.on("data", (c: Buffer) => { n += c.length; if (n > max) { q.destroy(); no(new Error("too big")); } else l.push(c); }).on("error", no).on("end", () => { try { r(JSON.parse(Buffer.concat(l).toString("utf8") || "{}")); } catch { no(new Error("bad json")); } });
  });
  const send = (s: http.ServerResponse, code: number, v: unknown) => s.writeHead(code, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" }).end(JSON.stringify(v));
  const files = new Files(), app = path.join(o.root, "app/dist");
  const server = http.createServer(async (q, s) => {
    const url = new URL(q.url ?? "/", "http://x");
    try {
      if (!ok(q)) return send(s, 403, { error: "forbidden" });
      if (q.method === "POST" && url.pathname === "/run/mcp") {
        const key = q.headers["x-shark-run"], r = await bridge.serve(typeof key === "string" ? key : undefined, await body(q, 4 << 20));
        return send(s, r ? 200 : 403, r ?? { error: "forbidden" });
      }
      if (q.method === "POST" && url.pathname === "/wake") { const r = o.wake?.(url.search === "?look"); return send(s, r ? 200 : 409, r ?? {}); }
      if (url.pathname.startsWith("/api/")) {
        const key = q.headers[KEY_HEADER], fn = calls[url.pathname.slice(5) as Call] as ((a: never) => unknown) | undefined;
        if (q.method !== "POST" || typeof key !== "string" || !same(key, o.key)) return send(s, 403, { error: "forbidden" });
        if (!fn || !Object.hasOwn(calls, url.pathname.slice(5))) return send(s, 404, { error: "not found" });
        const a = await body(q, 16 << 20);
        if (typeof a !== "object" || a === null) return send(s, 400, { error: "bad request" });
        try { return send(s, 200, await fn(a as never)); } catch (e) { return send(s, 400, { error: e instanceof Error ? e.message : String(e) }); }
      }
      if (q.method !== "GET") return send(s, 404, { error: "not found" });
      if (url.pathname.startsWith("/f/")) return await files.serve(url.pathname.slice(3), q, s);
      // 截屏小窗的页面也从这里给：同一个来源，WebSocket 的来源检查才不用给 file:// 开口子
      const eye = url.pathname.startsWith("/capture/"), home = eye ? path.join(o.root, "shell/capture") : app;
      const file = path.join(home, path.normalize(url.pathname === "/" ? "/index.html" : decodeURIComponent(eye ? url.pathname.slice(8) : url.pathname)));
      if (!file.startsWith(home + path.sep) || (eye && !/^\/capture\/(index\.html|dist\/capture\.js)$/.test(url.pathname))) return send(s, 404, { error: "not found" });
      const data = await fs.promises.readFile(file).catch(() => undefined);
      if (!data) return send(s, 404, { error: "not found" });
      s.writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream", "content-security-policy": CSP, "cache-control": "no-cache", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" }).end(data);
    } catch { if (!s.headersSent) send(s, 400, { error: "bad request" }); else s.end(); }
  });
  // 口令放在子协议里带过来：放地址里会进日志
  const wss = new WebSocketServer({ noServer: true, maxPayload: 8 << 20, handleProtocols: () => "shark" });
  server.on("upgrade", (q, sock, head) => {
    const l = String(q.headers["sec-websocket-protocol"] ?? "").split(",").map((x) => x.trim()), key = l.find((x) => x.startsWith("key."))?.slice(4) ?? "", where = q.url;
    if (!ok(q) || !same(key, o.key) || (where !== "/ws" && where !== "/capture")) { sock.on("error", () => sock.destroy()); sock.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n"); return; }
    wss.handleUpgrade(q, sock, head, (ws) => {
      if (where === "/capture") return remote.attachHost(ws as never);
      clients.add(ws); ws.on("close", () => clients.delete(ws)).on("error", () => ws.terminate());
      pool.folders();
      feed.reset();
      const now = state(), hello = JSON.stringify({ t: "hello", state: { ...now, talks: now.talks.map(lean) } } satisfies Push);
      highWater.set(ws, Buffer.byteLength(hello) + (8 << 20));
      ws.send(hello);
      void accounts.check(); remote.look();
    });
  });
  await new Promise<void>((r, no) => { server.once("error", no); server.listen(o.port, "127.0.0.1", () => { server.off("error", no); r(); }); });
  port = (server.address() as { port: number }).port;
  o.tell?.({ settings: pool.store.base.settings });
  const round = () => disks.directories(pool.store.base.projects.map(p => p.path));
  const startup = round();
  void pool.folders(startup);
  const first = accounts.check();
  void first.then(() => {
    if (closed) return;
    pool.exportLanes();
    pool.sync(undefined, startup);
  }).catch(() => o.log("启动时检查成员或同步失败"));
  const widget = glance(pool, watchers, () => launch(o.root, o.dir), m => o.onGlance?.(m));
  remote.boot();
  let idle = 0;
  // 这里只唤醒到期检查，间隔和失败退避由各成员独立计算。
  const tick = setInterval(() => {
    void power?.refresh().catch(() => {});
    if (clients.size) {
      void accounts.check();
      const check = round();
      void pool.folders(check);
      pool.sync(undefined, check);
    } else if (++idle % 5 === 0) void accounts.check();
  }, 60000);
  return {
    port, pool, accounts,
    glance: (m: GlanceRequest) => { if (!closed && o.onGlance && process.platform === "darwin") widget.request(m); },
    shell: async (m: FromShell | PermissionFocus) => {
      if (m.t === "permission-focus") return remote.focusPermissions();
      if (m.t === "power" && (m.why === "resume" || m.why === "suspend")) await remote.network(m.why === "suspend");
      if (power) return power.shell(m);
      if (m.t === "wake") return { t: "woke" as const, n: m.n, sent: 0 };
    },
    busy: () => pool.busy(), going: () => pool.going(),
    /** 上次没做完的接上。等成员查过一遍再接，不然会当成谁都不在；查得太久也不干等。 */
    carryOn: async () => {
      let timer: NodeJS.Timeout | undefined;
      try {
        await Promise.race([first.catch(() => undefined), new Promise(resolve => { timer = setTimeout(resolve, 15000); })]);
        if (closed) return;
        pool.carryOn();
        events?.push({ t: "set", asks: pool.asks });
      } finally {
        clearTimeout(timer);
      }
    },
    /** 窗口没了：手机遥控要靠窗口截屏，先收起来；回来了再照原样等着。 */
    alone: () => { widget.disconnect(); power?.close(); power = undefined; remote.suspend(); }, back: () => { if (!power) startPower(); remote.boot(); o.tell?.({ settings: pool.store.base.settings }); if (stage) o.tell?.({ stage, idle: phoneIdle, capture }); o.tell?.({ busy }); },
    /** 外壳交进来的「登录官网读到的数」。校验在 accounts 里做。 */
    web: (report: SiteReport) => accounts.web(report),
    async close(quit = true) {
      closed = true;
      widget.disconnect();
      feed.reset();
      clearInterval(tick);
      clearTimeout(boardTimer);
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
      power?.close();
      events?.notify.close();
      const disconnected = remote.shutdown();
      uploads.close();
      pool.shut(quit);
      accounts.stop();
      for (const c of clients) c.terminate();
      wss.close();
      server.closeAllConnections();
      await Promise.all([disconnected, new Promise((r) => server.close(r))]);
      tray.close();
      await clip?.close().catch(() => {});
    },
  };
}
