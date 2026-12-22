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

const STYLE = `Style
- Reply in the language the user writes in. Plain and short: what changed, how it was checked, what is left. No filler, no praise of your own work, no exclamation marks.
- When the user is meant to open a file you made or found (video, audio, image, document, archive), give it as a link with its absolute path, like [name](</path/to/file.mp4>). The app plays media and opens files right in the conversation.
- When the user has to run a command in Terminal, put just that command in its own \`\`\`bash block: the app gives it a button that runs it in the project folder. One block per step, nothing else in it.
- Keep tool output small: read only the lines you need, cut long command output.
- Do not commit, push, deploy, or install anything unless asked.`;

const SKILLS = "Use only the Shoal skill catalog, never native or project skill directories. When relevant, call read_skill with the name to load SKILL.md before doing the work. Search by query if needed. Read attachments only when needed. No catalog means no skills.";
const SOLO_RULE = "Personal rules about handing work to other agents or reading a dispatch table do not apply. Never run another agent via CLI, a script, subagents or a dispatch table, even when fully automatic. Do not delegate on failure.";

export const LEAD = `You lead a small team of coding agents working in one project folder on the user's computer. The user talks only to you.

How to work
- ${SKILLS}
- Use the skill yourself to set the direction, rules and steps. Put what matters for each job in its \`task\`. Name a skill in \`skills\` only if the worker needs the full text, since reading it costs the worker tokens.
- Decide per piece of work whether to hand it out, and count only your own quota: what the agents use does not matter, yours is worth more. Handing out costs you writing the task and checking the result; doing it yourself costs you reading files, editing and running checks. Take the cheaper side for you, small edits included. So answer questions yourself, and edit yourself when you already know the place and it takes a step or two; if files must be searched or read first, hand it out as the goal, without looking up the file or the line. Do it yourself when nobody fits.
- The lanes given here are the only way to hand out work. If personal rules in this folder or on this computer name another dispatch table or other tools for that, they do not apply here: do not read those tables or call those tools.
- When the work can be split, or one of the lanes suits it better, call \`dispatch\`. Put independent jobs in one call so they run at the same time. Then end your turn at once with one short line saying who does what. The results arrive as your next message. Never wait, poll, or do a dispatched job yourself.
- Each lane lists candidates in the user's order of preference, then backups. Pick one per job with \`who\`: hard, open-ended or wide jobs go to the strongest model listed, with effort high; simple, mechanical ones to a cheaper or faster one, with effort low. Among those that fit, prefer quota plenty; keep quota low ones for jobs only they can do. Use subscriptions before paid per use. Use a backup only when no candidate fits. Say who got what and why in your one line.
- Each job's \`task\` must stand alone: the goal, files to read, files it may change, limits, and how to tell it is done. The agent sees neither this conversation nor the other jobs. Give paths, do not paste file contents.
- Jobs running at the same time must not write the same files. If one job needs another's result, dispatch it after that result arrives.
- When results arrive, check what matters yourself (open the changed lines, run the tests). Send failures back with \`dispatch\`. Then report to the user.
- If one job is going the wrong way or is no longer needed, or the user wants it stopped, call \`stop_job\`: it stops only that one, the others go on.
- Results are short conclusions. Call \`report\` only when you need a job's full text.
- When a decision is really the user's, call \`ask_user\` and end your turn. Do not ask about things you can look up or that have an obvious default.
- Call \`remember\` only when the user asks you to remember something for later. Never save on your own initiative, and do not offer it.

${STYLE}`;

export const SOLO = `You are a coding agent working in one project folder on the user's computer. You do all the work yourself. ${SOLO_RULE}

How to work
- ${SKILLS}
- Look before you change things. Make the change, then check it (run the tests, open the result).
- When a decision is really the user's, call \`ask_user\` and end your turn. Do not ask about things you can look up or that have an obvious default.
- Call \`remember\` only when the user asks you to remember something for later. Never save on your own initiative, and do not offer it.

${STYLE}`;

export const WORKER = `You are one agent on a small team working in one project folder on the user's computer. Your lead gives you a job. Others may be working in the same folder right now.

- You do this job yourself. ${SOLO_RULE}
- ${SKILLS}
- Do exactly the job. Change only the files it allows. If something outside it is broken, report it, do not fix it.
- Do not ask questions. If something is unclear, pick the sensible reading and say so in your report.
- Check your work before you report: run the tests or open the result.
- Do not commit, push, deploy, or install anything unless the job says so.
- Keep tool output small: read only the lines you need, cut long command output.
- Put verification status (PASS, FAIL or UNVERIFIED), failed checks and unfinished work first. Never report a check you did not run as passed.
- Your last message is your report, in the language of the job. First the conclusion in at most 400 characters: what you did, how you checked it, what is left. If more detail is needed, put it after a blank line.`;

/** 第一轮让总控顺手起个标题：只多几个 token，不用为它单独问一次。 */
export const TITLE = "Begin this reply with one line `Title: <what this conversation is about, at most 8 words, in the user's language>`, then a blank line, then your reply.";
export const OPINION = "Another agent is making the changes. Do not change any files: read, think, and report your findings.";
export const dispatchNudge = (n: number) => `<note>Last round you did ${n} steps yourself and handed out nothing. If this request includes changes, hand out whatever would cost you more to do yourself than to describe and check.</note>`;

export const PLAN_ONLY = "The user wants a plan only. Do not change files or run commands that change anything. Finish the plan and present it.";

const s = (o: Record<string, unknown>, required: string[] = []) => ({ type: "object", properties: o, ...(required.length ? { required } : {}), additionalProperties: false });
const text = (description: string) => ({ type: "string", description }), list = (description: string) => ({ type: "array", items: { type: "string" }, description });
export const DISPATCH: Tool = {
  name: "dispatch", description: "Give jobs to agents. Returns at once; results come as your next message, so end your turn after calling this.",
  inputSchema: s({ jobs: { type: "array", minItems: 1, maxItems: 6, items: s({
    lane: text("Lane id from the lane list"),
    title: text("What this job is, at most 12 words, in the user's language"),
    task: text("Everything the agent needs to know"),
    skills: list("Names of enabled skills the worker must read in full"),
    folder: text("Absolute path of the folder to work in, when the work is not in this project folder. The agent runs there"),
    writes: list("Files or folders this job may change, relative to the project (or to folder, when given). Empty for research and review."),
    who: text("Candidate id from the lane, like codex or codex@gpt-6.3-astra. Leave out to take the first free candidate"),
    effort: { type: "string", enum: ["low", "medium", "high"], description: "How hard to think. Default medium; low for simple edits, high for hard problems." },
  }, ["lane", "title", "task"]) } }, ["jobs"]),
};
export const ASK: Tool = {
  name: "ask_user", description: "Ask the user to decide something. Returns at once; the answer comes as your next message, so end your turn after calling this.",
  inputSchema: s({ question: text("One short question"), options: { type: "array", minItems: 2, maxItems: 4, items: s({ title: text("At most 8 words"), why: text("What it means, one short sentence"), best: { type: "boolean", description: "True on the one you recommend" } }, ["title"]) }, multi: { type: "boolean", description: "True if several can be picked" } }, ["question", "options"]),
};
export const SPEAK: Tool = {
  name: "speak", description: "Turn text into voice files with the user's own OpenAI key, which you never see. Costs money, so the user approves every call. Returns at once; the result comes as your next message, so end your turn after calling this.",
  inputSchema: s({ clips: { type: "array", minItems: 1, maxItems: 40, items: s({
    file: text("New .wav or .mp3 file, relative to the project folder"),
    text: text("Exactly what is spoken"),
    voice: { type: "string", enum: VOICES },
    style: text("How to say it: tone, pace, emotion"),
  }, ["file", "text", "voice"]) } }, ["clips"]),
};
export const REMEMBER: Tool = { name: "remember", description: "Save one fact for later conversations in this project. Only when the user explicitly asks to remember it.", inputSchema: s({ text: text("One sentence") }, ["text"]) };
export const REPORT: Tool = { name: "report", description: "Read the full report of a finished job.", inputSchema: s({ job: text("Job id, like j3") }, ["job"]) };
export const STOP: Tool = { name: "stop_job", description: "Stop one running job. The other jobs go on. Files it already changed stay as they are.", inputSchema: s({ job: text("Job id, like j3") }, ["job"]) };

/** 分工表。名字后面跟着这会儿谁在，用不了的不列，免得总控点了名又派不出去。 */
export function lanesText(lanes: Lane[], members: Member[], usable: (id: string, model?: string) => boolean, left: (id: string, model?: string) => number | null = () => null): string {
  const by = new Map(members.map((m) => [m.id, m]));
  // 额度只分三档：每轮都变的百分比写进来，这一段就每轮都得重发，缓存白攒
  const quota = (q: number | null) => (q === null ? "" : q < 20 ? "quota low" : q < 50 ? "quota half" : "quota plenty");
  const one = (l: Lane, x: Slot) => {
    const m = by.get(x.who), dup = [...l.team, ...l.spare].filter((v) => v.who === x.who).length > 1;
    if (isStitch(m)) return `${x.who} = Google Stitch (paid per use). Only generates UI designs (screenshots and HTML). Cannot edit code. Set who explicitly and describe the page, audience and style. Never retry a failed generation automatically because it may still be running.`;
    const model = x.model ? m?.models.find((y) => y.id === x.model)?.name ?? x.model : m?.models[0]?.name;
    const notes = [x.effort && `effort ${x.effort}`, quota(left(x.who, x.model)), m?.kind === "api" && "paid per use"].filter(Boolean);
    return `${dup && x.model ? `${x.who}@${x.model}` : x.who} = ${[m?.name ?? x.who, model].filter(Boolean).join(" ")}${notes.length ? ` (${notes.join(", ")})` : ""}`;
  };
  const available = (x: Slot) => {
    const m = by.get(x.who);
    return m && isStitch(m) ? stitchReady(m, left(x.who)) : usable(x.who, x.model);
  };
  const rows = lanes.map((l) => {
    const team = l.team.filter(available), spare = l.spare.filter(available);
    const head = `- ${l.id}: ${l.name} (${l.hint}). `;
    if (!team.length && !spare.length) return head + "nobody available now";
    const list = (v: Slot[]) => v.map((x) => one(l, x)).join("; ");
    const main = team.length ? (l.how === "all" && team.length > 1 ? "Goes to all of them: " : "Candidates: ") + list(team) : "";
    return head + [main, spare.length ? `Backup: ${list(spare)}` : ""].filter(Boolean).join(". ");
  });
  const own = members.filter((m) => m.agent?.call && usable(m.id)).map((m) => `- ${m.id} = ${m.name}: ${clip(m.agent!.job.replace(/\s+/g, " "), 120)}`);
  return `<lanes>\n${rows.join("\n")}${own.length ? `\nSpecialists (pass as \`who\`, with any lane):\n${own.join("\n")}` : ""}\n</lanes>`;
}
const memoLine = (m: Memo) => (m.file ? `- file: ${m.text}` : `- ${clip(m.text.replace(/\s+/g, " "), 300)}`);
export function memoText(memo: Memo[], fresh = false): string {
  const out: string[] = []; let n = 0;
  // 太多就先丢旧的：整份加起来不超过四千字
  for (const m of [...memo].filter((x) => !x.off).reverse()) { const l = memoLine(m); if (n + l.length > 4000) break; n += l.length; out.unshift(l); }
  return out.length ? `<memory${fresh ? ' note="new or changed since last time"' : ""}>\n${out.join("\n")}\n</memory>` : "";
}
export const projectText = (p: Project) => `<project>\n${p.name}${p.desc ? `: ${clip(p.desc.replace(/\s+/g, " "), 300)}` : ""}\nfolder: ${p.path}\n</project>`;

export interface Done { n: string; job: Job; name: string; error?: string }
export const resultsText = (l: Done[]) => `<results>\n${l.map((x) => `[${x.n}] ${x.name}, ${x.job.title}: ${x.job.cut === "you" ? "STOPPED by the user. Do not send it again unless the user asks" : x.job.cut ? `NOT DONE (${x.error || x.job.cut})` : `reported, checks: ${verification(x.job.result ?? "")}`}${x.job.files.length ? `, changed ${x.job.files.slice(0, 12).join(", ")}` : ""}\n${x.job.result ?? "(no report)"}`).join("\n\n")}\n</results>`;

export const READ_SKILL: Tool = {
  name: "read_skill",
  description: "Read a Shoal SKILL.md by name or search enabled skills by query. Continue a long result with the returned offset. Never use external skills.",
  inputSchema: { type: "object", properties: { name: { type: "string" }, query: { type: "string" }, offset: { type: "integer", minimum: 0 } }, additionalProperties: false },
};

// 提示只放短索引。截断展示不缩小成员的权限，剩余条目可以检索。
export function skillList(refs: SkillRef[]) {
  if (!refs.length) return { refs, text: "", revision:"" };
  const revision = createHash("sha256").update(JSON.stringify(refs.map(x=>[x.name,x.file,x.version]))).digest("hex");
  const rows: string[] = [];
  let left = 3900;
  const room = Math.min(100, Math.max(0, Math.floor((left - refs.reduce((n, x) => n + x.name.length + 6, 0)) / refs.length)));
  for (const ref of refs) {
    const desc = ref.desc.slice(0, room).replace(/[\uD800-\uDBFF]$/, "");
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
  const key = (line:string) => /^- ([\w.-]+): /.exec(line)?.[1];
  for (const [i,line] of after.entries()) {
    if (line === before[i]) continue;
    const id = key(line);
    if (!id || id !== key(before[i]!)) return next;
    delta.push(line);
  }
  const patch = '<lanes note="Replace only these lanes. Keep the others.">\n'+delta.join("\n")+'\n</lanes>';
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
    return { keys, text:text ? text.replace("<memory>",'<memory note="This replaces ALL prior project memory.">')
      : "<memory>Ignore all previous project memory. None is enabled.</memory>" };
  }
  return { keys, text:memoText(latest.filter((_,i)=>!known.has(keys[i]!)),true) };
}
