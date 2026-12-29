import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";

const bin = fileURLToPath(new URL("../dist/sp-input", import.meta.url));
const PASS = "Zq7!\"é😀\\k";
let everything = "";
function run(messages, ...args) {
  const input = messages.map(m => JSON.stringify(m)).join("\n") + "\n";
  const out = execFileSync(bin, ["--dry-run", ...args], {input, encoding:"utf8", env:{...process.env, SP_DRY_PASS:PASS}});
  everything += out;
  return out.trim().split("\n").filter(Boolean).map(line => JSON.parse(line));
}
const dry = (...a) => run(...a).filter(e => e.k !== "mac");
const display = {k:"display", id:"2", epoch:8, quality:"auto", bounds:[-1440,-200,1440,900]};
const click = {k:"click", seq:1, epoch:8, b:"left", x:.5,y:.5};
const where = {k:"where"};
const events = dry([display,where,click,where,{...click,seq:1,x:0},{...click,seq:9,epoch:7},
  {...click,k:"down",seq:2,x:0,y:0}, {...click,k:"drag",seq:3,x:1,y:1},
  {...click,k:"up",seq:4,x:1,y:1},where,
  {...click,k:"scroll",seq:5,dx:.25,dy:-.25,phase:"begin"},
  {...click,seq:6,snap:true,rects:[[-716,245,20,20]]},
  {...click,x:1,seq:7,snap:true,rects:[[-25,245,20,20]]},
]);
const points = name => events.filter(e => e.event === name).map(e => [e.x,e.y]);
assert.deepEqual(points("down"),[[-720,250],[-1440,-200],[-714,250],[-8,250]]);
assert.deepEqual(points("drag"),[[-1,699],[-1,699]]);
assert.deepEqual(events.filter(e=>e.k==="at").map(e=>[e.x,e.y,e.epoch,e.seq]),[[.5,.5,8,1],[1439/1440,899/900,8,4]]);
const wheel = events.find(e=>e.event==="wheel");
assert.deepEqual([wheel.dx,wheel.dy],[360,-225]);
for (const args of [[],["--no-login"]]) {
  const [trace,reply] = dry([{k:"lock"}], ...args);
  assert.equal(trace.event,args.length ? "ctrl-cmd-q" : "SACLockScreenImmediate");
  assert.deepEqual(reply,{k:"locked",ok:true});
}
console.log("dry: stale epoch/seq, cursor, click, snap, drag, scroll, lock + fallback passed");
const media = ["play","next","prev","louder","quieter","mute","bad"].map(key=>({k:"media",key}));
assert.deepEqual(dry(media).map(e=>e.data), [16,17,18,0,1,7].flatMap(n=>[n*65536+0xa00,n*65536+0xb00]));
const modified = dry([display,{...click,mods:["cmd","shift"]},
  {...click,k:"down",seq:2,mods:["alt"]},{...click,k:"drag",seq:3},
  {...click,k:"up",seq:4,mods:["ctrl"]},{...click,seq:5},{...click,seq:6,mods:["bad"]}]);
assert.deepEqual(modified.filter(e=>e.event!=="move").map(e=>e.flags),
  [0x120000,0x120000,0x80000,0x80000,0x80000,0x40000,0,0]);
console.log("media and mouse flags OK");
// 换清晰度不是重开：按着的键不松，序号接着用；上一轮的不认
assert.deepEqual(dry([display,{...click,k:"down"},{k:"fit",epoch:8,quality:"auto",still:3200},{k:"pace",epoch:8,edge:1600,gap:84},{k:"fit",epoch:7,quality:"auto",still:1280},where,{...click,k:"up",seq:2}])
  .map(e => e.event ?? [e.k,e.still,e.edge,e.gap,e.seq].join()),["move","down","frames,3200,0,0,","frames,0,1600,84,","at,,,,1","drag","up"]);
console.log("dry: fit and pace keep input state OK");

const key = (code, down = true, again) => ({k:"raw", code, down, again});
const release = {k:"release"}, status = {k:"status"};
const trace = messages => dry(messages).map(e => [e.code,e.down,e.flags,e.again]);
assert.equal(dry([status])[0].keys,true);
assert.deepEqual(trace([key("KeyA",false),key("KeyA",true,true),key("KeyA"),key("KeyA",true,true),
  key("KeyA",false),key("KeyA",false),key("Bogus")]), [
  [0,true,0,false],[0,true,0,true],[0,false,0,false]
]);
for (const end of [[],[release],[key("KeyC",false),key("MetaLeft",false)]]) {
  assert.deepEqual(trace([key("MetaLeft"),key("KeyC"),...end]), [
    [55,true,0x100008,false],[8,true,0x100008,false],[8,false,0x100008,false],[55,false,0,false]
  ]);
}
for (const [name,left,right,flag,l,r] of [
  ["Shift",56,60,0x20000,2,4],["Meta",55,54,0x100000,8,16],
  ["Control",59,62,0x40000,1,0x2000],["Alt",58,61,0x80000,32,64]
]) {
  assert.deepEqual(trace([key(name+"Left"),key(name+"Right"),key(name+"Left",false),key(name+"Right",false)]), [
    [left,true,flag|l,false],[right,true,flag|l|r,false],[left,false,flag|r,false],[right,false,0,false]
  ]);
}
assert.deepEqual(trace([key("Fn"),release,key("CapsLock"),key("CapsLock",false),key("CapsLock"),release])
  .map(e=>e[2]),[0x800000,0,0x10000,0x10000,0,0]);
assert.deepEqual(trace([key("ArrowUp"),key("F5"),key("Delete"),key("Numpad1"),release]).slice(0,4).map(e=>e[2]),
  [0xa00000,0x800000,0x800000,0x200000]);
const strokes = dry([["ArrowUp",["ctrl"]],["Tab",["cmd"]],["Tab",[]],["c",["cmd"]],["Enter",["cmd","shift"]]].map(([key,mods])=>({k:"key",key,mods})));
assert.deepEqual(strokes.map(e=>[e.code,e.flags,e.wrap]),
  [[126,0xa40000,[59]],[48,0x100000,[55]],[48,0,[]],[8,0x100000,[]],[36,0x120000,[]]]);
console.log("dry: function-key flags and system shortcuts OK");
const advance = seconds => ({k:"advance",seconds});
const idle = dry([key("KeyA"),advance(59),{k:"text",s:"a"},advance(59),where,status,advance(1),status,key("KeyA",false)]);
assert.deepEqual(idle.map(e=>e.event === "raw" ? e.down : e.k ?? e.event),[true,"stroke","at","status",false,"status"]);
console.log("dry: raw down/up, repeat, modifiers, release, EOF and 60s idle OK");

const scene = (taps, front = 10, fail = false) => ({k:"guardScene", taps, front, fail});
const pair = [{id:1},{id:2}], both = scene(pair);
const text = {k:"text",s:"a"}, back = {k:"key",key:"Backspace"}, enter = {k:"key",key:"Enter"};
const guardTrace = messages => dry(messages).map(e => {
  if (e.k !== "keyGuard") return e.event ?? e.k;
  assert.deepEqual(Object.keys(e).sort(), ["k","state","taps"]);
  return e.state + e.taps;
});
for (const other of [[], [{id:1}], [{id:2,readonly:true}], [{id:2,enabled:false}],
  [{id:2,owner:3}], [{id:2,target:11}], [{id:2,target:0}], [{id:2,mask:1024}], [{id:2,mask:2048}]]) {
  assert.deepEqual(guardTrace([scene([{id:1},...other]),text]),["stroke"]);
}
assert.deepEqual(guardTrace([scene(pair,11),text,scene(pair.map(t=>({...t,target:0})),0),enter]),["stroke","stroke"]);
for (const first of [text,back,enter]) {
  assert.deepEqual(guardTrace([scene([...pair,{id:2}]),first,release,status]),["on2","stroke","off2","status"]);
}
assert.deepEqual(guardTrace([both,key("KeyA"),key("KeyA",false)]),["on2","raw","raw","off2"]);
const otherApp = scene(pair.map(t=>({...t,target:11})),11);
assert.deepEqual(guardTrace([both,text,otherApp,status,back,scene([]),status,enter]),
  ["on2","stroke","off2","status","on2","stroke","off2","status","stroke"]);
assert.deepEqual(guardTrace([both,text,advance(9),enter,advance(9),status,advance(1),status]),
  ["on2","stroke","stroke","status","off2","status"]);
assert.deepEqual(guardTrace([scene(pair,10,true),text,back,both,enter,scene([...pair,{id:3}]),enter]),
  ["failed2","stroke","stroke","stroke","on3","stroke","off3"]);
assert.deepEqual(guardTrace([both,text,scene([{id:1},{id:3}]),back,scene([{id:1}]),status]),
  ["on2","stroke","off2","on2","stroke","off2","status"]);
assert.deepEqual(guardTrace([both,click,where,{k:"text",s:""},{k:"key",key:"Bogus"},key("Bogus")]),["at"]);
const disabled = {k:"guardScene",disabled:true};
assert.deepEqual(guardTrace([both,text,disabled,enter,disabled,back]),
  ["on2","stroke","stroke","off2","stroke"]);
console.log("dry: key guard selection, first text/key/raw, release, EOF, switch, removal, idle, failure and disable OK");

// 黑着的第一下只点亮，对应的抬起也没有下文，第二下才算。
const names = list => list.map(e => e.event ?? e.k);
const second = {...click,seq:5};
for (const [name,first] of [
  ["click",[click]],["down/up",[{...click,k:"down"},{...click,k:"up",seq:2}]],
  ["drag",[{...click,k:"drag"}]],["text",[{k:"text",s:"abc"}]],["key",[{k:"key",key:"a"}]],
  ["raw",[key("KeyB"),key("KeyB",false)]],
]) assert.deepEqual(names(dry([display,...first,second],"--asleep")),["wake","move","down","up"],name);
assert.deepEqual(names(dry([display,key("KeyA"),key("KeyA",false),key("KeyA"),key("KeyA",false)],"--asleep")),["wake","raw","raw"]);
assert.deepEqual(names(dry([display,click,second],"--asleep","--no-light")),["wake","wake"]);
assert.deepEqual(names(dry([display,{k:"media",key:"mute"}],"--asleep")),["media","media"]);
assert.deepEqual(names(dry([display,{...click,k:"up"}],"--asleep")),[]);
console.log("dry: dark screen swallows only the first press OK");

// 点亮、状态主动报
const mac = (dark,locked) => ({k:"mac",dark,locked}), lit = ok => ({k:"lit",ok}), wake = {event:"wake"};
assert.deepEqual(run([]),[mac(false,false)]);
assert.deepEqual(run([where]).filter(e=>e.k==="mac"),[mac(false,false)]);
assert.deepEqual(run([{k:"light"},{k:"light"}],"--asleep"),[mac(true,false),wake,mac(false,false),lit(true),wake,lit(true)]);
assert.deepEqual(run([{k:"light"}],"--asleep","--no-light"),[mac(true,false),wake,lit(false)]);

// 解锁：没锁、对的、错的、没权限、点不亮、打完还锁着
const unlock = pass => ({k:"unlock",pass}), answer = (ok,why) => why ? {k:"unlocked",ok,why} : {k:"unlocked",ok};
const typed = [{event:"shift"},{code:0,flags:0x100000,event:"stroke",wrap:[]},{code:51,flags:0,event:"stroke",wrap:[]},
  {event:"type",n:[...PASS].length},{code:36,flags:0,event:"stroke",wrap:[]}], check = {event:"check"};
for (const [name,args,pass,want] of [
  ["not locked",[],PASS,[answer(true)]],
  ["right",["--locked"],PASS,[wake,check,...typed,mac(false,false),answer(true)]],
  ["right while dark",["--locked","--asleep"],PASS,[wake,check,...typed,mac(false,false),answer(true)]],
  ["wrong",["--locked"],PASS+"x",[wake,check,answer(false,"wrong")]],
  ["empty",["--locked"],"",[wake,check,answer(false,"wrong")]],
  ["no access",["--locked","--no-access"],PASS,[wake,answer(false,"denied")]],
  ["stays dark",["--locked","--asleep","--no-light"],PASS,[wake,answer(false,"dark")]],
  ["still locked",["--locked","--stuck"],PASS,[wake,check,...typed,answer(false,"failed")]],
]) {
  const [first,...rest] = run([unlock(pass)],...args);
  assert.deepEqual(first,mac(args.includes("--asleep"),args.includes("--locked")),name);
  assert.deepEqual(rest,want,name);
}
// 解锁之后的输入照常。写法不对的也要有回话，键序、空白、转义不挑。
assert.deepEqual(names(run([display,unlock(PASS),click],"--locked")).slice(-4),["unlocked","move","down","up"]);
const raw = text => execFileSync(bin,["--dry-run","--locked"],{input:text,encoding:"utf8",env:{...process.env,SP_DRY_PASS:PASS}}).trim().split("\n").map(l=>JSON.parse(l)).at(-1);
const escaped = [...Array(PASS.length).keys()].map(i=>"\\u"+PASS.charCodeAt(i).toString(16).padStart(4,"0")).join("");
assert.deepEqual(raw(` { "pass" : "${escaped}" , "k" : "unlock" } \n`),answer(true));
assert.deepEqual(raw(JSON.stringify(unlock(PASS))),answer(true),"last line without newline");
assert.deepEqual(raw('{"k":"unlock","pass":7}\n'),answer(false,"failed"));
assert.deepEqual(raw('{"k":"unlock"}\n'),answer(false,"failed"));
// 太长的一句丢掉，后面的照常
assert.deepEqual(raw("x".repeat(3<<20)+"\n"+JSON.stringify(unlock(PASS))+"\n"),answer(true));
for (const part of [PASS,JSON.stringify(PASS).slice(1,-1),"Zq7","\\\\k"]) assert.ok(!everything.includes(part),"password leaked");
console.log("dry: light, mac, unlock (6 answers), parsing, no password in output OK");

// 只向本测试新开的 dry 进程发信号。保持标准输入打开，确保走信号路径。
const child = execFile(bin, ["--dry-run"], {timeout:5000});
const stopped = once(child,"close");
let output = "";
child.stdout.on("data",chunk => { output += chunk; });
await once(child.stdout,"data");
child.stdin.write(JSON.stringify(key("MetaRight")) + "\n");
await once(child.stdout,"data");
child.kill("SIGTERM");
assert.deepEqual(await stopped,[0,null]);
assert.deepEqual(output.trim().split("\n").slice(1).map(line=>JSON.parse(line).down),[true,false]);
console.log("dry: signal cleanup OK");
