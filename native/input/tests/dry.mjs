import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";

function dry(messages, ...args) {
  const input = messages.map(m => JSON.stringify(m)).join("\n") + "\n";
  const out = execFileSync(fileURLToPath(new URL("../dist/sp-input", import.meta.url)), ["--dry-run", ...args], {input, encoding:"utf8"});
  return out.trim().split("\n").filter(Boolean).map(line => JSON.parse(line));
}
const crop = {id:5,x:-300,y:100,w:600,h:400};
const display = {k:"display", id:"2", epoch:8, quality:"auto", bounds:[-1440,-200,1440,900],crop};
const click = {k:"click", seq:1, epoch:8, b:"left", x:.5,y:.5};
const where = {k:"where"};
const move = {k:"crop", epoch:8, crop:{...crop,x:-1200}};
const events = dry([display,where,click,where,move,where,click,
  {...move,epoch:7,crop}, {...move,crop:{...crop,id:6}},
  {...click,k:"down",seq:2,x:0,y:0}, {...click,k:"drag",seq:3,x:1,y:1},
  {...click,k:"up",seq:4,x:1,y:1},where,
  {...click,k:"scroll",seq:5,dx:.25,dy:-.25,phase:"begin"},
  {...click,seq:6,snap:true,rects:[[-896,295,20,20]]},
  {...click,x:1,seq:7,snap:true,rects:[[-599,295,20,20]]},
]);
const points = name => events.filter(e => e.event === name).map(e => [e.x,e.y]);
assert.deepEqual(points("down"),[[-150,300],[-1200,100],[-894,300],[-601,300]]);
assert.deepEqual(points("drag"),[[-601,499],[-601,499]]);
assert.deepEqual(events.filter(e=>e.k==="at").map(e=>[e.x,e.y,e.epoch,e.seq]),[[.5,.5,8,1],[599/600,399/400,8,4]]);
const wheel = events.find(e=>e.event==="wheel");
assert.deepEqual([wheel.dx,wheel.dy],[150,-100]);
assert.deepEqual(dry([{...display,crop:{...crop,w:0}},click,where]),[]);
const offscreen = dry([display,{...click,k:"down"},{...move,crop:{...crop,x:50}},where,
  {...click,seq:2},move,{...click,seq:3}]);
assert.deepEqual(offscreen.map(e=>e.event),["move","down","up","move","down","up"]);
for (const args of [[],["--no-login"]]) {
  const [trace,reply] = dry([{k:"lock"}], ...args);
  assert.equal(trace.event,args.length ? "ctrl-cmd-q" : "SACLockScreenImmediate");
  assert.deepEqual(reply,{k:"locked",ok:true});
}
console.log("dry: crop, move, stale epoch/id/seq, cursor, click, snap, drag, scroll, invalid, lock + fallback passed");
const media = ["play","next","prev","louder","quieter","mute","bad"].map(key=>({k:"media",key}));
assert.deepEqual(dry(media).map(e=>e.data), [16,17,18,0,1,7].flatMap(n=>[n*65536+0xa00,n*65536+0xb00]));
const modified = dry([display,{...click,mods:["cmd","shift"]},
  {...click,k:"down",seq:2,mods:["alt"]},{...click,k:"drag",seq:3},
  {...click,k:"up",seq:4,mods:["ctrl"]},{...click,seq:5},{...click,seq:6,mods:["bad"]}]);
assert.deepEqual(modified.filter(e=>e.event!=="move").map(e=>e.flags),
  [0x120000,0x120000,0x80000,0x80000,0x80000,0x40000,0,0]);
console.log("media and mouse flags OK");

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
assert.deepEqual(dry([key("KeyA"),key("KeyA",false)],"--asleep").map(e=>e.event),["wake","raw","raw"]);

// 只向本测试新开的 dry 进程发信号。保持标准输入打开，确保走信号路径。
const child = execFile(fileURLToPath(new URL("../dist/sp-input", import.meta.url)), ["--dry-run"], {timeout:5000});
const stopped = once(child,"close");
let output = "";
child.stdout.on("data",chunk => { output += chunk; });
child.stdin.write(JSON.stringify(key("MetaRight")) + "\n");
await once(child.stdout,"data");
child.kill("SIGTERM");
assert.deepEqual(await stopped,[0,null]);
assert.deepEqual(output.trim().split("\n").map(line=>JSON.parse(line).down),[true,false]);
console.log("dry: wake before raw and signal cleanup OK");
