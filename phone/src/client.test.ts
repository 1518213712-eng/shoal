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
  client.sendInput({k:"move",dx:.25,dy:0});
  client.sendInput({k:"click",b:"left"});
  expect(direct.splice(0)).toEqual([{k:"move",dx:.25,dy:0},{k:"click",b:"left"}]);
  recv({...ok,can:["point"]});
  expect(client.snapshot().quality).toBe("auto");
  recv({...look,epoch:3,local:true});
  client.sendInput({k:"move",dx:.6,dy:0});
  client.sendInput({k:"click",b:"left"});
  client.sendInput({k:"key",key:"Tab"});
  client.sendInput({k:"text",s:"字"});
  expect(moves).toEqual([{k:"point",seq:1,epoch:3,x:1439/1440,y:.5,after:0}]);
  expect(direct).toMatchObject([{k:"click",x:1439/1440,seq:2},{k:"key"},{k:"text"}]);
  recv({...look,link:"relay",epoch:3,local:true});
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
      Object.assign(client, { snap: { ...client.snapshot(), phase: "live", can, quality, link: "relay" }, ws: { readyState: 1 }, handshaked: true, sendJson: (m: { t: string }) => sent.push(m), retryConnection: () => { cut ||= Date.now(); inner.clearAllTimers(); } });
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
