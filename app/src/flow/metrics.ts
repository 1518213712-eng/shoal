import type { Job, Step } from "../../../product/contract";

type Outcome = Pick<Job, "from" | "to" | "state" | "ext" | "result" | "cut">;
export const hasStart = (j: Pick<Job, "from">) => Number.isFinite(j.from) && j.from > 0;
export const hasEnd = (j: Pick<Job, "from" | "to">) => hasStart(j) && Number.isFinite(j.to) && j.to! >= j.from;
export const returned = (j: Outcome) => hasEnd(j) && j.state === "done" && !j.cut && (!j.ext || !!j.result?.trim());
export const missingResult = (j: Outcome) => j.state === "done" && !j.cut && !returned(j);
export function paths(jobs: Job[]) {
  const groups = new Map<string, Job[]>();
  for (const j of jobs) {
    if (!hasStart(j)) continue;
    const key = jobs.length > 8 ? j.who : j.id;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(j);
  }
  return [...groups.values()];
}

export function timings(steps: Step[]) {
  return steps.map((step,i)=>{
    const next = steps[i+1]?.at;
    return step.at>0 && next>=step.at && Number.isFinite(next) ? next-step.at : undefined;
  });
}

// 文件记录和步骤可能分别给出绝对路径、相对路径。保留大小写，不推测符号链接。
export function workPath(path: string, dir = "") {
  if (!path || /^[a-z]+:/i.test(path) || !path.startsWith("/") && !dir.startsWith("/")) return path;
  const parts: string[] = [];
  for (const part of (path.startsWith("/") ? path : dir + "/" + path).split("/")) {
    if (part === "..") parts.pop();
    else if (part && part !== ".") parts.push(part);
  }
  return "/" + parts.join("/");
}
export function summary(round: {from:number;to?:number}, jobs: Job[], root = "") {
  const {from,to} = round;
  if (!(from>0) || !to || !Number.isFinite(to) || to<=from) return;
  const inRound = jobs.filter(j=>hasStart(j) && j.from>=from && j.from<to);
  const timed = inRound.filter(j=>hasEnd(j) && j.to!<=to).sort((a,b)=>a.from-b.from);
  const spans: [number,number][] = [];
  let longest: Job|undefined;
  for (const j of timed) {
    if (!longest || j.to!-j.from > longest.to!-longest.from) longest=j;
    const prev=spans.at(-1);
    if (prev && prev[1]>=j.from) prev[1]=Math.max(prev[1],j.to!);
    else spans.push([j.from,j.to!]);
  }
  const files = [...new Set(inRound.flatMap(j=>j.files.map(file=>workPath(file,j.dir || root))))].filter(f=>f && !/^[a-z]+:/i.test(f)).sort();
  return {ms:to-from,spans,busy:spans.reduce((total,[a,b])=>total+b-a,0),longest,files};
}

// 只读取已加载且明确写入的步骤。补丁没有完整行标记时不报增删数。
export function changes(steps: Step[],from:number,to:number,dir = "") {
  const result=new Map<string,string>();
  for (const s of steps) {
    if (s.verb!=="edit" || s.at<from || s.at>to || !s.what || /^[a-z]+:|[\r\n]/i.test(s.what)) continue;
    if (s.ok===true) result.set(workPath(s.what,dir),s.out && /^(?:@@ |[+-])/m.test(s.out)?s.out:"");
  }
  return result;
}
export function lineCount(diff:string) {
  if (!/^@@ /m.test(diff)) return;
  const lines=diff.split("\n");
  return lines.filter(s=>/^[+-]/.test(s) && !/^(?:\+\+\+|---) /.test(s)).length;
}
