import { identify, type Assignment } from "./dispatch";
import type { Verb } from "../../../shared/contract";
import { ms, parse, text, type Row } from "./records";

export type Line = { at: number; text: string; part?: string } & (
  | { t: "me" | "say"; chunk?: boolean }
  | { t: "compact"; before?: number }
  | { t: "cut" } | { t: "think" }
  | { t: "call"; id: string; name: string; assignment?: Assignment; verb: Verb }
  | { t: "result"; id: string; ok: boolean; notification?: boolean }
);

const verbs: Record<string, Verb> = {
  read: "read", edit: "edit", write: "edit", notebookedit: "edit", apply_patch: "edit",
  exec: "run", bash: "run", shell: "run", exec_command: "run", execute: "run", local_shell_call: "run",
  grep: "search", glob: "search", search: "search", webfetch: "web", websearch: "web", web_search: "web", fetch: "web",
};
const body = (v: any): string => Array.isArray(v) ? v.map(b => text(b?.text ?? b?.content?.text ?? b)).join("\n").trim() : text(v?.text ?? v?.output ?? v);

export function call(at: number, id: string, name: string, a: Row, title = ""): Line {
  const key = name.toLowerCase(), verb = Object.hasOwn(verbs, key) ? verbs[key] : "tool";
  const cmd = a.command ?? a.cmd ?? a.CommandLine;
  const what = verb === "run" ? Array.isArray(cmd) ? cmd.join(" ") : text(cmd)
    : verb === "read" || verb === "edit" ? text(a.file_path ?? a.filePath ?? a.path ?? a.notebook_path ?? a.file).split("/").pop()
    : verb === "web" || verb === "search" ? text(a.query ?? a.pattern ?? a.url) : "";
  const assignment = identify(id, name, a);
  return { t: "call", at, id, name, assignment, verb, text: (what || title || name).split("\n")[0].slice(0, 120) };
}
export function result(at: number, id: string, value: unknown, failed = false): Line {
  const out = body(value);
  return { t: "result", at, id, ok: !failed, text: out.slice(0, 40000) };
}

export function acp(lines: Line[], u: Row, at = 0) {
  if (!u || u._meta?.hideFromScrollback) return;
  const k = u.sessionUpdate, id = text(u.toolCallId);
  const t = k === "user_message_chunk" ? "me" : k === "agent_message_chunk" ? "say" : k === "agent_thought_chunk" ? "think" : undefined;
  if (t && typeof u.content?.text === "string") {
    const last = lines.at(-1);
    if (last?.t === t) last.text = (last.text + u.content.text).slice(0, 40000);
    else lines.push({ t, text: u.content.text, at, ...(t === "say" ? { chunk: true } : {}) });
  } else if (id && (k === "tool_call" || k === "tool_call_update")) {
    if (k === "tool_call" || u.rawInput || u.title)
      lines.push(call(at, id, text(u.kind || u.title), u.rawInput ?? {}, text(u.title)));
    if (["completed", "failed"].includes(u.status)) lines.push(result(at, id, u.content ?? u.rawOutput, u.status === "failed"));
  } else if (k === "context_compacted") lines.push({ t: "compact", at, text: "", before: u.preTokens });
}

export function details(who: string, row: Row): Line[] | undefined {
  const at = ms(row.timestamp), lines: Line[] = [];
  if (who === "grok") { acp(lines, row.params?.update, at); return lines; }
  if (who === "codex") {
    const p = row.payload ?? {};
    if (row.type === "compacted" || p.type === "context_compacted") return [{ t: "compact", at, text: "" }];
    if (p.type === "turn_aborted") return [{ t: "cut", at, text: "" }];
    if (row.type !== "response_item") return;
    const id = text(p.call_id || p.id);
    if (p.type === "reasoning") {
      const summary = body(p.summary);
      return summary ? [{ t: "think", at, text: summary.slice(0, 4000) }] : [];
    }
    if (["function_call", "custom_tool_call", "local_shell_call", "web_search_call"].includes(p.type)) {
      const raw = p.arguments ?? p.input ?? p.action ?? {};
      const a = typeof raw === "string" ? parse(raw) : raw;
      const name = text(p.name) || (p.type === "web_search_call" ? "web_search" : p.type);
      return [call(at, id, name, a, name === "apply_patch" ? /\*\*\* (?:Update|Add|Delete) File: (.+)/.exec(text(raw))?.[1] : name === "exec" ? text(raw) : "")];
    }
    if (/^(function_call|custom_tool_call|local_shell_call)_output$/.test(p.type))
      return [result(at, id, p.output, p.is_error || p.status === "failed" || /(?:exited with code |Exit code: )[1-9]/i.test(body(p.output)))];
    return;
  }
  if (who !== "claude") return;
  if (row.isSidechain || row.isCompactSummary) return [];
  if (row.type === "system" && row.subtype === "compact_boundary")
    return [{ t: "compact", at, text: "", before: row.compactMetadata?.preTokens ?? row.compact_metadata?.pre_tokens }];
  const content = row.message?.content;
  if (row.type === "user") {
    for (const b of Array.isArray(content) ? content : []) if (b?.type === "tool_result")
      lines.push(result(at, text(b.tool_use_id), b.content, b.is_error));
    const value = body(content);
    if (value.startsWith("[Request interrupted by user")) return [...lines, { t: "cut", at, text: "" }];
    // 后台派活的结果：Claude 常把通知包在 <system-reminder> 里送来，所以不要求它打头
    if (value.includes("<task-notification>")) return [...lines, ...notifications(value, at)];
    if (lines.length) return lines;
  }
  // 回合进行中到的通知不单独记一行 user，而是排队的 attachment（2026-12-18 对真实记录数过：一段会话里 58 件后台活，有一半多的结果只在这里）
  if (row.type === "attachment" && row.attachment?.type === "queued_command") {
    const prompt = body(row.attachment.prompt);
    return prompt.includes("<task-notification>") ? notifications(prompt, at) : undefined;
  }
  if (row.type !== "assistant" || !Array.isArray(content)) return;
  for (const b of content) {
    if (b?.type === "text" && text(b.text)) lines.push({ t: "say", at, text: text(b.text) });
    if (b?.type === "thinking") lines.push({ t: "think", at, text: text(b.thinking).slice(0, 4000) });
    if (b?.type === "tool_use" && text(b.name)) lines.push(call(at, text(b.id), text(b.name), b.input ?? {}));
  }
  return lines;
}

function notifications(value: string, at: number) {
  const out: Line[] = [];
  for (const [xml] of value.matchAll(/<task-notification>[\s\S]*?<\/task-notification>/g)) {
    const field = (key: string) => text(new RegExp("<" + key + ">([\\s\\S]*?)</" + key + ">").exec(xml)?.[1]);
    const id = field("tool-use-id"), failed = /failed|error|killed/.test(field("status"));
    // 后台跑的终端命令只有 summary（「跑完了，退出码 0」）没有 result：也要记下做完，不然那件活一直显示在做
    if (id && (field("result") || field("summary") || failed)) out.push({ t: "result", id, at, text: field("result").slice(0, 40000), ok: !failed, notification: true });
  }
  return out;
}
