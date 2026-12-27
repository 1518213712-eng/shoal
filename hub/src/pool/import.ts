import { Transcript } from "./transcript";
import { createHash } from "node:crypto";
import type { Item, Member, Step } from "../../../product/contract";
import { dispatch } from "../outside/dispatch";
import type { Batch } from "../outside/history";
import { clip, firstLine } from "../engine/text";
import { newId, type Saved, type Store } from "./store";

// 旧版外部记录只有文字。本地的 end 带回合时长，中断的回合靠 cut 定位。
function localRanges(s: Saved, items: Item[]) {
  if (!s.back.here) return [];
  return items.flatMap(x => {
    if (x.t !== "end" && x.t !== "cut") return [];
    const round = s.talk.rounds.findLast(r => r.from <= x.at && (r.to ?? x.at) >= x.at);
    return [{ from: round?.from ?? (x.t === "end" ? x.at - x.ms : x.at), to: round?.to ?? x.at }];
  });
}

export function importBatch(store: Store, s: Saved, batch: Batch, at: number, members: Member[], rebuild = false) {
  const k = s.talk, thread = store.thread(k.id);
  if (store.defer(k.id, () => importBatch(store, s, batch, at, members, rebuild))) return;
  const ranges = rebuild ? localRanges(s, thread) : [];
  const local = (time: number) => ranges.some(r => time >= r.from && time <= r.to);
  const kept = rebuild ? thread.filter(x => local(x.at) || s.back.queue.includes(x.id)) : [];
  if (rebuild) {
    k.marks = k.marks.filter(x => local(x.at));
    k.rounds = k.rounds.filter(x => local(x.from));
    delete k.end;
  }
  const items: Item[] = rebuild ? [] : thread;
  // 小增量照常推送。整段导入一次性提交，不打断正在滚动的读者。
  const batchEdit = rebuild || batch.lines.length >= 128 ? new Transcript(items) : undefined;
  const edit = batchEdit ?? {
    get: (id:string) => items.findLast(i => i.id === id),
    item: (it:Item) => store.item(k.id,it),
    add: (id:string,text:string) => store.add(k.id,id,text),
    step: (id:string,step:Step) => store.step(k.id,id,step)
  };
  const calls = new Map<string, { item: string; step: Step }>();
  for (const item of items) if (item.t === "steps") for (const step of item.list) calls.set(step.id, { item: item.id, step });
  // ACP 回放没有逐条时间。用旧线中的提问定位本地回合，保留原来的时间和条目。
  const prompts = rebuild ? thread.filter(x => x.t === "me") : [];
  let index = 0, skipRound = false;
  let time = batch.lines.find(x => x.at)?.at || (rebuild ? k.at : at);
  if (batch.skipped) edit.item({ id: newId("i"), at: time, t: "note", note: { k: "older", n: batch.skipped } });
  for (const x of batch.lines) {
    time = x.at || time;
    if (!x.at && rebuild && x.t === "me") {
      const match = prompts.findIndex((p, i) => i >= index && (x.text.startsWith(p.text) || x.text.endsWith(p.text)));
      skipRound = match >= 0 && local(prompts[match].at);
      if (match >= 0) { time = prompts[match].at; index = match + 1; }
    }
    if (x.at ? local(time) : skipRound) continue;
    const base = { id: x.part ? "part-" + createHash("sha256").update(x.part).digest("hex").slice(0, 20) : newId("i"), at: time }, last = items.at(-1);
    if (x.t === "me") {
      edit.item({ ...base, t: "me", text: x.text });
      k.marks.push({ at: time, kind: "say", who: "me", text: clip(firstLine(x.text), 80) });
      const prev = k.rounds.at(-1);
      if (prev && prev.to === undefined) prev.to = Math.max(prev.from, time);
      k.rounds.push({ from: time, to: time });
      continue;
    }
    const round = k.rounds.at(-1);
    if (round && !local(round.from)) round.to = Math.max(round.from, time);
    if (x.t === "say") {
      const old = x.part && edit.get(base.id);
      if (old && old.t === "say" && x.text.startsWith(old.text)) edit.add(old.id, x.text.slice(old.text.length));
      else if (x.chunk && last?.t === "say") edit.add(last.id, x.text.slice(0, Math.max(0, 40000 - last.text.length)));
      else edit.item({ ...base, t: "say", text: x.text });
      k.end = clip(firstLine(x.chunk && last?.t === "say" ? last.text : x.text), 300);
    } else if (x.t === "compact") edit.item({ ...base, t: "note", note: { k: "compact", before: x.before } });
    else if (x.t === "cut") edit.item({ ...base, t: "cut", why: "you", text: "" });
    else if (x.t === "result") {
      const job = k.jobs.find(j => j.ext && j.id === "x-" + x.id);
      if (job) {
        if (job.to || x.ok && /^(?:Async agent launched|Command running in background|Agent launched in background)/i.test(x.text)) continue;
        job.to = time; job.state = "done";
        if (!x.ok) job.cut = "error";
        if (x.text) {
          job.result = x.text.slice(0, 400);
          store.item(job.ses, { ...base, t: "say", text: x.text });
        }
      } else {
        const found = calls.get(x.id);
        // 普通后台命令跑完的通知没有正文，别把先前「在后台跑了」那句输出冲掉
        if (found && !(x.notification && !x.text)) edit.step(found.item, { ...found.step, ok: x.ok, out: x.text.slice(0, 2000) });
      }
    } else if (x.t === "call" || x.t === "think") {
      const ext = x.t === "call" && x.assignment && dispatch(x.id, x.assignment, time, k, members);
      if (ext) {
        const { job, ses } = ext;
        if (k.jobs.some(j => j.id === job.id)) continue;
        k.jobs.push(job); if (ext.fresh) k.ses.push(ses);
        store.item(ses.id, { ...base, t: "say", by: k.boss, text: job.task });
        edit.item(last?.t === "team" ? { ...last, jobs: [...last.jobs, job.id] } : { ...base, t: "team", jobs: [job.id] });
        continue;
      }
      const step: Step = x.t === "think"
        ? { id: x.part ? base.id : newId("s"), at: time, verb: "think", what: x.text.split(/(?<=[。！？.!?])|\n/)[0].slice(0, 80), out: x.text.slice(0, 4000), ok: true }
        : { id: x.id || newId("s"), at: time, verb: x.verb, what: x.text };
      const found = calls.get(step.id);
      const item = found?.item ?? (last?.t === "steps" ? last.id : base.id);
      if (found || last?.t === "steps") edit.step(item, step);
      else edit.item({ ...base, t: "steps", list: [step] });
      calls.set(step.id, { item, step });
    }
  }
  if (kept.length) {
    const merged = [...items, ...kept].sort((a, b) => a.at - b.at);
    if (batch.skipped) merged.unshift(...merged.splice(merged.indexOf(items[0]), 1));
    store.replace(k.id, merged);
    const end = merged.findLast(x => x.t === "say");
    if (end) k.end = clip(firstLine(end.text), 300);
    k.rounds.sort((a, b) => a.from - b.from);
    k.marks.sort((a, b) => a.at - b.at);
  } else if (batchEdit) store.replace(k.id,items);
  k.marks = k.marks.slice(-300);
  k.rounds = k.rounds.slice(-200);
  if (!k.rounds.length) k.rounds.push({ from: k.at, to: Math.max(k.at, time) });
  k.touched = Math.max(k.touched, at, time);
}
