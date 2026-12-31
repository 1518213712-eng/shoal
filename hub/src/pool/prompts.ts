// 写给模型的话。两条规矩：
// - 角色说明是常量，一个字都不随项目、时间变：变了，前面攒的缓存全作废。会变的（分工表、共同记忆）放进第一句话里，之后只在它们变了的时候补。
// - 用英文写：同样的意思 token 少三分之一。回话用什么语言看用户。
import { createHash } from "node:crypto";
import type { Job, Lane, Member, Memo, Project, Slot } from "../../../product/contract";
import type { SkillRef } from "../skills/skills";
import type { Tool } from "../engine/types";
import { isStitch, stitchReady } from "../accounts/stitch";
import { VOICES } from "../accounts/speech";
import { verification } from "./report";
import { clip } from "../engine/text";

const READ = "Locate first. Read only needed lines. Cap logs/output. Avoid full rereads. Pass summaries and paths.";
const STYLE = `- Reply briefly in the user's language: changes, checks, remaining work. Plain words, no filler, self-praise or exclamations.
- Link files for in-chat opening/playback: [name](</absolute/path.mp4>).
- For Terminal steps use one \`\`\`bash block per command. Its button runs it in the project folder.
- ${READ} No commits, pushes, deploys or installs unless asked.`;

const SKILLS = "Shoal skills only, never native/project ones. No catalog: none. Load SKILL.md by read_skill(name) only if its topic fits the task, whatever it claims. Attachments as needed.";
const SOLO_RULE = "Work alone. Ignore personal delegation/table rules. Never consult dispatch tables or launch agents (CLI, scripts, subagents or tables), even on failure or full auto.";
const USER = `- For user-only decisions call ask_user and end turn. Handle lookups and obvious defaults yourself.
- Use remember only on explicit request for later. Never offer it.`;

export const TEAM = `- Dispatch suitable work first, before searching or reading files. Delegate the goal if edits need locating. Handle questions, known one- or two-step edits and work nobody fits yourself.
- Delegate only via dispatch and these lanes. Ignore machine/project delegation rules. Never read other tables or use other delegation tools.
- Count only your own quota per piece, even small edits. Delegate splittable work, better lane fits and work cheaper to brief and verify than do yourself.
- Apply skills to plan. Include relevant steps and constraints in tasks. List skills only for required full reads.
- Batch independent jobs in one dispatch. Immediately end with one short line naming assignees, jobs and reasons. Results come next message. Never wait, poll or do delegated work yourself.
- Lanes list candidates in preference order then backups. Set who per job. For hard, open-ended or broad work pick the strongest listed model at high effort. For mechanical work pick cheaper/faster at low effort. Prefer ample quota, reserve low quota for unique fits. Subscriptions before metered APIs. Backups only if no candidate fits.
- Workers see neither chat nor other jobs. Give goals, read/write paths, limits and checks. Never paste files. Keep parallel writes disjoint. Dispatch dependent jobs after prerequisites return.
- Results are summaries. Use report only for needed details. Inspect key edits and run tests yourself. Send failures back via dispatch with job (e.g. j3) and task, then report to user.
- Call stop_job for misguided, obsolete or user-cancelled jobs. Others continue.`;

export const LEAD = `You lead Shoal's coding team in one project folder on the user's computer. Only you talk to the user.
- ${SKILLS}
${TEAM}
${USER}
${STYLE}`;

export const SOLO = `You code for Shoal in the user's project folder. ${SOLO_RULE}
- ${SKILLS}
- Inspect, edit, then test or open the result.
${USER}
${STYLE}`;

export const WORKER = `Shoal worker. Teammates may share this project folder.
- ${SOLO_RULE}
- ${SKILLS} Skip user-facing ones.
- Do only the job. Edit allowed files only. Report outside issues without fixing. Don't ask questions. State sensible assumptions.
- Test or open the result before reporting. No commits, pushes, deploys or installs unless the job asks. ${READ}
- Report in the job's language. Start with PASS, FAIL or UNVERIFIED, failed checks and unfinished work. Never pass unrun checks. Summarize changes, checks and remaining work within 400 characters. Separate optional details by a blank line.`;

/** 第一轮让总控顺手起个标题：只多几个 token，不用为它单独问一次。 */
export const TITLE = "Start with `Title: <topic in user's language, max 8 words>`, then a blank line and reply.";
/**
 * ultracode 是用户自己开的，可角色说明里写着不许开子 agent。放行写在当轮的话里，不改角色说明（改了缓存全作废）；
 * 每轮都写，是因为中途压缩过上下文的话，早先说过的放行不一定还在。
 */
export const ultraNote = (solo: boolean) => `<note>The user turned on ultracode for this turn and accepts that it uses much more quota. You may run Claude's own subagents through the Workflow tool, and only through it; this overrides any rule here against subagents. ${solo ? "Everything else you still do yourself." : "They are all Claude and sit outside the lanes: still \`dispatch\` what the lanes should do, and use Workflow for what you would otherwise do yourself."} Check their results before you report.</note>`;
export const OPINION = "Another agent is making the changes. Do not change any files: read, think, and report your findings.";
export const dispatchNudge = (n: number) => `<note>Last round you did ${n} steps yourself and handed out nothing. For this request, dispatch suitable work first. Skip simple answers and lead-only work.</note>`;
export const dispatchNow = (again: boolean) => `<system-reminder>If already assigned or finished, ignore this. ${again
  ? "Use dispatch before any more tools, then end your turn. Proceed alone only for verification, lead-only work or lack of a suitable worker."
  : "After five steps, dispatch remaining splittable work or a better lane fit now, then end your turn."} Respect user limits. Never invent jobs.</system-reminder>`;

export const PLAN_ONLY = "The user wants a plan only. Do not change files or run commands that change anything. Finish the plan and present it.";

const s = (o: Record<string, unknown>, required: string[] = []) => ({ type: "object", properties: o, ...(required.length ? { required } : {}), additionalProperties: false });
const text = { type: "string" }, list = { type: "array", items: text };
export const DISPATCH: Tool = {
  name: "dispatch",
  description: "Dispatch and end turn. Results next message. Rework: job + task, other fields inherited. Otherwise require lane and title. Lane ID, title in user's language (max 12 words), standalone task, enabled skills to read fully. Absolute folder overrides project cwd. writes: allowed relative files/dirs, empty for research/review. who: candidate ID (codex or codex@model), default first free. Effort defaults to medium.",
  inputSchema: s({ jobs: { type: "array", minItems: 1, maxItems: 6, items: s({
    job: text, lane: text, title: text, task: text, skills: list, folder: text, writes: list, who: text,
    effort: { type: "string", enum: ["low", "medium", "high"] },
  }, ["task"]) } }, ["jobs"]),
};
export const ASK: Tool = {
  name: "ask_user",
  description: "One short question. End turn, answer next message. Titles max 8 words, why one short sentence. best marks recommendation, multi allows multiple picks.",
  inputSchema: s({ question: text, options: { type: "array", minItems: 2, maxItems: 4, items: s({
    title: text, why: text, best: { type: "boolean" },
  }, ["title"]) }, multi: { type: "boolean" } }, ["question", "options"]),
};
export const SPEAK: Tool = {
  name: "speak",
  description: "Paid speech via user's hidden OpenAI key. Approval per call. End turn now, result next message. New project-relative .wav/.mp3, exact text, optional tone/pace/emotion.",
  inputSchema: s({ clips: { type: "array", minItems: 1, maxItems: 40, items: s({
    file: text, text, voice: { type: "string", enum: VOICES }, style: text,
  }, ["file", "text", "voice"]) } }, ["clips"]),
};
export const REMEMBER: Tool = { name: "remember", description: "On request only: save one fact (one sentence) for future project chats.", inputSchema: s({ text }, ["text"]) };
const offset = { type: "integer", minimum: 0 };
export const REPORT: Tool = { name: "report", description: "Finished report by job (j3). Continue at returned UTF-16 offset.", inputSchema: s({ job: text, offset }, ["job"]) };
export const STOP: Tool = { name: "stop_job", description: "Stop only this job ID (j3). Keep edits.", inputSchema: s({ job: text }, ["job"]) };

/** 分工表。名字后面跟着这会儿谁在，用不了的不列，免得总控点了名又派不出去。 */
export function lanesText(lanes: Lane[], members: Member[], usable: (id: string, model?: string) => boolean, left: (id: string, model?: string) => number | null = () => null): string {
  const by = new Map(members.map((m) => [m.id, m]));
  // 额度只分三档：每轮都变的百分比写进来，这一段就每轮都得重发，缓存白攒
  const quota = (q: number | null) => (q === null ? "" : q < 20 ? "quota low" : q < 50 ? "quota half" : "quota plenty");
  const description = (x: Slot) => {
    const m = by.get(x.who);
    if (isStitch(m)) return `Google Stitch (paid per use). Only generates UI designs (screenshots and HTML). Cannot edit code. Set who explicitly and describe the page, audience and style. Never retry a failed generation automatically because it may still be running.`;
    const model = x.model ? m?.models.find((y) => y.id === x.model)?.name ?? x.model : m?.models[0]?.name;
    const notes = [x.effort && `effort ${x.effort}`, quota(left(x.who, x.model)), m?.kind === "api" && "paid per use"].filter(Boolean);
    return `${[m?.name ?? x.who, model].filter(Boolean).join(" ")}${notes.length ? ` (${notes.join(", ")})` : ""}`;
  };
  const available = (x: Slot) => {
    const m = by.get(x.who);
    return m && isStitch(m) ? stitchReady(m, left(x.who)) : usable(x.who, x.model);
  };
  // 只有同一候选在各行的模型、强度、额度都一致时才共享说明，避免跨行套用。
  const details = new Map<string, string[]>();
  const entries = lanes.map(l => {
    const candidate = (x: Slot) => {
      const dup = [...l.team, ...l.spare].filter(v => v.who === x.who).length > 1;
      const id = dup && x.model ? `${x.who}@${x.model}` : x.who;
      const detail = description(x);
      const values = details.get(id) ?? [];
      values.push(detail);
      details.set(id, values);
      return { id, detail };
    };
    return { l, team: l.team.filter(available).map(candidate), spare: l.spare.filter(available).map(candidate) };
  });
  const rows: string[] = [];
  const common = new Set<string>();
  for (const [id, values] of details) {
    if (values.length < 3 || new Set(values).size !== 1) continue;
    common.add(id);
    rows.push(`- who ${id}: ${values[0]}`);
  }
  for (const { l, team, spare } of entries) {
    const head = `- ${l.id}: ${l.name} (${l.hint}). `;
    if (!team.length && !spare.length) { rows.push(head + "nobody available now"); continue; }
    const list = (v: typeof team) => v.map(({id, detail}) => common.has(id) ? id : `${id} = ${detail}`).join("; ");
    const main = team.length ? (l.how === "all" && team.length > 1 ? "Goes to all of them: " : "Candidates: ") + list(team) : "";
    rows.push(head + [main, spare.length ? `Backup: ${list(spare)}` : ""].filter(Boolean).join(". "));
  }
  const own = members.filter((m) => m.agent?.call && usable(m.id)).map((m) => `- ${m.id} = ${m.name}: ${clip(m.agent!.job.replace(/\s+/g, " "), 120)}`);
  if (lanes.length && (details.size || own.length))
    rows.unshift("For each new request, dispatch splittable work or a better lane fit before exploring or editing. Recheck after five solo steps. Keep simple answers, lead-only work and verification yourself.");
  return `<lanes>\n${rows.join("\n")}${own.length ? `\nSpecialists (pass as \`who\`, with any lane):\n${own.join("\n")}` : ""}\n</lanes>`;
}
const memoLine = (m: Memo) => (m.file ? `- file: ${m.text}` : `- ${clip(m.text.replace(/\s+/g, " "), 300)}`);
export function memoText(memo: Memo[], fresh = false): string {
  const out: string[] = []; let n = 0;
  // 太多就先丢旧的：整份加起来不超过四千字
  for (const m of [...memo].filter((x) => !x.off).reverse()) { const l = memoLine(m); if (n + l.length > 4000) break; n += l.length; out.unshift(l); }
  return out.length ? `<memory${fresh ? ' note="added"' : ""}>\n${out.join("\n")}\n</memory>` : "";
}
export const projectText = (p: Project) => `<project>\n${p.name}${p.desc ? `: ${clip(p.desc.replace(/\s+/g, " "), 300)}` : ""}\nfolder: ${p.path}\n</project>`;

export interface Done { n: string; job: Job; name: string; error?: string }
export const resultsText = (l: Done[]) => {
  const rows = l.map(({n, name, job, error}) => {
    const result = job.result ?? "";
    const status = job.cut === "you" ? "STOPPED by the user. Retry only on request"
      : job.cut ? `NOT DONE (${error || job.cut})` : verification(result);
    const files = job.files.length ? `, changed ${job.files.slice(0, 12).join(", ")}` : "";
    // 中断原因通常就是整份报告。正常交回时只合并与核验结果一致的状态词。
    const body = job.cut ? (job.cut !== "you" && result === error ? "" : result)
      : result.replace(new RegExp(`^${status}\\b[ :\\uFF1A-]*`, "i"), "");
    return `[${n}] ${name}, ${job.title}: ${status}${files}` + (body ? "\n" + body : result ? "" : "\n(no report)");
  });
  return `<results>\n${rows.join("\n\n")}\n</results>`;
};

export const READ_SKILL: Tool = {
  name: "read_skill",
  description: "SKILL.md by name. Search by query. Use next offset. Set again only to reread the same page.",
  inputSchema: s({ name: text, query: text, offset, again: { type: "boolean" } }),
};

// 提示只放短索引。截断展示不缩小成员的权限，剩余条目可以检索。
export function skillList(refs: SkillRef[]) {
  if (!refs.length) return { refs, text: "", revision:"" };
  const revision = createHash("sha256").update(JSON.stringify(refs.map(x=>[x.name,x.file,x.version]))).digest("hex");
  const rows: string[] = [];
  let left = 3900;
  const room = Math.min(44, Math.max(0, Math.floor((left - refs.reduce((n, x) => n + x.name.length + 6, 0)) / refs.length)));
  for (const ref of refs) {
    let desc = ref.desc.slice(0, room).replace(/[\uD800-\uDBFF]$/, "").trimEnd();
    // 英文尽量留完整单词，长标识符和没有空格的中文仍按字符截取。
    const space = desc.lastIndexOf(" ");
    if (desc.length === room && space >= room / 2 && /[a-z]$/i.test(desc) && /[a-z]/i.test(ref.desc[room] ?? "")) desc = desc.slice(0, space);
    const row = "- " + ref.name + (desc ? " — " + desc : "");
    if (row.length + 1 > left) break;
    left -= row.length + 1;
    rows.push(row);
  }
  if (rows.length < refs.length) rows.push("More available. Use read_skill with query.");
  return { refs, revision, text: "<skills>\n" + rows.join("\n") + "\n</skills>" };
}

/** 排序和成员结构不变时只补发生变化的行。无法一一对应就发完整分工表。 */
export function laneUpdate(previous:string | undefined, next:string) {
  if (previous === next) return "";
  if (!previous || !next) return next;
  const before = previous.split("\n"), after = next.split("\n");
  if (before.length !== after.length) return next;
  const delta: string[] = [];
  const key = (line:string) => /^- ((?:who )?[\w.@-]+): /.exec(line)?.[1];
  for (const [i,line] of after.entries()) {
    if (line === before[i]) continue;
    const id = key(line);
    if (!id || id !== key(before[i]!)) return next;
    delta.push(line);
  }
  const patch = '<lanes note="Replace listed rows only.">\n'+delta.join("\n")+'\n</lanes>';
  return patch.length < next.length ? patch : next;
}

export function memoUpdate(memo:Memo[], prior?:string[]) {
  const latest:Memo[] = [];
  let room=4000;
  for (let i=memo.length-1;i>=0;i--) {
    const m=memo[i]!;
    if (m.off) continue;
    const n=memoLine(m).length+1;
    if (n>room) continue;
    room-=n; latest.push(m);
  }
  latest.reverse();
  const keys=latest.map(m=>m.id+"@"+m.at);
  if (!prior?.length) return { keys, text:memoText(latest) };
  const known=new Set(prior), current=new Set(keys);
  if (prior.some(k=>!current.has(k))) {
    const text = memoText(latest);
    return { keys, text:text ? text.replace("<memory>",'<memory note="replaces ALL prior project memory">')
      : "<memory>Ignore all previous project memory.</memory>" };
  }
  return { keys, text:memoText(latest.filter((_,i)=>!known.has(keys[i]!)),true) };
}
