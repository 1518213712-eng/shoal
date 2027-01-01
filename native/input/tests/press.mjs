import assert from "node:assert/strict";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { setTimeout as wait } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { hire } from "../../../hub/src/own.ts";

const helper = fileURLToPath(new URL("../dist/sp-input", import.meta.url));
const text = s => ({ k:"text", s });
const press = (code, down = true) => ({ k:"press", code, down });
const key = (key, ...mods) => ({ k:"key", key, mods });
const release = { k:"release" };
const shift = 0x20000;
async function trial(steps, ...options) {
  const child = hire(helper, ["--dry-run","--trace-keys",...options], { stdio:["pipe","pipe","inherit"] });
  const lines = createInterface({input:child.stdout}), events = [];
  const finished = once(child,"close");
  const ready = once(lines,"line");
  lines.on("line", line => {
    const e = JSON.parse(line);
    if (e.event) events.push(e);
  });
  try {
    await ready;
    const prepared = once(lines,"line");
    child.stdin.write('{"k":"display","id":"1"}\n{"k":"status"}\n');
    await prepared;
    for (const step of steps) {
      if (step === 0.2) {
        const end = performance.now() + step;
        while (performance.now() < end) {}
      } else if (typeof step === "number") await wait(step);
      else child.stdin.write(JSON.stringify(step)+"\n");
    }
  } finally { child.stdin.end(); }
  assert.equal((await finished)[0],0);
  return events;
}
const pairs = events => events.map(e=>[e.code,e.down]);
const downs = events => events.filter(e=>e.down && !e.again);
const taps = await trial([text("w"),200,text("W"),text("?"),text(" "),text("\r"),text("\b"),text("\t"),200]);
assert.deepEqual(downs(taps).map(e=>[e.code,e.flags,e.s]),[
  [13,0,"w"],[13,shift,"W"],[44,shift,"?"],[49,0," "],[36,0,"\r"],[51,0,"\b"],[48,0,"\t"]
]);
for (const down of downs(taps)) {
  const up = taps.find(e=>!e.down && e.code===down.code && e.ms>down.ms);
  const ms = up.ms-down.ms;
  assert.ok(ms>=85 && ms<180, String(ms));
}
console.log("tap", JSON.stringify(taps.slice(0,3)));
const printable = Array.from({length:95}, (_,i)=>String.fromCharCode(32+i));
const ascii = downs(await trial(printable.map(text)));
assert.deepEqual(ascii.map(e=>e.s),printable);
assert.ok(ascii.every(e=>e.code!==0 || e.s.toLowerCase()==="a"));
const chord = await trial([text("w"),text("a"),text("d"),text("w"),release]);
assert.deepEqual(pairs(chord.slice(0,5)),[[13,true],[0,true],[2,true],[13,false],[13,true]]);
assert.equal(chord.length,8);
const buttons = await trial([key("ArrowUp","ctrl"),key("Escape"),key("c","cmd"),key("Backspace"),key("Tab"),key("Enter"),200]);
assert.deepEqual(downs(buttons).map(e=>e.code),[59,126,53,8,51,48,36]);
assert.equal(buttons.length,14);
assert.ok(buttons.find(e=>e.code===8).flags & 0x100000);
for (const down of downs(buttons)) assert.ok(buttons.find(e=>e.code===down.code && !e.down).ms-down.ms >= 85);
const chunks = ["ab","中","😀","1234567890123456789😀","听写和粘贴"];
const old = await trial(chunks.map(text));
assert.ok(old.every(e=>e.code===0 && e.s.length<=20));
assert.equal(downs(old).map(e=>e.s).join(""), chunks.join(""));
assert.deepEqual(downs(await trial([text("w"),text("W"),text("!")],"--input-method-editor")).map(e=>[e.code,e.s]),[[0,"w"],[0,"W"],[0,"!"]]);
console.log("tap, overlap, shortcuts, chunks, input method editor OK");

const w = press("KeyW"), a = press("KeyA"), up = press("KeyW",false);
const hold = await trial([w,500,w,500,w,500,w,500,up,up,120]);
assert.deepEqual(pairs(hold.filter(e=>!e.again)),[[13,true],[13,false]]);
assert.ok(hold.length>2 && hold.slice(1,-1).every(e=>e.again && e.down && e.code===13));
console.log("hold", JSON.stringify([hold[0],hold[1],hold.at(-1)]), "repeat", hold.length-2);
assert.equal(hold.filter(e=>!e.down).length,1);
const expired = await trial([w,a,500,w,1150,up]);
const ups = expired.filter(e=>!e.down);
assert.deepEqual(ups.map(e=>e.code),[0,13]);
const delta = ups[0].ms-expired[1].ms;
assert.ok(delta>=1490 && delta<1620, String(delta));
console.log("expiry ms",delta,"renewed ms",ups[1].ms-expired[0].ms);
const mods = ["ShiftLeft","ControlRight","AltLeft","MetaRight"].map(s=>press(s));
const modified = await trial([...mods,700,w,{k:"click",b:"left"},release]);
assert.equal(modified.filter(e=>e.modifier).length,8);
assert.ok(!modified.some(e=>e.again));
for (const e of modified.filter(e=>e.code===13 || e.event==="down" || e.event==="up")) assert.equal(e.flags & 0x1e0000,0x1e0000);
const shifted = await trial([mods[0],w,70,{k:"click",b:"left"},press("ShiftLeft",false),up]);
assert.deepEqual(shifted.map(e=>!!(e.flags&shift)),[true,true,true,true,false,false]);
for (const end of [[],[release,release,up,200]]) {
  const events = await trial([mods[0],w,a,text("d"),...end]);
  assert.deepEqual(pairs(events),[[56,true],[13,true],[0,true],[2,true],[2,false],[0,false],[13,false],[56,false]]);
}
assert.deepEqual(await trial([press("Unknown"),press("constructor"),up]),[]);
assert.deepEqual(await trial([w,mods[0],text("w"),key("Escape"),{k:"click",b:"left"}],"--no-access"),[]);
console.log("simultaneous keys, modifiers, click, release, EOF, permissions, unknown OK");

const recover = {k:"release", codes:["ShiftLeft","KeyW","KeyW","Unknown"]};
assert.deepEqual(pairs(await trial([recover,up,release])),[[13,false],[56,false]]);
assert.deepEqual(pairs(await trial([w,recover,up])),[[13,true],[56,false],[13,false]]);
assert.deepEqual(await trial([recover],"--no-access"),[]);
console.log("recovered key ups, deduplication and permissions OK");

const d = press("KeyD"), du = press("KeyD",false);
const short = await trial([d,0.2,du,120]);
assert.deepEqual(pairs(short),[[2,true],[2,false]]);
const duration = short[1].ms-short[0].ms;
assert.ok(duration>=49 && duration<100,String(duration));
console.log("0.2 ms tap",duration,"ms",JSON.stringify(short));
const double = await trial([w,d,0.2,du,25,d,0.2,du,110,up]);
assert.deepEqual(pairs(double),[[13,true],[2,true],[2,false],[2,true],[2,false],[13,false]]);
assert.ok(double[2].ms-double[1].ms<50 && double[4].ms-double[3].ms>=49);
console.log("double",JSON.stringify(double.map(e=>[e.code,e.down,+(e.ms-double[0].ms).toFixed(2)])));
for (const steps of [[w,up,release,90],[{...w,k:"raw"},{...up,k:"raw"},90]]) {
  const quick=await trial(steps);
  assert.deepEqual(pairs(quick),[[13,true],[13,false]]);
  assert.ok(quick[1].ms-quick[0].ms<45);
}
const asleep = await trial([w,w,w,up,w,w,d,d],"--asleep","--no-light");
assert.deepEqual(asleep.map(e=>e.event),["wake","wake","wake"]);
console.log("immediate release, raw timing, asleep/no-light OK");
