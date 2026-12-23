// npx tsx tools/try/tokens.ts。只用固定样本，既不读用户配置，也不启动厂商命令行。
// 按 Unicode 码点计字符。每段 ASCII 约四字一 token，其余约一字一 token，逐段向上取整。
// 工具按桥接层返回的紧凑 JSON 数组算，未计供应商改写、延迟加载、历史或缓存折扣。
import { none } from "../../hub/src/engine/types";
import type { Job, Lane, Member, Project } from "../../product/contract";
import { APPROVE } from "../../hub/src/engine/claude";
import { rules } from "../../hub/src/pool/dispatch";
import { summarize } from "../../hub/src/pool/report";
import { ASK, DISPATCH, LEAD, READ_SKILL, REMEMBER, REPORT, SOLO, SPEAK, STOP, TITLE, WORKER,
  lanesText, laneUpdate, memoUpdate, projectText, resultsText, skillList } from "../../hub/src/pool/prompts";

const members: Member[] = (["codex", "claude"] as const).map(id => ({
  id, base: id, harness: id, kind: "sub", state: "ready", name: id === "codex" ? "Codex" : "Claude",
  models: [{ id, name: id === "codex" ? "GPT-6.3 Astra" : "Opus 5.6" }],
}));
const lanes: Lane[] = ["简单改动", "实现功能", "调研搜索", "审查找茬", "画面美术", "难题架构"].map((name,i) => ({
  id: ["small","build","search","review","art","design"][i]!, name, how: "auto",
  hint: ["调整文案、批量重命名","编写代码、补充测试","查资料、对照文档","找缺陷、查回归","设计界面和图形","规划架构、解决复杂问题"][i]!,
  team: members.map(({id}) => ({who:id})), spare: [],
}));
const project: Project = { id:"demo", name:"Demo", path:"/tmp/demo", at:1, boss:"claude", keep:true, spend:{},
  memo:["Use TypeScript in strict mode.", "Run the focused tests before reporting.", "docs/design.md"].map((text,i)=>({id:"m"+i, at:i, text, file:i===2})) };
const refs = ["accessibility","motion","typography","canvas","routing","email","workers","storage","search","testing","profiling","i18n","security","review"].map(name=>({
  name, file:"/sample/"+name+"/SKILL.md", version:"1",
  desc:`Use for ${name} design and implementation. Includes examples, integration checks, common pitfalls and troubleshooting.`,
}));
const job: Job = { id:"1", ses:"1", who:"codex", lane:"build", title:"Fix search", state:"done", tokens:none(), from:1, steps:3,
  task:"Fix empty search in src/search.ts. Run the search tests.", files:["src/search.ts"],
  result:summarize("PASS Fixed empty search. All 12 search tests passed. Nothing pending.",400) };
const table = lanesText(lanes,members,()=>true,()=>80);
const skills = skillList(refs).text, memory = memoUpdate(project.memo);
const wake = resultsText([{n:"j1",name:"Codex",job}]);
const task = [`<job title="${job.title}">`,job.task,"You may change only: "+job.files.join(", "),"</job>"].join("\n");
function measure(s: string) {
  const chars = Array.from(s).length, ascii = s.match(/[\x00-\x7f]/g)?.length ?? 0;
  return [chars,Math.ceil(chars-ascii*0.75)];
}
function row(name:string, parts:string[]) {
  const sizes = parts.map(measure);
  const total = [0,1].map(i=>sizes.reduce((sum,x)=>sum+x[i]!,0));
  console.log([name,...sizes.map(x=>x.join("/")),total.join("/")].join("\t"));
}
console.log("字符/估算token（ASCII ÷4，其余 ×1）。角色和工具为每次启动配置，续轮新增只看项目至当轮。");
console.log("厂商/精简/轮次\t角色\t工具\t项目\t分工\t技能\t记忆\t当轮含分隔\t合计");
for (const vendor of ["claude","codex"] as const) {
  for (const lean of [false,true]) {
    for (const turn of ["first","next","wake","worker","solo"]) {
      const worker = turn==="worker", solo = turn==="solo", fresh = !["next","wake"].includes(turn);
      const tools = [...(vendor==="claude"?[APPROVE]:[]), ...(worker||solo?[]:[DISPATCH,STOP,REPORT]), ...(worker?[]:[ASK,REMEMBER]), READ_SKILL];
      const context = [fresh?projectText(project):"", worker||solo?"":laneUpdate(fresh?undefined:table,table),
        fresh?skills:"",memoUpdate(project.memo,fresh?undefined:memory.keys).text];
      const words = worker?task:turn==="wake"?wake:turn==="next"?"Check edge cases.":"Fix empty search.\n\n"+TITLE;
      row([vendor,lean?"on":"off",turn].join("/"),[worker?WORKER:solo?SOLO:LEAD,JSON.stringify(tools),...context,"\n\n".repeat(context.filter(Boolean).length)+words]);
    }
  }
  row(vendor+"/global (optional)",[rules(vendor,lanes,members,"~/.sharkpool/dispatch.md")]);
}
row("optional/speak",[","+JSON.stringify(SPEAK)]);
row("lane change",[laneUpdate(table,table.replace("plenty","low"))]);
row("memo add",[memoUpdate([...project.memo,{id:"m3",at:3,text:"Keep the code portable."}],memory.keys).text]);
row("failed job",[resultsText([{n:"j1",name:"Codex",job:{...job,cut:"error",files:[],result:"Failed to open file."},error:"Failed to open file."}])]);
row("tools (all)",[JSON.stringify([APPROVE,DISPATCH,STOP,REPORT,ASK,SPEAK,REMEMBER,READ_SKILL])]);
