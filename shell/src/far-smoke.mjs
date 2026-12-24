// 先用 node 构建到 dist/far，再用临时 SHARK_HOME 和 userData 跑里面的 smoke.cjs。
import { build } from "esbuild";
import { readFile, copyFile, mkdir } from "node:fs/promises";
const out = "dist/far";
await mkdir(out, { recursive: true });
const node = { bundle: true, platform: "node", format: "cjs", external: ["electron"], target: "node22" };
await build({ ...node, entryPoints: ["shell/src/far-pre.ts", "shell/src/preload.ts", "shell/src/main.ts"], outdir: out, outExtension: { ".js": ".cjs" } });
await copyFile("phone/src/index.html", out + "/index.html");
await build({ entryPoints: ["phone/src/main.ts"], bundle: true, loader: { ".png": "dataurl", ".svg": "dataurl" }, outfile: out + "/phone.js" });
await build({ entryPoints: ["phone/src/style.css"], bundle: true, outfile: out + "/phone.css" });
// 假网关没有导出。截取它原来的函数，只改为批准时下发已有的测试钥匙，并检查握手来源。
const source = await readFile("phone/test/run.mjs", "utf8");
const fake = source.slice(source.indexOf("const FRAME_JSON"), source.indexOf("async function saveShot"))
  .replace(/const rootDir =[\s\S]*?async function createFakeGateway/, 'const phoneDist = __dirname, captureDir = __dirname, shotsDir = __dirname; async function createFakeGateway')
  .replace('state.approved = true;\n      startSessionForPhone(false);', 'state.approved = true; startSessionForPhone(true);')
  .replace('keep: state.keep', 'keep: state.keep, near: locator')
  .replaceAll('helloBody = opened.body;', 'helloBody = opened.body; check(helloBody.kind === "mac", "kind");')
  .replace('server.on("upgrade", (req, socket, head) => {', 'server.on("upgrade", (req, socket, head) => { if (req.headers.origin !== "http://" + req.headers.host || !targets.includes(req.headers.host)) { wrong++; socket.destroy(); return; } if (req.headers.host===targets[4]) return wss.handleUpgrade(req,socket,head,impostor);');
await build({ ...node, outfile: out + "/smoke.cjs", stdin: { resolveDir: process.cwd(), contents: `
import { app, BrowserWindow } from "electron";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { WebSocketServer, WebSocket } from "ws";
import { b64, Channel, ephemeral, newSecret, openHello, sealHello, text, utf8 } from "./shared/secure";
import { registerFar, setupFar } from "./shell/src/far";
import { Wake } from "./shell/src/power";
${fake}
const home = process.env.SHARK_HOME;
if (!home || !home.includes("far-test-")) throw Error("temporary home required");
app.setPath("userData", home + "/userData");
app.on("window-all-closed", () => {});
app.setActivationPolicy("prohibited");
registerFar();
const host = "192.168.1.9:53291", base = "http://" + host;
const locator = "a".repeat(32);
const targets = [host, "192.168.1.10:53292", "192.168.1.10:53293", "192.168.1.10:53294", "192.168.1.10:53295"];
let fakeFrames = 0;
function impostor(ws) {
  ws.on("message", data => {
    fakeFrames++;
    const msg = JSON.parse(data.toString());
    const wrongKey = new Uint8Array(32).fill(5);
    check(msg.d && !openHello(wrongKey,"phone",msg) && !data.toString().includes(gw.state.keep.key), "sealed hello");
    ws.send(JSON.stringify({no:"forgotten"}));
  });
}
const attempts = [], jobs = new Map();
const dns = (args, line) => {
  const op=args.find(a=>["-B","-L","-G"].includes(a));
  jobs.set(op,line);
  return () => jobs.delete(op);
};
function publish(port) {
  const ts="10:00:00.123 ";
  jobs.get("-B")(ts+"Add 2 8 local. _shoal._tcp. "+locator);
  jobs.get("-L")(ts+locator+"._shoal._tcp.local. can be reached at desk.local.:"+port+" (interface 8)");
  jobs.get("-L")("id="+locator+" v=1");
  jobs.get("-G")(ts+"Add 2 8 desk.local. 192.168.1.10 120");
}
let wrong = 0, upgrades = 0, phase = "setup", status = "", gw, far;
const check = (ok, label) => { if (!ok) throw Error(label); };
const timeout = setTimeout(() => fail("deadline"), 45000);
function fail(reason) {
  console.error("FAIL",phase,reason,status,"upgrades",upgrades,"wrong",wrong);
  app.exit(1);
}
const wait = async (label, test) => {
  phase = label; console.log("checking",label);
  for (let i = 0; i < 240; i++) { if (await test()) return; await new Promise(r => setTimeout(r, 40)); }
  throw Error("timeout");
};
const storage = {
  isEncryptionAvailable: () => true,
  encryptString: value => Buffer.from(value).reverse(),
  decryptString: data => Buffer.from(data).reverse().toString(),
};
const proxy = http.createServer((_req, res) => { wrong++; res.writeHead(403).end(); });
proxy.on("connect", (req, s, head) => {
  if (!targets.includes(req.url)) { wrong++; s.destroy(); return; }
  attempts.push(req.url);
  if (req.url === targets[3]) { s.destroy(); return; }
  upgrades++;
  const back=net.connect(gw.port,"127.0.0.1",()=>{
    s.write("HTTP/1.1 200 Connection Established\\r\\n\\r\\n");
    back.write(head); s.pipe(back).pipe(s);
  });
  s.on("error", () => back.destroy()); s.on("close", () => back.destroy());
  back.on("error", () => s.destroy());
});
proxy.on("upgrade", (_req, s) => { wrong++; s.destroy(); });
app.on("web-contents-created", (_,c) => {
  c.on("preload-error", () => { status="preload-error"; });
  c.on("did-fail-load", (_,code) => status="load-"+code);
  c.on("console-message", (d) => {
    if (/Content Security Policy/i.test(d.message)) status="CSP";
    else if (/Error|failed/i.test(d.message)) status="page-error-"+d.lineNumber;
  });
});
const only = () => BrowserWindow.getAllWindows()[0];
const js = expr => only().webContents.executeJavaScript(expr);
async function run() {
  await app.whenReady();
  await new Promise(ok => proxy.listen(0,"127.0.0.1",ok));
  app.on("session-created", s => {
    s.setProxy({mode:"fixed_servers", proxyRules:"127.0.0.1:"+proxy.address().port,proxyBypassRules:"<-loopback>"});
    s.webRequest.onCompleted(d => { if (/^(https?|wss?):/.test(d.url) && !targets.some(h=>d.url==="ws://"+h+"/p")) wrong++; });
  });
  gw = await createFakeGateway();
  let list = [], water = "tide";
  const wake = new Wake(m => {
    check(m.t==="wake" && m.macs.length===1, "wake");
    wake.reply({t:"woke", n:m.n, sent:1});
  });
  const setup = () => setupFar({ home, dir: __dirname, storage, dns, hidden:true, change:l=>{list=l;}, look:()=>({lang:water==="reef"?"en":"zh",water,night:water!=="reef"}), wake });
  far = setup();
  const link = base + "/#" + gw.state.pskB64;
  const {id} = await far.api.add(link);
  await wait("pair", () => list[0]?.stage==="asking");
  check(!only().isVisible() && await js('!window.shark && !window.shoalFar.secret && typeof RTCPeerConnection==="undefined"'), "isolation");
  gw.approve();
  await wait("remember", () => list[0]?.known && list[0]?.stage==="live");
  await far.api.add(link);
  check(list.length===1 && BrowserWindow.getAllWindows().length===1,"duplicate");
  await far.api.rename(id,"Desk");
  check(only().getTitle().startsWith("Desk"),"title");
  water = "reef"; far.look();
  await wait("look",()=>js('document.documentElement.dataset.hue==="reef" && document.documentElement.lang==="en" && document.documentElement.dataset.night==="false"'));
  // 不真的抢焦点、按快捷键、切全屏或发唤醒包。
  let keys=false, full=false;
  const win=only(), c=win.webContents;
  win.isFocused=()=>true;
  win.setFullScreen=value=>{full=value;};
  c.setIgnoreMenuShortcuts=value=>{keys=value;};
  await js('shoalFar.keys(true);shoalFar.full(true);shoalFar.nets([{name:"test", mac:"02:00:00:00:00:01",wired:true}])');
  await wait("keys and full",()=>keys && full && list[0].nets?.length===1);
  win.emit("blur");
  check(!keys && (await js("shoalFar.wake()")).sent===1, "blur and wake");
  let save = false;
  only().webContents.session.once("will-download", (e,item) => {
    e.preventDefault();
    save = item.getSaveDialogOptions().defaultPath === path.join(app.getPath("downloads"),"far-test.txt");
  });
  await js('var a=document.createElement("a");a.href=URL.createObjectURL(new Blob(["test"]));a.download="far-test.txt";a.click()');
  await wait("blob",()=>save);
  await js('fetch("https://blocked.invalid/test").catch(()=>{});new WebSocket("ws://blocked.invalid/p");window.open("https://blocked.invalid/");location.href="https://blocked.invalid/";void 0');
  await new Promise(r=>setTimeout(r,250));
  check(BrowserWindow.getAllWindows().length===1 && c.getURL()==="shoal-far://phone/index.html" && !wrong,"network");
  only().close();
  await wait("close",()=>!only());
  far.dispose();
  check(!jobs.size,"dns exit");
  far = setup();
  publish(53292);
  check(list[0].near,"near");
  await far.api.open(id);
  await wait("reopen",()=>gw.state.deviceHellos.length===1 && list[0]?.stage==="live");
  check(attempts.at(-1)===targets[1],"near first");
  publish(53293);
  gw.dropPhone();
  await wait("new port",()=>attempts.at(-1)===targets[2] && list[0].stage==="live");
  publish(53294);
  gw.dropPhone();
  await wait("fallback",()=>attempts.at(-2)===targets[3] && attempts.at(-1)===host && list[0].stage==="live");
  publish(53295);
  gw.dropPhone();
  await wait("false forgotten",()=>fakeFrames===1 && attempts.at(-1)===host && list[0].known && list[0].stage==="live");
  jobs.get("-B")("10:00:00.123 Rmv 0 8 local. _shoal._tcp. "+locator);
  check(!list[0].near,"removed");
  gw.state.forgetDevice=true;
  far.close();
  await wait("stop",()=>!only());
  await far.api.open(id);
  await wait("forgotten",()=>!list[0]?.known && list[0]?.stage==="lost");
  await wait("forgotten prompt",()=>js('!!document.getElementById("status-title")?.textContent'));
  check(!wrong && fakeFrames===1 && upgrades===7 && gw.state.forgottenReplyCount===1,"unexpected requests");
  await far.api.forget(id);
  check(!only() && !list.length && !jobs.size,"cleanup");
  await gw.close();
  proxy.close();
  clearTimeout(timeout);
  console.log("PASS LAN pair, remember, near, new port, fallback, impostor, look, keys, full, mock wake, blob, new store, reconnect, forgotten, isolation, cleanup. WebSockets",upgrades,"other requests",wrong);
  app.exit(0);
}
run().catch(err => fail(/^[a-z -]+$/.test(err.message) ? err.message : err.name));
` } });
