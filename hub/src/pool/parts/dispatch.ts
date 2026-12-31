import path from "node:path";
import { type Job, type Slot } from "../../../../product/contract";
import { isStitch, stitchReady } from "../../accounts/stitch";
import { clip, firstLine, str } from "../../engine/text";
import { none } from "../../engine/types";
import { PLAN_ONLY } from "../prompts";
import { newId, type Saved } from "../store";
import {
  MIN,
  COLD,
  type RoutingNote,
  type Plan,
  isDone,
  bad,
  looseSlot,
  validEffort,
  slotEffort,
  overlap,
  lively,
  PoolState,
} from "./state";
import { getMember, usable, supportsWorkerEffort, workerEffort, workerFast, leadChoice, modelOf } from "./models";
import { lanesOf } from "./lanes";
import { getProject, folder } from "./projects";
import { refresh, num } from "./settle";
import { reusable, openSession, draw, pump } from "./jobs";
import { handoffText } from "./pause";
import { slotKey, projectAt, rootOf, keep } from "./quota";

export async function dispatch(ctx: PoolState, s: Saved, a: Record<string, unknown>, listed?: string[]) {
  const live = lively(ctx, s), turn = live.dispatching;
  const check = () => {
    if (s.talk.mode === "solo") bad("The user switched to solo mode. Do not dispatch. Existing jobs will report back. Do remaining work yourself.");
    if (live.dispatchOff) bad("Team mode starts next turn. Do not dispatch this turn.");
    if (!turn || turn.signal.aborted || live.dispatching !== turn || live.halt || ctx.closing ||
        ctx.store.talks.get(s.talk.id) !== s) bad("Stopped");
  };
  check();
  const list = (Array.isArray(a.jobs) ? a.jobs : []) as Record<string, unknown>[],
    p = getProject(ctx, s.talk.project);
  if (!list.length) return bad("jobs is empty");
  // 整批先查目录。等磁盘时可能切换模式、调整分工或结束本轮，不能先建半批任务。
  const base = p.path;
  const folders = new Map<string, string>();
  const batch = list.slice(0, 6).map(input => {
    if (!input || typeof input !== "object") return bad("Invalid job.");
    const ref = typeof input.job === "string" ? input.job.trim() || undefined : input.job;
    const source = typeof ref === "string" && /^j[1-9]\d*$/.test(ref) ? s.talk.jobs[Number(ref.slice(1)) - 1] : undefined;
    const target = str(input.folder)?.trim() ? str(input.folder) : source?.dir;
    const who = str(input.who)?.split("@")[0] || source?.who;
    if (target && !(who && isStitch(getMember(ctx, who)))) folders.set(target, "");
    return { input, ref, source, target };
  });
  if (folders.size) {
    await Promise.all([...folders.keys()].map(async target => {
      const real = await folder(ctx, path.resolve(base, target)).catch(() => "");
      folders.set(target, real);
    }));
    check();
    if (getProject(ctx, s.talk.project).path !== base) return bad("Project folder changed. Check the current folder first.");
  }
  // 从这里到落单不再异步让出，按最新的分工、技能、额度和写入占用选人。
  const lanes = lanesOf(ctx, s.talk), out: string[] = [],
    made: Plan[] = [],
    lead = leadChoice(ctx, s);
  const enabled = list.some((x) => x?.skills !== undefined || x?.job !== undefined) ? ctx.skills.selected() : [];
  const available = new Map(enabled.filter((x) => !listed || listed.includes(x.file)).map((x) => [x.name, x.file]));
  for (const { input, ref, source, target } of batch) {
    if (ref != null && (!source || source.ext || !isDone(source))) {
      out.push(source && !source.ext
        ? `NOT SENT: Wait for ${ref} to finish before dispatching it again.`
        : "NOT SENT: Use a completed job number from this conversation (e.g. j3).");
      continue;
    }
    const brief = source && s.back.briefs?.[source.id];
    const original = source && s.talk.ses.find(v => v.id === source.ses);
    const x = source ? {
      ...input,
      lane: str(input.lane)?.trim() || source.lane,
      title: str(input.title)?.trim() || source.title,
      who: str(input.who)?.trim() || undefined,
      effort: str(input.effort)?.trim() || undefined,
      skills: input.skills ?? source.skills,
    } : input;
    const title = clip(firstLine(str(x.title) ?? ""), 60),
      task = str(x.task),
      lane = lanes.find((l) => l.id === x.lane || l.name === x.lane);
    const no = (m: string) => out.push(`NOT SENT "${title || "untitled"}": ${m}`);
    if (!source && (!title || !str(x.lane)?.trim())) {
      no("Provide lane and title for a new task, or job for rework.");
      continue;
    }
    if (!title || !task) {
      no(source ? "Provide a task describing the changes." : "title and task are required.");
      continue;
    }
    if (!lane) {
      no(`unknown lane. Lanes: ${lanes.map((l) => l.id).join(", ")}.`);
      continue;
    }
    if (x.skills !== undefined && (!Array.isArray(x.skills) || x.skills.some((n) => typeof n !== "string"))) {
      no("skills must be an array of skill names.");
      continue;
    }
    const skills = [...new Set<string>(x.skills ?? [])],
      missing = skills.filter((n) => !available.has(n));
    if (missing.length) {
      no(`Unknown, disabled or unlisted skill for the lead: ${JSON.stringify(missing)}.`);
      continue;
    }
    const skillFiles = skills.map((n) => available.get(n)!);
    // who 可以是「codex」，也可以带模型「codex@gpt-6.3-astra」（同一家在这一类里排了两个模型时）
    const [named, wmodel] = str(x.who) ? String(x.who).split("@") : [];
    // 旧表和刷新后的模型清单也可能让两格指向同一个执行会话。
    const keys = new Set<string>();
    const unique = (v: Slot) => {
      const key = slotKey(ctx, v);
      if (keys.has(key)) return false;
      keys.add(key);
      return true;
    };
    const primary = lane.team.filter(unique), backups = lane.spare.filter(unique);
    const slots = [...primary, ...backups];
    const previous = source && getMember(ctx, source.who);
    const wid = named ?? (previous && previous.state !== "missing" &&
      (previous.agent?.call || slots.some(v => v.who === previous.id)) ? previous.id : undefined);
    const ok = (l: Slot[]) => l.filter((v) => usable(ctx, v.who, v.model)),
      own = wid ? getMember(ctx, wid) : undefined,
      spare = ok(backups);
    const design = isStitch(own);
    if (design && skills.length) {
      no("Stitch cannot read local skills. Include the instructions in task.");
      continue;
    }
    // 活可以派到别的文件夹：在群游里加过的项目随便派；没加过的，只有人选了「全部自动」才行，别的档位本来就要一步步点头
    const dir = !design && target ? folders.get(target) : p.path;
    if (!dir) {
      no("folder must be an existing folder, not the whole home folder or disk.");
      continue;
    }
    if (dir !== p.path && (live.active?.perm ?? s.talk.perm) !== "bypass" && !projectAt(ctx, dir)) {
      no("that folder is not a project in this app. Ask the user to add it as a project first.");
      continue;
    }
    // 已保存的相对路径中，空字符串代表整个工作目录，不能按空输入丢掉。
    const inheritScope = source && !design && input.writes == null;
    const writes = inheritScope ? brief?.writes ?? [] :
      (!design && Array.isArray(x.writes) ? x.writes : [])
        .filter((f): f is string => typeof f === "string" && !!f.trim())
        .map((f) => path.relative(dir, path.resolve(dir, f.trim())));
    if (writes.some((f) => f.startsWith(".."))) {
      no("writes must stay inside the folder the job runs in. For another folder, set folder to its absolute path.");
      continue;
    }
    const clash = [...ctx.plans.values()].find(
      (q) => !q.look && q.writes.some((f) => writes.some((g) => overlap(path.resolve(rootOf(ctx, q), f), path.resolve(dir, g)))),
    );
    if (clash) {
      const where = clash.s === s ? num(s, clash.job) : "in another conversation";
      no(`job ${where} "${clash.job.title}" is writing the same files. Send it after that one is done.`);
      continue;
    }
    // 原会话接回后，模型可能重放刚才派过的同一件活。只拦本回合中断前的派单。
    const prior = lively(ctx, s).priorJobs;
    const existing = prior?.size && s.talk.jobs.find(j =>
      prior.has(j.id) && !j.cut && j.lane === lane.id && j.title === title && j.task === task &&
      (j.dir ?? p.path) === dir && s.back.briefs?.[j.id]?.source === source?.id &&
      (source || !wid || j.who === wid));
    if (existing) {
      out.push(`${num(s, existing)} already dispatched (${existing.state}). Do not repeat it.`);
      continue;
    }
    const loads = new Map<string, number>();
    const account = (who: string) => getMember(ctx, who)?.agent?.of ?? who;
    for (const q of ctx.plans.values()) {
      const key = account(q.slot.who);
      loads.set(key, (loads.get(key) ?? 0) + 1);
    }
    const load = (v: Slot) => loads.get(account(v.who)) ?? 0;
    let team: Slot[],
      tied: Slot[] = [];
    if (str(x.who) || wid) {
      const match = slots.filter((v) => v.who === wid && (!wmodel || (own && modelOf(own, v.model) === wmodel)));
      const oldModel = original && own && source?.who === wid && !wmodel && modelOf(own, original.model) === original.model
        ? original.model : undefined;
      const inLane = match.find(v => oldModel && v.model === oldModel) ??
        match.find(v => oldModel && !v.model) ?? match[0];
      if (!own || (!inLane && !own.agent?.call)) {
        no(`${String(x.who)} is not in this lane.`);
        continue;
      }
      if (design && s.talk.perm === "plan") {
        no(PLAN_ONLY);
        continue;
      }
      const slot = inLane ?? { who: own.id };
      const model = source ? modelOf(own, slot.model ?? oldModel) : slot.model;
      if (design ? !ctx.o.accounts.draw || !stitchReady(own, ctx.o.accounts.left(own.id)) : !usable(ctx, own.id, model)) {
        no(`${own.name} is not available now.`);
        continue;
      }
      team = [source && model && (slot.model || model !== modelOf(own)) ? { ...slot, model } : slot];
    } else if (!source && lane.how === "all") {
      const t1 = ok(primary);
      team = [...t1, ...spare.slice(0, primary.length - t1.length)];
    }
    // 挑一个：手上活最少的；一样闲就按表里的先后
    else {
      const available = ok(primary);
      const candidates = (available.length ? available : spare).sort((v, w) => load(v) - load(w));
      team = candidates.slice(0, 1);
      tied = candidates.slice(1).filter((v) => load(v) === load(team[0]!));
    }
    if (!team.length) {
      no("nobody in this lane is available now. Do it yourself or use another lane.");
      continue;
    }
    const pair = team.length > 1 ? newId("x") : undefined,
      requested = validEffort(x.effort) ? x.effort : undefined,
      requestedFast = typeof x.fast === "boolean" ? x.fast : undefined;
    for (const [i, first] of team.entries()) {
      const job: Job = {
        id: newId("j"),
        ses: "",
        who: first.who,
        lane: lane.id,
        ...(dir === p.path ? {} : { dir }),
        title,
        state: "work",
        task,
        ...(skills.length ? { skills } : {}),
        steps: 0,
        files: [],
        ...(pair ? { pair } : {}),
        from: Date.now(),
        tokens: none(),
      };
      // 同一件事派给几个人，只让第一个动手，其他人出主意：都动手就互相覆盖了
      const look = inheritScope ? brief?.look ?? true :
        i > 0 || (!writes.length && (x.writes !== undefined || lane.id === "review" || lane.id === "search"));
      // 强度：自建 agent 用它自己定死的；分工里给这一位写了的照写的；都没有才是总控这次定的
      // 只在首选组的同负载订阅间比较。不切到付费 API、候补或后台新开的会话。
      const auto = !source && !wid && lane.how === "auto";
      const warm = (v: Slot) => {
        const person = getMember(ctx, v.who)!;
        const free = reusable(ctx, s, job, person, modelOf(person, v.model));
        if (!free || !s.back.ses[free.id]?.id || Date.now() - free.at >= 10 * MIN) return;
        return free;
      };
      const compare = auto && tied.length > 0 && !warm(first);
      const alternative = compare ? tied.find(warm) : undefined;
      const reuse =
        compare && ctx.settings.preferReuse && lane.team.includes(first) && getMember(ctx, first.who)?.kind === "sub"
          ? tied.find((candidate) => {
              if (getMember(ctx, candidate.who)?.kind !== "sub" || !lane.team.includes(candidate)) return false;
              const free = warm(candidate);
              if (!free || free.used >= COLD) return false;
              const prev = s.talk.jobs.findLast((j) => j.ses === free.id);
              return !!prev && isDone(prev) && !prev.cut && prev.lane === job.lane;
            })
          : undefined;
      const slot = (team[i] = reuse ?? first);
      const rawSlot = looseSlot(slot),
        wanted = slotEffort(rawSlot) ?? requested,
        fixedFast = rawSlot.fast ?? requestedFast;
      const m = getMember(ctx, slot.who)!,
        model = modelOf(m, slot.model),
        fixedEffort = wanted && supportsWorkerEffort(ctx, m, slot.model || model, wanted) ? wanted : undefined;
      const inherited = brief?.effort ?? original?.codexEffort ?? original?.effort ?? lead.effort;
      const effort = workerEffort(ctx, m, model, fixedEffort, inherited);
      const fast = workerFast(ctx, m, model, fixedFast, lead.fast);
      const worker: Job["worker"] = {
        ...(slot.model ? { model } : {}),
        ...(fixedEffort !== undefined ? { effort: fixedEffort } : {}),
        ...(fixedFast !== undefined ? { fast: fixedFast } : {}),
      };
      if (Object.keys(worker).length) job.worker = worker;
      const handoff = source && source.who !== m.id ? handoffText(ctx, s, source) : undefined;
      openSession(ctx, s, job, m, model, effort, fast, source);
      (s.back.briefs ??= {})[job.id] = { writes, look, effort, ...(source ? { source: source.id } : {}) };
      if (auto) {
        const route: RoutingNote = {
          who: m.id,
          reused: !!s.back.ses[job.ses]?.id,
          swaps: 0,
          ...(reuse ? { insteadOf: first.who } : alternative ? { alternate: alternative.who } : {}),
        };
        Object.assign(job, { route });
      }
      s.talk.jobs.push(job);
      const plan: Plan = {
        job,
        s,
        slot,
        perm: lively(ctx, s).active?.perm ?? s.talk.perm,
        direct: !!own?.agent?.call && ![...lane.team, ...lane.spare].some((v) => v.who === slot.who),
        ...(skills.length ? { skillFiles } : {}),
        spare: slots.filter((v) => !team.some((w) => slotKey(ctx, w) === slotKey(ctx, v))),
        look,
        writes,
        ...(handoff ? { handoff } : {}),
        tried: new Set([slotKey(ctx, slot)]),
        ...(Object.keys(worker).length ? { fixed: true } : {}),
      };
      // 出图只接受明确指定的派活，不排命令行的队，也不走断线重试和替补。
      // 出图任务没有 Plan/keep 路径，也要先保存 job 才能在汇总通知后恢复。
      ctx.store.saveTalk(s, true, true);
      if (design) draw(ctx, s, p, job);
      else {
        ctx.plans.set(job.id, plan);
        keep(ctx, plan);
      }
      made.push(plan);
      const fresh = source && source.ses !== job.ses ? " (new session)" : "";
      out.push(`${num(s, job)} "${title}" -> ${m.name}${look ? " (opinion only)" : ""}${fresh}`);
    }
  }
  if (made.length) {
    // 任务配置已落盘，这条汇总记录也要在通知界面前写好。
    ctx.store.item(s.talk.id, { id: newId("i"), at: Date.now(), t: "team", jobs: made.map((x) => x.job.id) }, true);
    refresh(ctx, s);
    pump(ctx);
  }
  return `${out.join("\n")}\n${made.length ? "Results come as your next message. End your turn now." : "Nothing was sent."}`;
}
