import { choice } from "../../language";
import { type Ask, type ItemOf } from "../../../../product/contract";
import { t } from "../../../../product/i18n";
import { clip, firstLine, str } from "../../engine/text";
import { clipsOf } from "../../accounts/speech";
import { PLAN_ONLY } from "../prompts";
import { newId, type Native, type Saved } from "../store";
import { isDone, bad, lively, PoolState } from "./state";
import { getProject, addMemo } from "./projects";
import { stopOne } from "./control";
import { refresh } from "./settle";
import { dispatch } from "./dispatch";
import { pushAsks } from "./approval";

/**
 * 换新会话时带过去的东西：从记录里直接摘，不花 token 请谁总结。
 * 用户说过的、总控每回合最后的结论、派过的活和结果，从新往旧装到八千字为止。
 */
export function digest(ctx: PoolState, s: Saved, skip: string[], told: string[]): string {
  const of = (id: string, room: number, skip: string[]): string[] => {
    const out: string[] = [],
      items = ctx.store.thread(id),
      k = ctx.store.talks.get(id)?.talk;
    let n = 0,
      said = false;
    for (let i = items.length - 1; i >= 0; i--) {
      const it = items[i]!;
      let line = "";
      if (it.t === "me") {
        if (!skip.includes(it.id)) line = `User: ${clip(it.text, 500)}`;
        said = false;
      } else if (it.t === "say" && !said) {
        line = `You: ${clip(it.text, out.length ? 700 : 2500)}`;
        said = true;
      } else if (it.t === "picked") line = `You asked "${clip(it.ask, 120)}", the user chose: ${clip(it.text, 200)}`;
      else if (it.t === "team") {
        line = it.jobs
          .map((x) => k?.jobs.find((j) => j.id === x))
          .filter((j) => !!j)
          .map(
            (j) =>
              `Job ${k!.jobs.indexOf(j) + 1} ${j.title}: ${
                !isDone(j)
                  ? "still running, the result comes later"
                  : told.includes(j.id)
                    ? "result below"
                    : clip(j.result ?? j.cut ?? "", 160)
              }`,
          )
          .join("\n");
        said = false;
      }
      if (!line) continue;
      if (n + line.length > room) break;
      n += line.length;
      out.unshift(line);
    }
    return out;
  };
  const up = s.talk.from ? of(s.talk.from.id, 4000, []) : [],
    own = of(s.talk.id, 8000 - up.join("").length, skip);
  return [
    up.length ? `<earlier note="the conversation this one branches from">\n${up.join("\n\n")}\n</earlier>` : "",
    own.length ? `<earlier note="this conversation so far, shortened">\n${own.join("\n\n")}\n</earlier>` : "",
  ]
    .filter(Boolean)
    .join("\n\n");
}

// ---------- 总控的工具 ----------
export async function tool(
  ctx: PoolState,
  s: Saved,
  name: string,
  a: Record<string, unknown>,
  nat: Native,
  listed?: string[],
): Promise<string> {
  const p = getProject(ctx, s.talk.project);
  if (lively(ctx, s).halt || ctx.closing) return bad("The user stopped this conversation. End your turn.");
  if (name === "remember") {
    if (!p.keep) return bad("The user turned this off.");
    const text = str(a.text) ?? bad("text is empty"),
      { id } = addMemo(ctx, { project: p.id, text: clip(firstLine(text), 300) }, s.talk.boss),
      m = p.memo.find((x) => x.id === id)!;
    nat.told?.memo.push(`${m.id}@${m.at}`);
    ctx.store.item(s.talk.id, { id: newId("i"), at: Date.now(), t: "memo", text: m.text, kept: m.id });
    return "Saved.";
  }
  if (name === "report") {
    const j = s.talk.jobs[Number(String(a.job ?? "").replace(/\D/g, "")) - 1] ?? bad("No such job."),
      l = ctx.store
        .thread(j.ses)
        .filter((x) => x.at >= j.from && (!j.to || x.at <= j.to) && x.t === "say" && !x.by) as ItemOf<"say">[];
    return clip(l.at(-1)?.text ?? j.result ?? "(no report)", 12000);
  }
  if (name === "stop_job") {
    const j = s.talk.jobs[Number(String(a.job ?? "").replace(/\D/g, "")) - 1];
    if (!j || j.ext) return bad("No such job.");
    if (isDone(j)) return "That job had already ended.";
    stopOne(ctx, s, j, "lead");
    // 等它真停下再回话：它占着的文件这时才放得出来，总控可以接着派
    for (let i = 0; i < 50 && !isDone(j); i++) await new Promise((r) => setTimeout(r, 100));
    return `Stopped.${j.files.length ? ` It had already changed: ${j.files.slice(0, 20).join(", ")}.` : " It had not changed any files."}`;
  }
  if (name === "ask_user") {
    if (s.back.open) return bad("A question is already waiting. End your turn.");
    const q = str(a.question) ?? bad("question is empty"),
      options = (Array.isArray(a.options) ? a.options : [])
        .filter((x) => str(x?.title))
        .slice(0, 4)
        .map((x) => ({
          title: clip(String(x.title), 60),
          ...(str(x.why) ? { why: clip(String(x.why), 160) } : {}),
          ...(x.best === true ? { best: true } : {}),
        }));
    const ask: Ask = {
      id: newId("a"),
      project: p.id,
      talk: s.talk.id,
      who: s.talk.boss,
      at: Date.now(),
      kind: "choice",
      title: clip(q, 400),
      ...(options.length ? { options } : {}),
      ...(a.multi === true ? { multi: true } : {}),
    };
    s.back.open = ask.id;
    s.back.asked = ask;
    ctx.asks.push(ask);
    pushAsks(ctx);
    refresh(ctx, s);
    return "Asked. The answer comes as your next message. End your turn now.";
  }
  if (name === "speak") {
    // 每次都问，「始终允许」也不跳过：这是花钱的
    if (s.talk.perm === "plan") return bad(PLAN_ONLY);
    const by = ctx.o.accounts.speaker?.() ?? bad("No OpenAI channel is available.");
    if (s.back.open || lively(ctx, s).voice) return bad("Something is already waiting. End your turn.");
    const clips = clipsOf(p.path, a.clips),
      n = clips.reduce((x, c) => x + c.text.length, 0);
    const ask = choice({
      id: newId("a"),
      project: p.id,
      talk: s.talk.id,
      who: s.talk.boss,
      at: Date.now(),
      kind: "choice",
      detail: clips.map((c) => `${c.file} · ${c.voice}\n${c.text}`).join("\n\n"),
    }, () => ({
      title: t("使用「{name}」生成 {n} 段配音，共 {c} 字", { name: by, n: clips.length, c: n }),
      why: t("以下文字会发送给 OpenAI，并按用量计费"),
      options: [{ title: t("生成配音") }, { title: t("不生成") }],
    }));
    ctx.voices.set(ask.id, clips);
    s.back.open = ask.id;
    ctx.asks.push(ask);
    pushAsks(ctx);
    refresh(ctx, s);
    return "Asked the user to approve. The result comes as your next message. End your turn now.";
  }
  if (name === "dispatch") return dispatch(ctx, s, a, listed);
  return bad("No such tool.");
}
