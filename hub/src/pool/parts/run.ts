import { disks } from "../../disk";
import { createHash } from "node:crypto";
import path from "node:path";
import { total, type Effort, type Member, type Mode } from "../../../../product/contract";
import { t } from "../../../../product/i18n";
import { projectFiles } from "../../engine/boundary";
import { modelArg } from "../../accounts/quota";
import { codexComputerUse } from "../../engine/computerUse";
import { firstLine, showPath, str } from "../../engine/text";
import { INTERNAL, none, plus, type Run, type RunEnd, type RunOpts } from "../../engine/types";
import { READ_SKILL } from "../prompts";
import { Scribe } from "../scribe";
import { mark as trace } from "../../../../product/trail";
import { newId, type Native, type Saved } from "../store";
import { MIN, userMcpFor, type Plan, type QuotaChoice, bad, lively, PoolState, runFolders } from "./state";
import { getMember, engineEffortFor } from "./models";
import { subscription } from "./sync";
import { holdForDisk } from "./control";
import { status } from "./pause";
import { flush } from "./messages";
import { refresh, addNote } from "./settle";
import { tool } from "./tools";
import { backAt } from "./quotaWait";
import { allowed, quotaDry, askQuota } from "./quota";
import { close, askUser } from "./approval";

type Round = {
  m: Member;
  lean: boolean;
  skillFiles?: string[];
  model: string;
  effort: Effort;
  fast?: boolean;
  ultracode?: boolean;
  perm: Mode;
  system: string;
  prompt: string | ((computerUse?: string) => string);
  accepted?(): void;
  compact?(): void;
  work?: RunOpts["on"]["step"];
  reminded?(ok: boolean): void;
  nat: Native;
  tools: RunOpts["tools"];
  scribe: Scribe;
  cwd: string;
  plan?: Plan;
  used(n: number): void;
  hold(r: Run): void;
  /** 第一行要是标题，摘出来交给它，不进正文。 */ title?(v: string): void;
};
type Result = RunEnd & { quotaStopped?: boolean; quotaChoice?: QuotaChoice };

/** 旧进程可能晚几秒才释放会话，期间保留原会话和名额，不能触发换会话重试。 */
export async function run(ctx: PoolState, s: Saved, o: Round): Promise<Result> {
  for (let retries = 0; ; retries++) {
    const end = await attempt(ctx, s, o);
    if (end.ok || end.stopped || ctx.closing || o.m.harness !== "codex" ||
        !/already has an active writer/i.test(end.error ?? "")) return end;
    if (retries === 6)
      return { ok: false, why: "error", rejected: !o.plan, error: t("原会话仍被其他进程占用，请稍后再试") };
    const stopped = await new Promise<boolean>(resolve => {
      const timer = setTimeout(() => resolve(false), 5000);
      o.hold({ done: Promise.resolve(end), say: () => false, stop: () => { clearTimeout(timer); resolve(true); } });
    });
    if (stopped || ctx.closing) return { ok: false, stopped: true, why: "you" };
  }
}

/** 起一轮，把事件接到线上。总控和子 agent 都走这里。 */
async function attempt(ctx: PoolState, s: Saved, o: Round): Promise<Result> {
  const { scribe, plan, nat } = o,
    job = plan?.job,
    mine = new Set<string>();
  let seen = none();
  const lifetime = new AbortController();
  const of = o.m.agent ? getMember(ctx, o.m.agent.of) : o.m;
  // 卡住了要发现得了：那家的进程还在、却几分钟没有一点动静（模型没回、网半断）。跑着命令、等人点头的不算
  const limit = ctx.o.stall,
    busy = new Set<string>();
  let at = Date.now(),
    stuck = false,
    stopping = false,
    quotaStopped = false,
    dismissQuota: (() => void) | undefined,
    quotaChoice: QuotaChoice | undefined,
    contextTimer: NodeJS.Timeout | undefined,
    diskWatch: NodeJS.Timeout | undefined,
    watch: NodeJS.Timeout | undefined,
    dryWatch: NodeJS.Timeout | undefined;
  let shown = 0;
  const beat = () => {
    at = Date.now();
    if (!job) return;
    const trail = trace(job.trail, at - job.from);
    if (trail === job.trail) return;
    job.trail = trail;
    // 光在想、在写的时候没有新步骤，不会往界面推；隔一会儿推一次，免得看着像卡住了
    if (at - shown > 10000) {
      shown = at;
      refresh(ctx, s);
    }
  };
  let retryUntil: number | undefined;
  const progress = () => {
    beat();
    if (retryUntil !== undefined) {
      retryUntil = undefined;
      status(ctx, s, job?.id);
    }
  };
  const closeQuota = () => {
    dismissQuota?.();
  };
  // 等第一行：是「Title: …」就摘走，不是就原样放出去。没等到换行就来了别的动静，也先放出去
  let head: string | undefined = o.title ? "" : undefined;
  const flushTitle = (done = false) => {
    if (head === undefined) return;
    const i = head.indexOf("\n");
    if (i < 0 && !done && head.length < 160) return;
    const line = i < 0 ? head : head.slice(0, i),
      m = /^\s*(?:#+\s*)?\**(?:Title|标题)\**\s*[:：]\s*(.+?)\s*$/i.exec(line),
      rest = m ? head.slice(i < 0 ? head.length : i + 1).replace(/^\s*\n/, "") : head;
    head = undefined;
    if (m) o.title!(m[1]!);
    if (rest) scribe.text(rest);
  };
  const say = (d: string) => {
    if (head === undefined) return scribe.text(d);
    head += d;
    flushTitle();
  };
  try {
    const engineEffort = engineEffortFor(ctx, o.m, o.model, o.effort);
    const opening = ctx.o.accounts.launch(o.m.id, modelArg(of ?? o.m, o.model, engineEffort));
    // 准备账号时也能停止。迟到的资源由原请求释放，不能交给下一轮。
    let cancel!: () => void;
    const cancelled = new Promise<undefined>(resolve => { cancel = () => resolve(undefined); });
    o.hold({ stop: cancel, say: () => false, done: cancelled.then(() => ({ ok: false, stopped: true })) });
    const launch = await Promise.race([opening, cancelled]);
    if (!launch) {
      void opening.then(x => x.close()).catch(() => undefined);
      return { ok: false, stopped: true, why: "you" };
    }
    // 订阅账号沿用自己的 MCP 配置，API 账号由引擎隔离。
    const userMcp = userMcpFor(of);
    const computerUse = userMcp && launch.harness === "codex"
      ? await Promise.race([codexComputerUse(launch.env, !!job || o.perm === "plan"), cancelled.then(() => null)])
      : undefined;
    const files = o.skillFiles ?? [];
    const cancelledRun = () => ctx.closing || !!(plan ? lively(ctx, s).stop.get(plan.job.id) : lively(ctx, s).halt);
    let folder, project;
    try {
      while (!cancelledRun()) {
        folder = await disks.ready(o.cwd, cancelledRun);
        if (!folder?.dir || cancelledRun()) break;
        try { project = await projectFiles(o.cwd); break; }
        catch (e) { if (!disks.problem(o.cwd)) throw e; }
      }
    } catch (e) { launch.close(); throw e; }
    // 账号准备完成和停止可能在同一轮事件循环里发生。
    const live = lively(ctx, s);
    const stopped = plan ? live.stop.get(plan.job.id) : live.halt;
    if (computerUse === null || ctx.closing || stopped || !ctx.store.talks.has(s.talk.id)) {
      launch.close();
      return { ok: false, stopped: true, why: stopped ?? "quit" };
    }
    if (!folder?.dir) {
      launch.close();
      return { ok: false, why: "error", rejected: true, error: t("原来的文件夹已不在，任务已交回总控") };
    }
    if (plan && !plan.fixed && !allowed(ctx, plan)) {
      launch.close();
      return { ok: false, why: "error", error: t("分工表中没有其他可用成员") };
    }
    const initial = new Set(s.back.sent);
    const acknowledge = (ids: Set<string>) => {
      if (job || ctx.closing || lifetime.signal.aborted || !s.back.sent?.some(id => ids.has(id))) return;
      s.back.sent = s.back.sent.filter(id => !ids.has(id));
      if (!ctx.store.commit(s)) holdForDisk(ctx, s);
    };
    const dispatching = { signal: lifetime.signal, count: 0 };
    // 只记这一轮已交付的页指纹。压缩后的摘要不一定保留原文。
    const pages = new Map<string, string>();
    let nextContextSave = 0;
    const saveContext = () => {
      clearTimeout(contextTimer);
      contextTimer = undefined;
      if (lifetime.signal.aborted || ctx.closing) return;
      nextContextSave = Date.now() + 500;
      ctx.store.saveTalk(s);
    };
    const r = ctx.o.start({
      projectFiles: project,
      userMcp,
      ...(computerUse ? { computerUse } : {}),
      skillRoots: files.map((f) => path.dirname(f)),
      launch,
      name: o.m.name,
      cwd: o.cwd,
      prompt: typeof o.prompt === "string" ? o.prompt : o.prompt(computerUse?.instructions),
      system: o.system,
      ...(engineEffort ? { effort: engineEffort } : {}),
      ...(of?.kind === "sub" && ["claude", "codex"].includes(of.harness) ? { fast: o.fast === true } : {}),
      // 派出去的活也明说「关」：用户在 Claude 自己的设置里常开着的话，子任务会跟着编排工作流
      ...(of?.kind === "sub" && of.harness === "claude" ? { ultracode: o.ultracode === true } : {}),
      mode: o.perm,
      lean: o.lean,
      tools: [...o.tools, ...(files.length ? [READ_SKILL] : [])],
      ...(nat.id ? { session: nat.id } : {}),
      on: {
        activity: beat,
        retry: (tries, max, delay) => {
          if (stopping || lifetime.signal.aborted) return;
          beat();
          retryUntil = at + Math.min(Math.max(0, delay), 30 * MIN);
          status(ctx, s, job?.id, { who: o.m.id, job: job?.id, why: "busy", tries, since: at, next: retryUntil, api: { max } });
        },
        notice: (text) => ctx.o.push({ t: "oops", text }),
        session: (id) => {
          if (!job && nat.id && nat.id !== id) delete nat.solo;
          nat.id = id;
          if (!job && nat === s.back.boss && subscription(ctx, o.m)) {
            if (s.talk.native !== id) s.back.beforeTurn = { pos: 0 };
            s.talk.native = id;
            ctx.store.saveTalk(s);
          } else ctx.store.saveTalk(s, true);
        },
        text: (d) => {
          progress();
          say(d);
        },
        think: progress,
        pause: () => {
          if (head) flushTitle(true);
          scribe.pause();
        },
        step: (id, verb, what, file, callId = id) => {
          // 它先动手、后说话的时候，标题那一行还没来：缓冲里有字才结
          progress();
          busy.add(id);
          if (head) flushTitle(true);
          scribe.step(id, verb, what, file);
          if (!job && !lifetime.signal.aborted) {
            o.work?.(callId, verb, what);
            flush(ctx, s);
          }
          if (job) job.steps++;
          // 「只出方案」时它自己写的方案文件不算动了文件
          if (verb === "edit" && file && o.perm !== "plan") {
            const f = job?.dir ? path.resolve(o.cwd, file) : showPath(file, o.cwd);
            scribe.files.add(f);
            if (job && !job.files.includes(f)) job.files.push(f);
          }
          if (job) refresh(ctx, s);
        },
        progress: (id, what) => {
          beat();
          scribe.progress(id, what);
        },
        stepEnd: (id, ok, out) => {
          beat();
          busy.delete(id);
          scribe.stepEnd(id, ok, out);
        },
        tokens: (x) => {
          // 同一轮上报的是累计值。乱序的小计不能倒扣，分类校准即使总数不变也要记。
          if (Object.values(x).some((n) => !Number.isSafeInteger(n) || n < 0) || total(x) < total(seen)) return;
          const d = { in: x.in - seen.in, read: x.read - seen.read, write: x.write - seen.write, out: x.out - seen.out };
          seen = { ...x };
          if (job) job.tokens = plus(job.tokens, d);
          ctx.store.spend(s, o.m.id, d);
        },
        compact: (before) => {
          beat();
          pages.clear();
          o.compact?.();
          if (head) flushTitle(true);
          scribe.boundary();
          addNote(ctx, scribe.thread, { k: "compact", before });
        },
        context: (n, limit) => {
          if (lifetime.signal.aborted) return;
          const k = s.talk;
          // Claude 会单独用 -1 报窗口。子任务的 cap 是复用阈值，不能替换。
          const resized = !job && limit !== undefined && Number.isSafeInteger(limit) && limit > 0 && limit !== k.cap;
          if (resized) k.cap = limit;
          if (Number.isSafeInteger(n) && n > 0 && (job || n !== k.used)) o.used(n);
          else if (!resized) return;
          // 流式读数即时更新，合并保存和推送，结束时由 finally 提交最后一次。
          const delay = nextContextSave - Date.now();
          if (resized || delay <= 0) saveContext();
          else contextTimer ??= setTimeout(saveContext, delay);
        },
        accepted: () => {
          o.accepted?.();
          acknowledge(initial);
        },
        reminded: (ok) => {
          if (!lifetime.signal.aborted) o.reminded?.(ok);
        },
        heard: (id = live.unheard[0]) => {
          // 兼容只回 heard() 的引擎。用户插话在途时不会发内部提醒。
          if (!job && !lifetime.signal.aborted && (!id || id === INTERNAL)) return o.reminded?.(true);
          if (job || !id || lifetime.signal.aborted || !live.unheard.includes(id)) return;
          live.unheard = live.unheard.filter(x => x !== id);
          acknowledge(new Set([id]));
        },
        ask: (q) => {
          beat();
          return askUser(ctx, s, o.m.id, o.perm, q, mine, job, o.skillFiles, o.cwd, lifetime.signal).finally(beat);
        },
        call: async (name, args) => {
          if (lifetime.signal.aborted) return bad("This turn has ended.");
          beat();
          if (name === READ_SKILL.name) {
            if (args.name !== undefined && typeof args.name !== "string") return bad("Invalid skill name.");
            if (args.again !== undefined && typeof args.again !== "boolean") return bad("Invalid again.");
            const offset = args.offset === undefined ? 0 : args.offset;
            if (typeof offset !== "number" || !Number.isSafeInteger(offset) || offset < 0) return bad("Invalid offset.");
            const skill = str(args.name);
            if (!skill) {
              const q = String(args.query ?? "").toLowerCase();
              const entries = ctx.skills
                .selected()
                .filter((x) => files.includes(x.file) && (x.name + " " + x.desc).toLowerCase().includes(q));
              return (
                entries
                  .slice(offset, offset + 16)
                  .map((x) => x.name + " — " + x.desc.slice(0, 140))
                  .join("\n") + (entries.length > offset + 16 ? "\nNext offset " + (offset + 16) : "") || "No matches."
              );
            }
            const id = newId("skill");
            scribe.step(id, "read", "SKILL.md · " + firstLine(skill));
            try {
              const { text: body, file, next } = ctx.skills.readSelected(skill, files, offset);
              const key = JSON.stringify([file, offset]);
              const digest = createHash("sha256").update(body).digest("hex") + ":" + (next ?? "");
              scribe.stepEnd(id, true, "");
              if (!args.again && pages.get(key) === digest)
                return "Already read." + (next ? " Next offset " + next + "." : "") + " Reread with again:true.";
              if (pages.size >= 128 && !pages.has(key)) pages.delete(pages.keys().next().value!);
              pages.set(key, digest);
              return [file, body, ...(next ? ["Continued. Call read_skill with the same name and offset " + next + "."] : [])].join(
                "\n",
              );
            } catch (err) {
              scribe.stepEnd(id, false, "");
              throw err;
            }
          }
          if (job) return bad("No such worker tool.");
          // 自带工具没有厂商的 step 事件，但调用本身已经证明收到了消息。
          scribe.any = true;
          if (name !== "dispatch") return tool(ctx, s, name, args, nat, files);
          live.dispatching = dispatching;
          dispatching.count++;
          try {
            return await tool(ctx, s, name, args, nat, files);
          } finally {
            dispatching.count--;
            if (!dispatching.count && live.dispatching === dispatching) delete live.dispatching;
          }
        },
      },
    });
    const stop = () => {
      if (stopping) return;
      stopping = true;
      lifetime.abort();
      closeQuota();
      r.stop();
    };
    const running = { ...r, stop };
    runFolders.set(running,{dev:folder.dev, ino:folder.ino, mine});
    o.hold(running);
    // 额度检查通过后还可能排队、被取消或启动失败。拿到运行实例才提醒。
    if (plan ? plan.quotaReady : ctx.autoLeads.has(s)) {
      if (plan) delete plan.quotaReady;
      ctx.o.quotaStarted(s.talk.id, job?.id);
    }
    // CLI 自己卡在 chdir 或读盘时，后台可能没有别的文件请求。
    if (disks.group(o.cwd)) diskWatch = setInterval(() => {
      if (!disks.problem(o.cwd)) void disks.info(o.cwd).catch(() => {});
    }, 5000).unref();
    const waiting = () => [...mine].some((id) => ctx.waits.has(id));
    watch = setInterval(
      () => {
        if (disks.problem(o.cwd)) { at = Date.now(); return; }
        if (stopping || Date.now() - Math.max(at, retryUntil ?? 0) < limit || busy.size || waiting()) return;
        stuck = true;
        ctx.o.log(`stalled: ${o.m.id}`);
        stop();
      },
      Math.min(30000, limit / 2),
    );
    const stopForQuota = (choice?: QuotaChoice) => {
      quotaStopped = true;
      quotaChoice = choice;
      if (job && choice && choice.do !== "wait") ctx.o.accounts.spent(job.who, backAt(ctx, job.who, o.model));
      ctx.o.log(`out of quota: ${o.m.id}`);
      stop();
    };
    // 额度条见底时先问；有些命令行会闷着重试，安静太久就停下来等恢复
    let looked = 0;
    const checkQuota = () => {
      if (stopping || ctx.closing || disks.problem(o.cwd)) return;
      const dry = quotaDry(ctx, o.m.id),
        quiet = Date.now() - Math.max(at, retryUntil ?? 0);
      if (dry && plan && !plan.asked && !dismissQuota) dismissQuota = askQuota(ctx, plan, true, stopForQuota);
      if (busy.size || waiting()) return;
      if (dry && quiet >= limit / 8) stopForQuota();
      else if (!dry && quiet >= limit / 4 && looked !== at) {
        looked = at;
        void ctx.o.accounts.fresh?.([o.m.id]).catch(() => undefined);
      }
    };
    checkQuota();
    dryWatch = setInterval(checkQuota, Math.min(1000, limit / 8));
    const end = await r.done;
    lifetime.abort();
    if (disks.problem(o.cwd)) await disks.ready(o.cwd, cancelledRun);
    if (retryUntil !== undefined) progress();
    flushTitle(true);
    // 诊断信息不算模型输出，否则会把未送达的输入误记为已读。
    if (end.detail && !stuck && !quotaStopped && !ctx.closing) {
      scribe.end();
      const at = Date.now();
      ctx.store.item(scribe.thread, { id: newId("diag"), at, t: "steps", list: [
        { id: newId("d"), at, verb: "tool", what: t("{name} 的进程详情", { name: o.m.name }), ok: false, out: end.detail },
      ] });
    }
    if (end.rejected) return end;
    if (quotaStopped && (quotaChoice || !end.ok))
      return { ok: false, why: "quota", error: t("{name} 额度已用尽", { name: o.m.name }), quotaStopped, quotaChoice };
    return stuck
      ? { ok: false, why: "error", silent: true, error: t("连续三次等待 {n} 分钟都没有回应，已停止重试", { n: Math.max(1, Math.round(limit / MIN)) }) }
      : end;
  } catch (e) {
    ctx.o.log("引擎回合异常中断");
    return { ok: false, why: "error", error: e instanceof Error ? e.message : t("本轮未完成") };
  } finally {
    if (retryUntil !== undefined) progress();
    lifetime.abort();
    clearTimeout(contextTimer);
    clearInterval(diskWatch);
    clearInterval(watch);
    clearInterval(dryWatch);
    closeQuota();
    // 人都走了，它留下的确认框答了也没用
    for (const id of mine) if (ctx.waits.has(id)) close(ctx, id);
    scribe.end();
    if (!ctx.closing && !ctx.store.commit(s, scribe.thread)) holdForDisk(ctx, s);
    spent(ctx);
  }
}

export function spent(ctx: PoolState) {
  if (ctx.closing) return;
  ctx.spendTimer ??= setTimeout(() => {
    ctx.spendTimer = undefined;
    ctx.o.push({ t: "set", days: ctx.store.base.days });
    for (const p of ctx.store.base.projects) ctx.o.push({ t: "project", project: p });
  }, 300);
}
