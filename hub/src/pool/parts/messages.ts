import { disks } from "../../disk";
import path from "node:path";
import { kindOf } from "../../../../shared/files";
import { validSendId, type Calls, type ItemOf, type Lane, type Mode } from "../../../../product/contract";
import { t } from "../../../../product/i18n";
import { clip, firstLine } from "../../engine/text";
import { newId, type Saved } from "../store";
import { delivery, fitsTurn, sameDelivery, bad, getSaved, lively, PoolState } from "./state";
import { getMember, leadEffort, leadFast, leadUltra, modelOf, modelCap } from "./models";
import { setTalkLanes, refreshLanes, led, changeMode, restrictTurn } from "./lanes";
import { getProject, checkLead } from "./projects";
import { begin, resumed, recordMark, holdForDisk } from "./control";
import { refresh, settle } from "./settle";
import { close } from "./approval";

export function send(ctx: PoolState, c: Calls["talk.send"][0]): { talk: string } {
  if (c.sid !== undefined) {
    if (!validSendId(c.sid)) bad(t("操作失败，请重试"));
    const talk = ctx.store.sent(c.project, c.sid);
    if (talk) return { talk };
  }
  const text = String(c.text ?? "").trim(),
    files = (c.files ?? []).filter((f) => typeof f === "string" && path.isAbsolute(f));
  if (!text && !files.length) bad(t("尚未输入内容"));
  const p = getProject(ctx, c.project),
    m = getMember(ctx, c.boss) ?? bad(t("未找到该 agent"));
  const problem = disks.problem(p.path);
  if (problem) bad(problem);
  if (p.lost) {
    bad(t("项目文件夹不存在：{dir}", { dir: p.path }));
  }
  if (m.tool) bad(t("{name} 是出图工具，不能直接接活", { name: m.name }));
  if (c.mode !== "solo" && c.mode !== "split") bad(t("请选择单独或分工"));
  if (c.mode === "split") checkLead(ctx, c.boss);
  if ((m.state === "login" && c.to !== "same") || m.state === "missing") bad(m.why ?? t("{name} 尚未登录", { name: m.name }));
  const model = modelOf(m, c.model),
    effort = leadEffort(ctx, m, c.model, model, c.effort, c.to !== "same"),
    perm: Mode = ["ask", "edits", "plan", "bypass"].includes(c.perm) ? c.perm : "ask",
    mode = c.mode === "solo" ? "solo" : "split",
    now = Date.now();
  const fast = leadFast(ctx, m, c.model, model, c.fast),
    ultracode = leadUltra(ctx, m, c.model, model, c.ultracode);
  const choice = { model, effort, fast, ultracode, perm };
  let s: Saved;
  if (c.to === "same") {
    s = getSaved(ctx, c.talk);
    if (s.talk.away) bad(t("这段对话正在别处回复，请等那边说完再发"));
    if (s.talk.project !== p.id) bad(t("未找到该对话"));
    // 一段对话的总控定了就不换：换人等于在里面又开了一段，层层套着看不清。要换就新开一段（追问能带着结论过去）
    if (m.id !== s.talk.boss) bad(t("主对话不能更换总控，请新建主对话"));
  } else {
    const title = clip(firstLine(text) || path.basename(files[0] ?? ""), 40);
    s = {
      talk: {
        id: newId("t"),
        project: p.id,
        title,
        auto: true,
        seen: now,
        mode,
        boss: m.id,
        ...choice,
        state: "work",
        at: now,
        touched: now,
        ses: [],
        jobs: [],
        marks: [],
        rounds: [],
        used: 0,
        cap: modelCap(m, model),
        tokens: {},
      },
      back: { ses: {}, queue: [], inbox: [], round: 0 },
    };
  }
  const previous = ctx.checkpoints.get(s);
  const before = { talk: { ...s.talk }, back: { ...s.back } };
  if (c.lanes !== undefined || !s.talk.lanes) setTalkLanes(ctx, s.talk, (c.lanes ?? null) as Lane[] | null);
  if (c.to === "same") {
    changeMode(s, mode);
    led(s.talk);
    s.talk.seen = now;
    delete s.talk.gone;
  }
  const l = lively(ctx, s),
    item: ItemOf<"me"> & { id: string; at: number } = {
      id: newId("i"),
      at: now,
      t: "me",
      text,
      ...(files.length ? { files } : {}),
      ...(c.sid ? { sid: c.sid } : {}),
    };
  s.talk.marks = [...s.talk.marks];
  s.talk.rounds = [...s.talk.rounds];
  recordMark(s, { at: now, kind: "say", who: "me", text });
  delete s.back.manual;
  delete s.talk.quotaWait;
  s.back.deliveries = { ...s.back.deliveries, [item.id]: choice };
  s.back.queue = [...s.back.queue, item.id];
  begin(ctx, s, now);
  const open = c.aside !== true && s.back.open;
  if (open) { delete s.back.open; delete s.back.asked; }
  if (l.run || l.starting || l.waits.has("")) {
    // 不马上送：它下一步动手时才送过去（那时它本来就要停下来看结果），送过去之前用户能撤回、能改
    item.wait = true;
    if (s.back.lastMode === undefined && hears(ctx, s) && l.active && s.back.queue.every((id) => fitsTurn(l.active!, s.back.deliveries?.[id] ?? s.talk))) {
      item.soon = true;
      if (!sameDelivery(l.active, choice)) item.later = true;
    }
  }
  if (!ctx.stage(() => {
    ctx.store.item(s.talk.id, item);
    if (ctx.store.commitSend(s, c.sid)) return true;
    if (c.to !== "same") {
      ctx.store.talks.set(s.talk.id, s);
      ctx.store.dropTalk(s.talk.id);
      ctx.live.delete(s);
    } else {
      // 运行中的回调持有原对象，回滚时保留对象身份。
      for (const key of ["talk", "back"] as const) {
        for (const field of Object.keys(s[key])) if (!(field in before[key])) Reflect.deleteProperty(s[key], field);
        Object.assign(s[key], before[key]);
      }
      if (previous) ctx.checkpoints.set(s, previous);
      ctx.store.unitem(s.talk.id, item.id);
      ctx.store.commit(s);
    }
    return false;
  })) bad(t("消息未保存，草稿仍在，请检查磁盘空间后重试"));
  if (c.lanes !== undefined) refreshLanes(ctx, s.talk);
  restrictTurn(ctx, s);
  resumed(ctx, s);
  if (open) close(ctx, open);
  if (item.wait) refresh(ctx, s);
  else settle(ctx, s);
  return { talk: s.talk.id };
}

/** 总控这一家能不能在一轮做到一半时收话（Claude 走 stdin，GPT 走 turn/steer；别家只能等这一轮说完）。 */
function hears(ctx: PoolState, s: Saved) {
  const m = getMember(ctx, s.talk.boss),
    h = m?.agent ? getMember(ctx, m.agent.of)?.harness : m?.harness;
  return h === "claude" || h === "codex";
}

/** 它动了一步：排着的话这时送进去，等这一步的结果出来它就读到。一直不动手、只是说话的，等它说完当下一句发。 */
export function flush(ctx: PoolState, s: Saved) {
  if (s.back.lastMode !== undefined) return;
  for (const id of [...s.back.queue]) {
    if (!me(ctx, s, id)?.soon) break;
    inject(ctx, s, id);
    if (s.back.queue[0] === id) break;
  }
}

/** 插进正在说的这一轮。插不进去就留着，这一轮说完马上送。 */
function inject(ctx: PoolState, s: Saved, id: string) {
  const l = lively(ctx, s),
    it = me(ctx, s, id);
  // 点了停下之后那家还能活一秒多，这时送进去等于丢了
  if (!l.run || l.halt || ctx.closing || !it?.wait || !s.back.queue.includes(id)) return;
  l.unheard.push(id);
  // say 可能在返回前就确认，必须先登记。
  s.back.queue.shift();
  (s.back.sent ??= []).push(id);
  const before = s.back.next, wanted = s.back.deliveries?.[id];
  if (wanted) s.back.next = delivery(wanted);
  if (!ctx.store.commit(s) || !l.run.say([unanswered(ctx, s), words([it])].filter(Boolean).join("\n\n"), id)) {
    if (before) s.back.next = before; else delete s.back.next;
    s.back.queue.unshift(id);
    s.back.sent = s.back.sent.filter(x => x !== id);
    l.unheard = l.unheard.filter((x) => x !== id);
    if (!ctx.store.commit(s)) holdForDisk(ctx, s);
    return;
  }
  const { wait: _, soon: __, later: ___, ...rest } = it;
  ctx.store.item(s.talk.id, { ...rest, at: Date.now(), mid: true });
  ctx.store.saveTalk(s, true);
}

export function me(ctx: PoolState, s: Saved, id: string) {
  const it = ctx.store.thread(s.talk.id).findLast((x) => x.id === id);
  return it?.t === "me" ? it : undefined;
}

/** 问到的这些路径里，哪些真是这个项目的对话里发过的附件：只有它们能在项目外被显示出来。 */
export function attached(ctx: PoolState, project: string, paths: unknown): string[] {
  const want = new Set(
      (Array.isArray(paths) ? paths : [])
        .slice(0, 100)
        .filter((x): x is string => typeof x === "string" && path.isAbsolute(x) && kindOf(x) === "image"),
    ),
    root = ctx.store.project(project)?.path;
  if (root) for (const x of want) if (x.startsWith(`${root}/`)) want.delete(x);
  const out: string[] = [];
  for (const s of ctx.store.talks.values()) {
    if (!want.size) break;
    if (s.talk.project !== project) continue;
    for (const i of ctx.store.thread(s.talk.id)) if (i.t === "me") for (const f of i.files ?? []) if (want.delete(f)) out.push(f);
  }
  return out;
}

/** 问完以后它等的就是下一句话。题还开着时送过去的都不是回答，得说一声，不然它会当成答案。 */
export function unanswered(ctx: PoolState, s: Saved) {
  const a = ctx.asks.find((x) => x.id === s.back.open);
  return a ? `The user has not answered "${a.title}" yet; it is still open. The message below is not the answer to it.` : "";
}

export function words(l: ItemOf<"me">[]) {
  return l
    .map((x) => `${x.text}${x.files?.length ? `\n\nAttached files:\n${x.files.map((f) => `- ${f}`).join("\n")}` : ""}`)
    .join("\n\n");
}

export function unsay(ctx: PoolState, talk: string, item: string): Calls["talk.unsay"][1] {
  const s = getSaved(ctx, talk),
    it = me(ctx, s, item);
  if (!it?.wait || !s.back.queue.includes(item)) return bad(t("消息已发送，无法撤回"));
  const { queue, deliveries } = s.back;
  const position = ctx.store.thread(talk).lastIndexOf(it);
  if (!ctx.stage(() => {
    s.back.queue = queue.filter(x => x !== item);
    if (deliveries) {
      s.back.deliveries = { ...deliveries };
      delete s.back.deliveries[item];
    }
    ctx.store.unitem(talk, item);
    if (ctx.store.commit(s)) return true;
    // 正文可能已写入，队列还没写入。还原两份，延迟重试也只能写回原状态。
    s.back.queue = queue;
    s.back.deliveries = deliveries;
    const restored = ctx.store.thread(talk).slice();
    restored.splice(position, 0, it);
    ctx.store.replace(talk, restored);
    ctx.store.commit(s);
    return false;
  })) bad(t("撤回未保存，请检查磁盘空间后重试"));
  return { text: it.text, ...(it.files?.length ? { files: it.files } : {}) };
}
