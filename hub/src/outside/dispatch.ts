import type { WorkerEffort as Effort, Job, Member, Ses, Talk } from "../../../product/contract";
import { none } from "../engine/types";
import { text, type Row } from "./records";
import { cli } from "./shell";
import { t } from "../../../shared/i18n";

export function identify(call: string, name: string, input: Row) {
  // 会话号也是线的文件名，不能接受记录里的路径。
  if (!/^[\w.-]{1,200}$/.test(call)) return;
  let task = text(input.prompt || input.task || input.message), who = "", model = "", effort: Effort = "medium";
  let ext: Job["ext"];
  let provider: string | undefined;
  if (name === "Agent" || name === "Task") {
    ext = "agent";
    switch (input.subagent_type) {
      case "codex-worker": who = "codex"; break; // Claude 转交 Codex
      case "antigravity-worker": who = "gemini"; break; // Claude 转交 Antigravity
      case "api-worker": { // 渠道由提示词指定
        provider = /^provider:\s*(\S+)/mi.exec(task)?.[1];
        who = "api";
        break;
      }
      default: who = "claude"; // 内置及其他 Claude 子 Agent
    }
  } else if (["mcp__agent-bridge__delegate", "mcp__town__delegate"].includes(name)) {
    ext = "mcp"; // 两个桥分别用 agent、channel
    who = text(input.agent || input.channel).replace(/-worker$/, "");
    if (who === "antigravity") who = "gemini";
    if (!who) return;
  } else if (name === "Bash") {
    const found = cli(text(input.command));
    if (!found) return;
    ext = "cli"; who = found.who; model = found.model;
    if (found.effort) effort = found.effort;
    // 任务说明从文件读的：文件不替它打开（可能是任何路径），只写是哪个文件；标题照样用这条命令的说明
    task = found.task || t("任务说明在 {file}", { file: found.from ?? "" });
  } else return;
  task = task.replace(/^model:[ \t]*(\S+)[^\n]*(?:\n|$)/i, (_, id) => { model = id; return ""; }).trim().slice(0, 8000);
  model ||= text(input.model);
  if (who === "gemini") model = model.replace(/-(low|medium|high|xhigh|max)$/, (_, level) => { effort = level; return ""; });
  const title = (text(input.description || input.title) || task).split("\n")[0].slice(0, 60);
  return { who, model, effort, ext, task, title, provider };
}

export type Assignment = NonNullable<ReturnType<typeof identify>>;
export function dispatch(call: string, a: Assignment, from: number, talk: Pick<Talk, "model" | "ses">, members: Pick<Member, "kind" | "id" | "models">[]) {
  const { effort, ext, task, title, provider } = a;
  let { who, model } = a;
  if (provider) who = members.find(m => m.kind === "api" && m.id === provider)?.id ?? "api";
  if (who === "claude") {
    if (/^(sonnet|opus|haiku|fable)$/i.test(model))
      model = members.find(m => m.id === who)?.models.find(m => m.id.includes(model.toLowerCase()))?.id ?? model;
    model ||= talk.model;
  }
  const id = "x-" + call;
  // 同一段对话里派给同一家、同一个模型的，归到同一段子会话里看（右边每家一行，不是每件活一行）
  const same = talk.ses.find(s => s.ext && s.who === who && s.model === model);
  const ses: Ses = same ?? { id, who, n: talk.ses.filter(s => s.who === who).length + 1, model, effort, at: from, used: 0, cap: 0, ext: true };
  const job: Job = { id, ses: ses.id, who, lane: "", title, task, from, ext, state: "work", steps: 0, files: [], tokens: none() };
  return { job, ses, fresh: !same };
}
