import { afterEach, expect, it, vi } from "vitest";
import { b64 } from "../../shared/secure";
import { decodeScanHash, RemoteClient } from "./client";

function storage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  };
}

afterEach(() => vi.unstubAllGlobals());

it("非空二维码口令解不出 16 字节时标记为无效，不应回退记住的设备", () => {
  expect(decodeScanHash("not-a-pairing-code")).toEqual({ present: true, secret: null });
});

it("空地址没有扫码口令，仍允许随后读取记住的设备", () => {
  expect(decodeScanHash("   ")).toEqual({ present: false, secret: null });
});

it("坏二维码存在时不连接 localStorage 里的旧设备", () => {
  const local = storage();
  local.setItem("sp_remote_device", JSON.stringify({ id: "remembered", key: b64(new Uint8Array(32)) }));
  const session = storage();
  const state: string[] = [];
  vi.stubGlobal("localStorage", local);
  vi.stubGlobal("sessionStorage", session);
  vi.stubGlobal("location", { hash: "#bad", pathname: "/", search: "" });
  vi.stubGlobal("history", { replaceState: vi.fn() });
  vi.stubGlobal("document", { addEventListener: vi.fn() });
  vi.stubGlobal("window", { addEventListener: vi.fn() });
  const webSocket = vi.fn(() => { throw new Error("二维码无效时不应建连接"); });
  vi.stubGlobal("WebSocket", webSocket);

  const client = new RemoteClient({
    onState: (snap) => state.push(snap.phase),
    onStream: () => {},
    onJpeg: () => {},
  });
  client.start();

  expect(state.at(-1)).toBe("invalid-qr");
  expect(client.snapshot().usingDevice).toBe(true);
  expect(webSocket).not.toHaveBeenCalled();
  expect(local.getItem("sp_remote_device")).not.toBeNull();
});

it("没有二维码口令时仍按记住的设备发起连接", () => {
  const local = storage();
  local.setItem("sp_remote_device", JSON.stringify({ id: "remembered", key: b64(new Uint8Array(32)) }));
  const session = storage();
  const webSocket = vi.fn(() => ({ readyState: 1, close: vi.fn() }));
  vi.stubGlobal("localStorage", local);
  vi.stubGlobal("sessionStorage", session);
  vi.stubGlobal("location", { hash: "", pathname: "/", search: "" });
  vi.stubGlobal("history", { replaceState: vi.fn() });
  vi.stubGlobal("document", { addEventListener: vi.fn() });
  vi.stubGlobal("window", {
    addEventListener: vi.fn(),
    setTimeout,
    clearTimeout,
  });
  vi.stubGlobal("WebSocket", webSocket);

  const client = new RemoteClient({
    onState: () => {},
    onStream: () => {},
    onJpeg: () => {},
  });
  expect(client.snapshot().usingDevice).toBe(true);
  client.start();
  expect(webSocket).toHaveBeenCalledTimes(1);
  client.disconnect();
});

it("选择题带着选项发出去；没选、或者题目不给选项的不发", () => {
  vi.stubGlobal("localStorage", storage()); vi.stubGlobal("sessionStorage", storage());
  vi.stubGlobal("location", { hash: "", pathname: "/", search: "" });
  vi.stubGlobal("document", { addEventListener: vi.fn() }); vi.stubGlobal("window", { addEventListener: vi.fn() });
  const client = new RemoteClient({ onState: () => {}, onStream: () => {}, onJpeg: () => {} }), sent: unknown[] = [];
  const asks = [
    { id: "q", who: "claude", title: "放哪儿", question: true, desktopOnly: true, options: [{ title: "上面" }, { title: "下面" }] },
    { id: "own", who: "claude", title: "要自己写", question: true, desktopOnly: true }, { id: "long", who: "codex", title: "太长", desktopOnly: true }, { id: "run", who: "codex", title: "npm test" },
  ];
  Object.assign(client, { snap: { ...client.snapshot(), phase: "live", asks }, connected: () => true, sendJson: (m: unknown) => sent.push(m) });
  client.answerAsk("q", true); client.answerAsk("q", true, []); client.answerAsk("own", true, ["上面"]); client.answerAsk("long", true);
  expect(sent).toEqual([]);
  client.answerAsk("q", true, ["下面"]);
  (client as unknown as { handleMacMsg(m: unknown): void }).handleMacMsg({ t: "asks", list: asks });
  client.answerAsk("q", true, ["上面"]); client.answerAsk("run", true);
  expect(sent).toEqual([{ t: "answer", id: "q", ok: true, picks: ["下面"] }, { t: "answer", id: "run", ok: true }]);
});

it("旧电脑保留原消息，新电脑按通道分流，转中继后坐标和序号延续", () => {
  vi.stubGlobal("localStorage",storage());
  vi.stubGlobal("sessionStorage",storage());
  vi.stubGlobal("location",{hash:""});
  vi.stubGlobal("document",{addEventListener:vi.fn()});
  vi.stubGlobal("window",{addEventListener:vi.fn()});
  const client = new RemoteClient({onState:vi.fn(),onStream:vi.fn(),onJpeg:vi.fn()});
  const recv = (m:unknown)=>(client as unknown as {handleMacMsg(m:unknown):void}).handleMacMsg(m);
  const direct: unknown[]=[], moves: unknown[]=[], relay: unknown[]=[];
  const lane=(out:unknown[])=>({readyState:"open",send:(s:string)=>out.push(JSON.parse(s))});
  Object.assign(client,{motion:lane(moves),dc:lane(direct),startPing:vi.fn(),armRelayFallback:vi.fn(),sendJson:(msg:unknown)=>relay.push(msg)});
  const ok = {t:"ok",token:"dummy",display:"2",displays:[{id:"2",w:1440,h:900}],ice:[]};
  const look = {t:"look",display:"2",link:"direct",w:2880,h:1800};
  recv(ok); recv(look);
  const press = { k:"press", code:"KeyW", down:true } as const;
  client.sendInput(press);
  expect(direct).toEqual([]);
  client.sendInput({k:"move",dx:.25,dy:0});
  client.sendInput({k:"click",b:"left"});
  expect(direct.splice(0)).toEqual([{k:"move",dx:.25,dy:0},{k:"click",b:"left"}]);
  recv({...ok,press:true,can:["point"]});
  expect(client.snapshot().quality).toBe("auto");
  recv({...look,epoch:3,local:true});
  client.sendInput({k:"move",dx:.6,dy:0});
  client.sendInput({k:"click",b:"left"});
  client.sendInput({k:"key",key:"Tab"});
  client.sendInput({k:"text",s:"字"});
  expect(moves).toEqual([{k:"point",seq:1,epoch:3,x:1439/1440,y:.5,after:0}]);
  expect(direct).toMatchObject([{k:"click",x:1439/1440,seq:2},{k:"key"},{k:"text"}]);
  recv({...look,link:"relay",epoch:3,local:true});
  client.sendInput(press);
  expect(relay.at(-1)).toEqual({t:"input",e:{k:"press",code:"KeyW",down:true}});
  Object.assign(document,{hidden:true});
  client.sendInput({...press,down:false});
  expect(relay.at(-1)).toEqual({t:"input",e:{k:"press",code:"KeyW",down:false}});
  Object.assign(document,{hidden:false});
  client.sendInput({k:"to",x:.2,y:.4});
  expect(relay.at(-1)).toMatchObject({t:"input",e:{k:"point",x:.2,y:.4,seq:3,epoch:3,after:2}});
  recv(ok);
});

it("编号逐次递增，乱序按编号返回，超时与断线清空等待", async()=>{
 vi.useFakeTimers();
 try{
 vi.stubGlobal("window",{addEventListener:vi.fn(),setTimeout});
 vi.stubGlobal("location",{hash:""});vi.stubGlobal("document",{addEventListener:vi.fn()});
 const client=new RemoteClient({onState(){},onStream(){},onJpeg(){}});
 const sent:number[]=[];
 Object.assign(client,{snap:{...client.snapshot(),phase:"live"},connected:()=>true,sendJson:(m:{n:number})=>sent.push(m.n)});
 const a=client.call("desk.open",{}),b=client.call("desk.thread",{id:"a"});
 expect(sent).toEqual([1,2]);
 client["handleMacMsg"]({t:"back",n:2,ok:true,data:{items:[]}});
 client["handleMacMsg"]({t:"back",n:1,ok:false,error:"e"});
 await expect(a).rejects.toThrow("e");
 expect(await b).toEqual({items:[]});
 const slow=client.call("tray.list",{});
 vi.advanceTimersByTime(15001);
 await expect(slow).rejects.toThrow();
 const pending=Promise.allSettled([client.call("power.state",{}),client.call("clip.now",{})]);
 client["closeSocket"]();
 expect((await pending).map(p=>p.status)).toEqual(["rejected","rejected"]);
 expect(vi.getTimerCount()).toBe(0)
 }finally{vi.useRealTimers()}
});

it("画面一直没变不催电脑重开；头一张等不来才催；断了 15 秒重连，流畅和老电脑还是 9 秒", () => {
  vi.useFakeTimers();
  try {
    vi.stubGlobal("localStorage", storage()); vi.stubGlobal("sessionStorage", storage());
    vi.stubGlobal("location", { hash: "", pathname: "/", search: "" });
    vi.stubGlobal("document", { addEventListener: vi.fn(), hidden: false });
    vi.stubGlobal("window", { addEventListener: vi.fn(), setTimeout, clearTimeout, setInterval, clearInterval });
    vi.stubGlobal("WebSocket", { OPEN: 1 });
    const run = (can: string[], quality: string, pictures: number, heard: number, secs: number) => {
      const client = new RemoteClient({ onState: () => {}, onStream: () => {}, onJpeg: () => {} }), sent: { t: string }[] = [];
      let cut = 0;
      const inner = client as unknown as { startPing(): void; requestRelay(): void; clearAllTimers(): void; lastMessage: number; lastPicture: number; awaiting: boolean };
      Object.assign(client, { snap: { ...client.snapshot(), phase: "live", can, quality, link: "relay" }, ws: { readyState: 1 }, handshaked: true, sendJson: (m: { t: string }) => { sent.push(m); return true; }, retryConnection: () => { cut ||= Date.now(); inner.clearAllTimers(); } });
      const from = Date.now();
      inner.startPing(); inner.requestRelay();
      for (let s = 1; s <= secs && !cut; s++) {
        if (s <= heard) inner.lastMessage = Date.now();
        if (s <= pictures) { inner.lastPicture = Date.now(); inner.awaiting = false; }
        vi.advanceTimersByTime(1000);
      }
      inner.clearAllTimers();
      return { looks: sent.filter(m => m.t === "look").length, cut: cut && (cut - from) / 1000 };
    };
    const now = ["desk", "point", "crisp"], old = ["desk", "point"];
    expect(run(now, "auto", 1, 60, 30)).toEqual({ looks: 0, cut: 0 });
    expect(run(now, "auto", 0, 60, 10).looks).toBe(1);
    expect(run(old, "auto", 1, 60, 10).looks).toBe(1);
    expect(run(now, "auto", 1, 0, 60).cut).toBe(18);
    expect(run(now, "smooth", 1, 0, 60).cut).toBe(12);
    expect(run(old, "auto", 1, 0, 60).cut).toBe(12);
  } finally { vi.useRealTimers(); }
});

/** 连上了的客户端，WebSocket 换成记账的，直连换成假的。 */
function joined() {
  vi.stubGlobal("localStorage", storage()); vi.stubGlobal("sessionStorage", storage());
  vi.stubGlobal("location", { hash: "", pathname: "/", search: "" });
  vi.stubGlobal("document", { addEventListener: vi.fn(), hidden: false });
  const page: Record<string, () => void> = {};
  vi.stubGlobal("window", { addEventListener: (n: string, f: () => void) => { page[n] = f; }, setTimeout, clearTimeout, setInterval, clearInterval });
  class Peer {
    connectionState = "new"; iceConnectionState = "new"; localDescription = { type: "answer", sdp: "" };
    ontrack?: (e: unknown) => void; ondatachannel?: (e: unknown) => void; onconnectionstatechange?: () => void;
    lane = { onmessage: undefined as undefined | ((e: { data: string }) => void), label: "input", readyState: "open", sent: [] as string[], send(s: string) { this.sent.push(s); }, close() {} };
    closed = false;
    constructor() { peers.push(this); }
    async setRemoteDescription() {} async createAnswer() { return {}; } async setLocalDescription() {} async addIceCandidate() {}
    close() { this.closed = true; }
    turn(s: string) { this.connectionState = this.iceConnectionState = s; this.onconnectionstatechange?.(); }
    up() { this.ontrack?.({ receiver: {}, track: {}, streams: [{}] }); this.ondatachannel?.({ channel: this.lane }); this.turn("connected"); shown.at(-1)?.(); }
  }
  const peers: Peer[] = [], shown: (() => void)[] = [], sent: { t: string; [k: string]: unknown }[] = [], jpegs: Uint8Array[] = [];
  let swaps = 0;
  vi.stubGlobal("RTCPeerConnection", Peer); vi.stubGlobal("RTCSessionDescription", class {});
  const client = new RemoteClient({ onState() {}, onSwap: () => swaps++, onStream: (_s, ready) => { if (ready) shown.push(ready); }, onJpeg: (j, ack, displayed) => { jpegs.push(j); displayed(); ack(); } });
  Object.assign(client, { snap: { ...client.snapshot(), phase: "live" }, sendJson: (m: { t: string }) => { sent.push(m); return true; } });
  const recv = (m: unknown) => (client as unknown as { handleMacMsg(m: unknown): void }).handleMacMsg(m);
  const look = (link: string) => recv({ t: "look", display: "1", w: 100, h: 100, link });
  const offer = async () => { recv({ t: "rtc", sdp: { type: "offer", sdp: "v=0" } }); await Promise.resolve(); await Promise.resolve(); };
  return { client, peers, shown, sent, jpegs, page, look, offer, recv, swaps: () => swaps, relays: () => sent.filter(m => m.t === "relay").length };
}

it("外屏拔掉后等新图画出来，旧图和解码确认都不能放行输入", () => {
  const p = joined(), ws = {} as WebSocket, shown: (() => void)[] = [];
  const display = (id: string) => ({ id, name: id, w: 100, h: 100 });
  const look = (id: string, epoch: number) => p.recv({ t:"look", display:id, w:100, h:100, epoch, order:epoch, link:"relay" });
  const c = p.client as unknown as { picture(ws: WebSocket, n: number, data: Uint8Array): void; cb: { onJpeg: (bytes: Uint8Array, ack: () => void, displayed: () => void) => void } };
  c.cb.onJpeg = (_: Uint8Array, ack: () => void, ready: () => void) => { shown.push(ready); ack(); };
  Object.assign(p.client, { ws, point:true, snap:{ ...p.client.snapshot(), display:"1", displays:[display("1"),display("2")], can:["keys","point"] } });
  look("1", 1);
  Object.assign(p.client, { jpegSeq: 1 });
  c.picture(ws, 1, new Uint8Array());
  p.recv({ t:"displays", list:[display("2")], display:"2" });
  expect(p.client.snapshot()).toMatchObject({ link:null, changingDisplay:true });
  look("2", 2);
  expect(p.client.snapshot().changingDisplay).toBe(true);
  const seq = p.client as unknown as { jpegSeq: number };
  c.picture(ws, ++seq.jpegSeq, new Uint8Array());
  expect(p.sent.at(-1)).toEqual({t:"ack", n:2});
  shown[0]?.();
  for (const input of [{k:"click",b:"left"}, {k:"down",b:"left"}, {k:"move",dx:.1,dy:0}, {k:"text",s:"x"}, {k:"key",key:"Tab"}, {k:"raw",code:"ShiftLeft",down:true}] as const) p.client.sendInput(input);
  expect(p.sent.filter(m => m.t === "input")).toHaveLength(0);
  expect(p.swaps()).toBe(1);
  shown[1]!();
  expect(p.client.snapshot().changingDisplay).toBe(false);
  p.client.sendInput({k:"text",s:"x"});
  expect(p.sent.at(-1)).toMatchObject({t:"input",epoch:2,id:1});
});

it("直连抖一下不换路；抖久了中转顶着，那条不拆，好了见到画面再切回来", async () => {
  vi.useFakeTimers();
  try {
    const p = joined();
    await p.offer(); p.peers[0]!.up(); p.look("direct");
    p.peers[0]!.turn("disconnected");
    const before = p.peers[0]!.lane.sent.length;
    p.client.sendInput({ k: "click", b: "left" });
    expect(p.peers[0]!.lane.sent.length).toBe(before);
    expect(p.sent.at(-1)!.t).toBe("input");
    vi.advanceTimersByTime(200);
    p.peers[0]!.turn("connected");
    vi.advanceTimersByTime(1000);
    expect([p.relays(), p.client.snapshot().link]).toEqual([0, "direct"]);
    p.peers[0]!.turn("disconnected");
    vi.advanceTimersByTime(400);
    expect(p.relays()).toBe(1);
    p.look("relay");
    expect(p.peers[0]!.closed).toBe(false);
    p.peers[0]!.turn("connected");
    p.shown.at(-1)!();
    expect(p.peers[0]!.lane.sent.at(-1)).toBe("shoal:frame-ready");
    p.look("direct");
    expect([p.client.snapshot().link, p.peers.length]).toEqual(["direct", 1]);
  } finally { vi.useRealTimers(); }
});

it("直连断死：走着中转时电脑重新发起，眼前的画面不停，新的一路出了画面再切", async () => {
  vi.useFakeTimers();
  try {
    const p = joined();
    await p.offer(); p.peers[0]!.up(); p.look("direct");
    p.peers[0]!.turn("failed");
    expect(p.relays()).toBe(1);
    p.look("relay");
    const swaps = p.swaps();
    await p.offer();
    expect([p.peers.length, p.peers[0]!.closed, p.swaps(), p.client.snapshot().link]).toEqual([2, true, swaps, "relay"]);
    vi.advanceTimersByTime(5000);
    expect(p.relays()).toBe(1);
    p.client.sendInput({ k: "click", b: "left" });
    expect(p.sent.at(-1)!.t).toBe("input");
    p.peers[1]!.up();
    expect(p.peers[1]!.lane.sent).toContain("shoal:frame-ready");
    p.look("direct");
    expect(p.client.snapshot().link).toBe("direct");
  } finally { vi.useRealTimers(); }
});

it("小块拼得回整张，新的一张来了旧的不要；换了网络催一声", () => {
  const p = joined();
  const piece = (n: number, at: number, size: number, ...b: number[]) => {
    const u = new Uint8Array(12 + b.length), v = new DataView(u.buffer);
    v.setUint32(0, n); v.setUint32(4, at); v.setUint32(8, size); u.set(b, 12);
    (p.client as unknown as { piece(ws: unknown, b: Uint8Array): void }).piece((p.client as unknown as { ws: unknown }).ws, u);
  };
  p.look("relay");
  piece(1, 0, 4, 1, 2);
  expect(p.sent.at(-1)).toEqual({ t: "got", n: 1, at: 2 });
  piece(2, 0, 3, 7, 8); piece(1, 2, 4, 3, 4);
  expect(p.jpegs).toEqual([]);
  piece(2, 2, 3, 9);
  expect(p.jpegs).toEqual([new Uint8Array([7, 8, 9])]);
  expect(p.sent.at(-1)).toEqual({ t: "ack", n: 2 });
  p.page.online!();
  expect(p.sent.at(-1)).toEqual({ t: "retry" });
});

it("不等 ICE：静止、抖一秒不误切，没回音 1.5 秒内改走中转，未确认的输入只补一次", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "setTimeout", "clearTimeout", "performance"] });
  try {
    const p = joined();
    await p.offer();
    const pc = p.peers[0]!;
    pc.up(); p.look("direct");
    const hear = (data: string) => pc.lane.onmessage?.({ data });
    hear("shoal:pulse");
    for (let i = 0; i < 4; i++) {
      vi.advanceTimersByTime(1000);
      expect(p.relays()).toBe(0);
      hear(pc.lane.sent.at(-1)!);
    }
    p.client.sendInput({ k: "click", b: "left" });
    hear("shoal:ack:1");
    p.client.sendInput({ k: "text", s: "a" });
    vi.advanceTimersByTime(1500);
    expect(p.relays()).toBe(1);
    expect(pc.closed).toBe(false);
    p.look("relay");
    vi.advanceTimersByTime(1500);
    expect(p.sent.filter(m => m.t === "input").map(m => m.id)).toEqual([2]);
  } finally { vi.useRealTimers(); }
});

it("短断时中转按下，恢复直连松开，共用一串编号", async () => {
  vi.useFakeTimers();
  try {
    const p = joined();
    await p.offer();
    const pc = p.peers[0]!;
    pc.up();
    p.recv({ t:"look", display:"1", w:100, h:100, link:"direct", order:7 });
    pc.lane.onmessage?.({data:"shoal:pulse"});
    pc.turn("disconnected");
    p.client.sendInput({k:"text",s:"a"});
    pc.turn("connected");
    p.client.sendInput({k:"text",s:"b"});
    expect(p.sent.at(-1)).toMatchObject({t:"input",id:1,epoch:7});
    expect(JSON.parse(pc.lane.sent.at(-1)!)).toMatchObject({id:2,epoch:7});
    p.recv({t:"applied",id:2,epoch:7});
    vi.advanceTimersByTime(1800);
    expect(p.sent.filter(m=>m.t==="input")).toHaveLength(1);
  } finally { vi.useRealTimers(); }
});

it("切屏结束旧轮次，关掉直连也不补送文字", async () => {
  vi.useFakeTimers();
  try {
    const p = joined();
    await p.offer();
    const pc = p.peers[0]!;
    pc.up(); p.look("direct");
    pc.lane.onmessage?.({data:"shoal:pulse"});
    p.client.sendInput({k:"text",s:"a"});
    p.client.selectDisplay("2");
    pc.turn("failed");
    vi.advanceTimersByTime(3000);
    expect(p.sent.filter(m=>m.t==="input")).toEqual([]);
  } finally { vi.useRealTimers(); }
});

it("直连恢复即丢弃半张中转图，晚到整图也不改路", () => {
  const p = joined();
  const client = p.client as unknown as { piece(ws: unknown,b: Uint8Array):void; ws: unknown };
  const part = (at:number,size:number) => client.piece(client.ws,new Uint8Array([0,0,0,1,0,0,0,at,0,0,0,size,9]));
  p.look("relay"); part(0,2); p.look("direct"); part(1,2); part(0,1);
  expect(p.client.snapshot().link).toBe("direct");
  p.look("relay"); part(1,2);
  expect(p.jpegs).toEqual([]);
});

it("1000 组随机延迟、断路和换屏，交给助手的操作恰好是本轮有序前缀", async () => {
  const { Remote } = await import("../../hub/src/remote/remote");
  vi.useFakeTimers();
  let seed = 1227;
  const random = (n:number) => (seed = (Math.imul(seed,1664525) + 1013904223) >>> 0) % n;
  try {
    const p = joined();
    type Action = Extract<import("../../product/phone").FromPhone,{t:"input"}>;
    let epoch = 0, direct = true, mouse = false, expected:string[] = [], actual:string[] = [];
    const r = Object.assign(Object.create(Remote.prototype), {
      conn:{send:(msg:unknown)=>setTimeout(()=>p.recv(msg), random(501))}, s:{stage:"live",perms:{input:true},phone:{link:"direct"}},
      pressed:new Set(), keysEnabled:true, eyes:true, helper:{}, now:Date.now,
      delivered:new WeakMap(), times:[], touch:()=>{},
      write:(e:{k:string})=>{
        if (e.k==="release") { mouse=false; return; }
        if (e.k==="down" || e.k==="up") mouse=e.k==="down";
        actual.push(JSON.stringify(e));
      }
    });
    // 两条可靠通道各自有序。断掉的直连会丢掉整段在途数据，信令重连则重开一轮。
    let generation=0, free=[0,0];
    function post(path:number, m:Action) {
      if (m.t!=="input") return;
      const at=free[path]=Math.max(free[path], Date.now()+random(501)), sent=generation;
      setTimeout(()=>{
        if (path===0 && sent!==generation) return;
        r.action(m.e,m.id,m.epoch);
      }, at-Date.now());
    }
    Object.assign(p.client,{

      sendJson:(m:Action)=>post(1,m),armRelayFallback:()=>{},
      snap:{...p.client.snapshot(),phase:"live",can:["keys"]}
    });
    function look() {
      p.recv({t:"look",display:String(epoch),w:100,h:100,link:direct?"direct":"relay",order:epoch});
    }
    function change() {
      p.client.selectDisplay(String(++epoch));
      r.release(); r.epoch=epoch; r.times=[];
      generation++; free[0]=0;
      expected=[]; actual=[];
      Object.assign(p.client, { dc:{readyState:"open",send:(s:string)=>post(0,JSON.parse(s)),close(){}}, frameReady:true });
      look();
      if (!direct) (p.client as unknown as { picture(ws: null,n: number,bytes: Uint8Array): void }).picture(null,1,new Uint8Array());
    }
    for (let i=0;i<1000;i++) {
      change();
      for (const e of [
        {k:"raw",code:"ShiftLeft",down:true},{k:"down",b:"left"},{k:"text",s:String(epoch)},
        {k:"key",key:"Enter"},{k:"click",b:"left"},{k:"scroll",dx:1,dy:2},
        {k:"up",b:"left"},{k:"raw",code:"ShiftLeft",down:false}
      ] as const) {
        if (!random(4)) { direct=!direct; look(); }
        if (direct && !random(5)) { generation++; free[0]=0; direct=false; look(); }
        expected.push(JSON.stringify(e));
        p.client.sendInput(e);
        vi.advanceTimersByTime(random(130));
      }
      if (random(2)) {
        expect(actual).toEqual(expected.slice(0,actual.length));
        change();
        const e={k:"text" as const,s:String(epoch)};
        expected.push(JSON.stringify(e)); p.client.sendInput(e);
      }
      vi.advanceTimersByTime(1300);
      expect(actual).toEqual(expected);
      expect(r.pressed.size).toBe(0);
      expect(mouse).toBe(false);
    }
  } finally { vi.useRealTimers(); }
}, 60000);

it("连续批准 20 条，等名单、迟到的回执不触发补发、并发对话不串单",()=>{
  vi.useFakeTimers();
  try {
    vi.stubGlobal("localStorage",storage());vi.stubGlobal("sessionStorage",storage());
    vi.stubGlobal("location",{hash:""});vi.stubGlobal("document",{addEventListener:vi.fn()});vi.stubGlobal("window",{addEventListener:vi.fn()});
    const client=new RemoteClient({onState:()=>{},onStream:()=>{},onJpeg:()=>{}});
    const got:string[]=[], rows=(i:number)=>({id:"a"+i,talk:i<20?"one":"two",who:"Codex",title:"a".repeat(60)+i,detail:"echo local sample\n".repeat(100)});
    const other=rows(20);
    const list=(...asks:ReturnType<typeof rows>[])=>(client as unknown as {handleMacMsg(m:unknown):void}).handleMacMsg({t:"asks",list:asks});
    Object.assign(client,{snap:{...client.snapshot(),phase:"live"},connected:()=>true,sendJson:({id}:{id:string})=>{
      setTimeout(()=>{got.push(id);setTimeout(()=>list(other),300)},id==="a9"?1600:300);
      return true;
    }});
    for(let i=0;i<20;i++){
      const a=rows(i);
      list(a,other);expect(client.answerAsk(a.id,true)).toBe(true);
      vi.advanceTimersByTime(200);list(other,a);
      expect(client.snapshot().asks).toContainEqual(a);
      if(i===9)vi.advanceTimersByTime(1300);
      vi.advanceTimersByTime(600);
      expect(client.snapshot().asks).toEqual([other]);
      expect(got).toEqual(Array.from({length:i+1},(_,j)=>rows(j).id));
      vi.advanceTimersByTime(i===9?2900:4200);
    }
  }finally{vi.useRealTimers()}
});

it("允许和拒绝可互改，切后台恢复后只发最后一次点击，不补发",()=>{
  vi.useFakeTimers();
  try {
    const {client,page,recv,sent}=joined();
    Object.assign(client,{connected:()=>true,psk:new Uint8Array(32),stopped:false,ws:{},
      startPing:vi.fn(),armRelayFallback:vi.fn(),armDeadline:vi.fn()});
    const list=[{id:"a",talk:"one",title:"build",who:"Codex"}];
    recv({t:"asks",list});
    const first=client.answerAsk("a",true);
    page.pagehide!();
    expect(client.snapshot().asks).toEqual([]);
    vi.advanceTimersByTime(300);
    page.pageshow!();
    recv({t:"asks",list});
    vi.advanceTimersByTime(400);
    const second=client.answerAsk("a",false);
    vi.advanceTimersByTime(1000);
    const last=client.answerAsk("a",true);
    vi.advanceTimersByTime(1700);
    expect(sent.filter(m=>m.t==="answer").map(m=>m.ok)).toEqual([true,false,true]);
    expect([first,second,last]).toEqual([true,true,true]);
    expect(client.answerAsk("a",true)).toBe(false);
  }finally{vi.useRealTimers()}
});

it("同一条的发送记录跨页面保留，电脑撤回后清除，入队失败可马上重选",()=>{
  const {client,page,recv}=joined();
  const list=[{id:"a",talk:"one",title:"build",who:"Codex"}];
  const sendJson=vi.fn(()=>true);
  Object.assign(client,{connected:()=>true,psk:new Uint8Array(32),stopped:false,ws:{},sendJson,
    startPing:vi.fn(),armRelayFallback:vi.fn(),armDeadline:vi.fn()});
  recv({t:"asks",list});
  expect(client.answerAsk("a",false)).toBe(true);
  const state=client.answerState("a");
  page.pagehide!();
  expect(client.answerState("a")).toBe(state);
  page.pageshow!();
  recv({t:"asks",list});
  expect(client.answerState("a")).toMatchObject({ok:false,until:0});
  sendJson.mockReturnValueOnce(false);
  expect(client.answerAsk("a",true)).toBe(false);
  expect(client.answerState("a")?.until).toBe(0);
  expect(client.answerAsk("a",true)).toBe(true);
  recv({t:"asks",list:[]});
  expect(client.answerState("a")).toBeUndefined();
});

it.each(["回前台","等满三秒","别处先答"])("保存中不能改选，失败后才能重选：%s",mode=>{
  vi.useFakeTimers();
  try {
    const {client,page,recv,sent}=joined();
    Object.assign(client,{connected:()=>true,psk:new Uint8Array(32),stopped:false,ws:{},
      startPing:vi.fn(),armRelayFallback:vi.fn(),armDeadline:vi.fn()});
    const ask={id:"a",talk:"one",title:"build",who:"Codex",area:"Weather"};
    recv({t:"asks",list:[ask]});
    if(mode!=="别处先答")expect(client.answerAsk("a",true,undefined,"always")).toBe(true);
    if(mode==="回前台"){page.pagehide!();vi.advanceTimersByTime(300);page.pageshow!()}
    recv({t:"asks",list:[{...ask,busy:true}]});
    vi.advanceTimersByTime(3200);
    expect(client.answerAsk("a",false)).toBe(false);
    expect(client.answerAsk("a",true)).toBe(false);
    expect(sent.filter(m=>m.t==="answer").map(m=>m.keep)).toEqual(mode==="别处先答"?[]:["always"]);
    recv({t:"asks",list:[ask]});
    recv({t:"asks",list:[ask]});
    expect(client.answerState("a")).toMatchObject({saving:"failed"});
    expect(client.answerAsk("a",false)).toBe(true);
    recv({t:"asks",list:[]});
    expect(client.answerState("a")).toBeUndefined();
  }finally{vi.useRealTimers()}
});
