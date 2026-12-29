// 对照端：用电脑端真正在用的那份加密、校验、水色代码，回答 Swift 单元测试的问题。只听本机随机端口。
import { Store } from "../../hub/src/pool/store";
import { DeskSession, methods, type DeskOptions } from "../../hub/src/remote/desk";
import type { Push, Item } from "../../product/contract";
import type { PushMsg } from "../../product/desk";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import http from "node:http";
import { Channel, b64, ephemeral, openHello, sealHello, unb64 } from "../../shared/secure";
import { TINTS, hueAt } from "../../shared/waters";
import { hello, input, phone } from "../../hub/src/remote/validate";
import type { MacMsg } from "../../shared/remote";
import type { ToPhone } from "../../product/phone";

const talk = { id: "t1", project: "天气", title: "七天", face: "claude", boss: "Claude", model: "Opus", state: "work", now: "思考", since: 1, jobs: [{ who: "codex", face: "codex", name: "Codex", title: "装库", state: "ask" }], more: 2 } as const;
/** 电脑会发的每一种，类型由 shared/remote.ts 管着。 */
const mac: (MacMsg | ToPhone)[] = [
  { t: "wait" },
  { t: "ok", token: "tok", mac: "MacBook Pro", lang: "zh", displays: [{ id: "1", name: "内建", w: 1440, h: 900 }], display: "1", ice: [{ urls: "stun:stun.example.com" }], keep: { id: "dev", key: b64(new Uint8Array(32).fill(7)) }, water: "reef" },
  { t: "displays", list: [{ id: "2", name: "外接", w: 2560, h: 1440 }], display: "2" },
  ...(["denied", "used", "expired", "busy", "closed"] as const).map((why) => ({ t: "no", why }) as const),
  { t: "rtc", sdp: { type: "offer", sdp: "v=0" } },
  { t: "rtc", ice: { candidate: "candidate:1", sdpMid: "0", sdpMLineIndex: 0 } },
  { t: "look", display: "2", w: 1920, h: 1080, link: "direct" },
  { t: "perms", screen: true, input: false },
  { t: "asks", list: [{ id: "a", who: "Codex", title: "npm test", detail: "npm test -- 🐟", talk: "t1", project: "天气", why: "要跑" }, { id: "q", who: "Claude", title: "放哪儿", question: true, desktopOnly: true, multi: true, options: [{ title: "上面", why: "显眼", best: true }, { title: "下面" }] }] },
  { t: "board", talks: [talk as never] },
  { t: "detail", talk: { ...talk, steps: [{ verb: "read", what: "a.ts", ok: true }, { verb: "run", what: "vitest" }], all: [{ ...talk.jobs[0], state: "done", result: "好了" }], last: "排好了" } as never },
  { t: "cursor", x: 0.25, y: 0.75 },
  { t: "pong", at: 1234 },
  { t: "route", route: { link: "relay", why: "lost", same: true }, near: true },
];
// 真的 DeskSession 负责分页、语言、推送截短和上传。电脑状态与数据目录只在本次测试里存在。
const dir = mkdtempSync(join(tmpdir(), "shoal-oracle-"));
const rows: Item[] = Array.from({length:43},(_,i)=>({t:"say",id:String(i),at:i,text:"🐟",live:true}));
const state = {
  projects:[{id:"p",name:"P",boss:"b",memo:[]}], members:[], asks:[], settings:{lang:"zh",theme:"dark"},
  talks:[{id:"a",project:"p",title:"a",boss:"b",mode:"solo",perm:"ask",touched:2,state:"work",jobs:[],ses:[],rounds:[],marks:[],tokens:{}}]
} as unknown as ReturnType<DeskOptions["state"]>;
let fire: ((p:Push)=>void) | undefined;
const pushes: PushMsg[] = [];
function createDesk(long = false) {
  const store = long ? new Store(dir, () => {}) : undefined;
  let end = 2;
  if (store) {
    const items = Array.from({ length: 403 }, (_, i) => ({ t: "say", at: i, id: String(i), text: "🐟", live: i === 402 }));
    writeFileSync(join(dir, "threads/a.json"), JSON.stringify(items));
  }
  return new DeskSession({
    state:()=>state, thread:()=>rows,
    ...(store && { tail: async (id: string, opt: {before?: string; limit?: number}) => {
      const page = await store.tail(id, opt);
      // 卡在读完和回包之间，让增量与翻页争同一段对话。
      fire?.({t:"add",thread:id,id:"402",from:end++,text:"x"});
      return page;
    } }), home:dir, root:()=>dir, calls:{} as DeskOptions["calls"],
    mac:{name:"Mac",os:"mac",app:"test"}, log:()=>{}, now:Date.now,
    subscribe(fn) { fire=fn; return ()=>{fire=undefined}; }, push(msg) { pushes.push(msg); },
  });
}
let desk = createDesk();
const pairs = new Map<string, Channel>();
let next = 1;
const answer = async (q: Record<string, any>): Promise<unknown> => {
  const bytes = (s: string) => unb64(s)!;
  switch (q.op) {
    // Swift 先开口：JS 解开 Hello，回一个，两边各自算出通道
    case "pair": {
      const got = openHello<unknown>(bytes(q.psk), "phone", q.hello);
      if (!got) return { ok: false };
      const mine = ephemeral(), id = String(next++);
      pairs.set(id, new Channel("mac", bytes(q.psk), mine, got.key));
      return { ok: true, id, body: got.body, hello: sealHello(bytes(q.psk), "mac", mine, { hi: "你好" }) };
    }
    case "open": { const f = pairs.get(q.id)!.open(bytes(q.data)); return f ? { ok: true, kind: f.kind, body: b64(f.body) } : { ok: false }; }
    case "seal": return { data: b64(pairs.get(q.id)!.seal(q.kind, bytes(q.body))) };
    case "desk-reset": await desk.close(); desk=createDesk(q.long === true); pushes.length=0; return {methods:[...methods]};
    case "desk": return desk.call(q.msg);
    case "lanes": {
      // 手机交上来的分工过真的那道校验，回来的是电脑最后要用的那份。
      let got: unknown;
      const members = ["claude", "openai"].map(id => ({ id, base: id, kind: "sub", harness: id === "openai" ? "codex" : id, name: id, state: "ready", models: [{ id: "big", name: "Big", efforts: ["low", "medium", "high", "max"] }, { id: "mid", name: "Mid", efforts: ["low", "medium"] }] }));
      const own = q.table.map((l: object) => ({ hint: "", how: "auto", spare: [], ...l }));
      const one = new DeskSession({ state: () => ({ ...state, members, lanes: own, talks: [{ ...state.talks[0]!, boss: "claude", mode: "split" }] }) as unknown as ReturnType<DeskOptions["state"]>,
        thread: () => [], home: dir, root: () => dir, calls: { "talk.plan": (a: unknown) => { got = a; return {}; } } as unknown as DeskOptions["calls"],
        mac: { name: "Mac", os: "mac", app: "test" }, log: () => {}, now: Date.now, subscribe: () => () => {}, push: () => {} });
      const back = await one.call(q.msg);
      await one.close();
      return { ok: back.ok, got };
    }
    case "drain":
      await new Promise(r => setTimeout(r, 1));
      return {list:pushes.splice(0)};
    case "push": fire?.(q.p); return {list:pushes.splice(0)};
    case "check": return { ok: ({ hello, input, phone } as Record<string, (v: unknown) => boolean>)[q.what]!(q.value) };
    case "mac": return { list: mac.map((m) => JSON.stringify(m)) };
    case "waters": return { tints: TINTS, hours: Array.from({ length: 24 }, (_, h) => hueAt(h)) };
    default: return { error: "不认识" };
  }
};
const server = http.createServer((req, res) => {
  const parts: Buffer[] = [];
  req.on("data", (d) => parts.push(d)).on("end", async () => {
    try { res.end(JSON.stringify(await answer(JSON.parse(Buffer.concat(parts).toString("utf8"))))); } catch (e) { res.statusCode = 500; res.end(String(e)); }
  });
});
server.listen(0, "127.0.0.1", () => console.log(`http://127.0.0.1:${(server.address() as { port: number }).port}`));
process.stdin.resume().on("end", async () => { await desk.close(); rmSync(dir,{recursive:true,force:true}); process.exit(0); });
