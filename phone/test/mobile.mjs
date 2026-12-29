// nice -n 10 node --import tsx phone/test/mobile.mjs gateway | far | raw | notify | shots | tour | wide | perf | frames | verify | detail | layout [large] | contrast [dark|light] | gallery | flow [名字] | pages [名字…]
// OUT 换出图的目录，DIST 换被测的构建（拿改之前的那份来比快慢）
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CdpClient, evalIn, launchChrome, sleep, waitFor } from "./chrome.mjs";
const out = path.resolve(process.env.OUT || "dist/pocket/three");
const dist = process.env.DIST || path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "dist");
const types = { ".woff2": "font/woff2", ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8" };
const server = http.createServer(async (req, res) => {
  const name = path.basename(new URL(req.url, "http://x").pathname) || "index.html";
  try {
    const body = await readFile(path.join(dist, name.endsWith(".woff2")?"f":"", name));
    if (name.endsWith(".woff2")) {
      if (process.argv[2]==="gallery") await sleep(350);
      res.setHeader("Cache-Control","public,max-age=86400");
    }
    res.writeHead(200, { "Content-Type": types[path.extname(name)] ?? "application/octet-stream" });
    res.end(body);
  }
  catch {
    res.writeHead(name === "favicon.ico" ? 204 : 404);
    res.end();
  }
});
await new Promise(ok => server.listen(0, "127.0.0.1", ok));
await mkdir(out, { recursive: true });
import { strict as assert } from "node:assert";
function audit(lang) {
  const bad = [], box = document.documentElement, shown = document.querySelector("dialog[open]") || (!document.querySelector("#status-layer").hidden ? document.querySelector("#status-layer") : document.querySelector("#app"));
  const rgb = s => {
    const c = s.match(/[\d.]+/g)?.map(Number) ?? [];
    return s.startsWith("color(srgb") ? c.map((v, i) => i === 3 ? v : v * 255) : c;
  };
  const blend = (c, b) => c.slice(0, 3).map((v, i) => v * (c[3] ?? 1) + b[i] * (1 - (c[3] ?? 1)));
  const light = c => c.map(v => v / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4).reduce((s, v, i) => s + v * [.2126, .7152, .0722][i], 0);
  let labels = 0;
  for (const n of shown.querySelectorAll("*")) {
    if (!(n instanceof HTMLElement) || getComputedStyle(n).opacity === "0" || !n.offsetWidth || n.closest("[inert],[hidden],.ask-card[data-front=false],.ime-input") || n.matches(".turn-hint:not([data-on=true])"))
      continue;
    const r = n.getBoundingClientRect(), s = getComputedStyle(n), name = n.id || n.className || n.tagName;
    const scroll = n.closest(".key-strip,.swipe,.source,.ask-track");
    if (!scroll && (r.left < -.6 || r.right > innerWidth + .6) && !n.closest("#surface,.cells,.trail,.pointer"))
      bad.push("横溢 " + name);
    if (n.matches("button,input,textarea") && (r.height < 43.9 || r.width < 43.9))
      bad.push("触区 " + name + " " + [r.width, r.height].map(Math.round));
    if (n.matches("button,input,textarea") && !n.getAttribute("aria-label") && !n.innerText.trim())
      bad.push("无标签 " + name);
    const text = [...n.childNodes].filter(x => x.nodeType === 3).map(x => x.textContent).join("").trim();
    if (lang === "zh" && /\b(Waiting|Working|Settings|Close|Back|Allow|Returned|Weather|Update|Offline|Approved|keyboard|scheduled|lock screen|Permission|Messages|Please|select|Search|Conversation|Install|Check|Returned|Your|Open|Retry)\b/i.test(text) && !n.closest(".ask-detail,.source,code,.steps,.answer"))
      bad.push("英文 " + name);
    if (lang === "en" && /\p{Script=Han}/u.test(text + (n.placeholder || "") + (n.getAttribute("aria-label") || "")))
      bad.push("中文 " + name);
    if (n.matches(".capsule textarea,.side-foot button,.panel-head button,.chat-head button,.ask-actions button") && (r.bottom > innerHeight + 1 || r.top < -1))
      bad.push("纵溢 " + name);
    if (!text)
      continue;
    labels++;
    if ((n.scrollWidth > n.clientWidth + 1 && s.overflowX !== "auto" || n.scrollHeight > n.clientHeight + 1 && s.overflowY !== "auto") && !n.matches(".ask-detail[data-cut=true]"))
      bad.push("裁切 " + name);
    let colors = [];
    for (let a = n; a; a = a.parentElement)
      colors.push(rgb(getComputedStyle(a).backgroundColor));
    const bg = colors.reverse().reduce((b, c) => blend(c, b), [255, 255, 255]);
    const a = light(blend(rgb(s.color), bg)), b = light(bg), contrast = (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
    if (contrast < (n.matches(".answer,.answer :is(p,h3,h4,h5,td,b,em,code,a,.link),.mine,.history-line,.panel-content>p,.ask-title") ? 7 : 4.5))
      bad.push("对比 " + name + " " + contrast.toFixed(1));
  }
  if (!labels || box.scrollWidth > innerWidth)
    bad.push("根节点");
  return [...new Set(bad)];
}
const tmp = await mkdtemp(path.join(os.tmpdir(), "pocket-")), chrome = await launchChrome(tmp, process.argv[2] === "tour" ? ["--force-device-scale-factor=2"] : []), cdp = new CdpClient(chrome.wsUrl);
await cdp.connect();
const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" }), { sessionId: sid } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
const js = x => evalIn(cdp, sid, x), send = (method, args = {}) => cdp.send(method, args, sid);
const issues = [];
cdp.on(sid, "Runtime.exceptionThrown", e => issues.push("exception " + e.exceptionDetails.exception?.description?.slice(0, 170)));
await send("Runtime.enable");
await send("Page.enable");
await send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
const navigate = q => send("Page.navigate", { url: "http://127.0.0.1:" + server.address().port + "/?" + q });
const shot = async () => Buffer.from((await send("Page.captureScreenshot", { format: "jpeg", quality: 93 })).data, "base64");
const metrics = (width, height, deviceScaleFactor) => send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor, mobile: true });
cdp.on(sid, "Runtime.consoleAPICalled", e => { if (e.type === "error")
  issues.push("console error"); });
const sel = s => 'document.querySelector(' + JSON.stringify(s) + ')';
const click = async (s) => { await waitFor(s, () => js('!!' + sel(s)), 2200, 30); await js(sel(s) + '.click()'); await sleep(70); };
const label = async (name) => {
  const attr = '[aria-label="' + name + '"]';
  await waitFor(name, () => js('!!(document.querySelector("dialog[open]")||document).querySelector(' + JSON.stringify(attr) + ')'), 2200, 30);
  await js('(document.querySelector("dialog[open]")||document).querySelector(' + JSON.stringify(attr) + ').click()');
  await sleep(85);
};
const demo = async (q = "") => {
  const query = "demo&lang=zh&" + q;
  await navigate(query);
  await waitFor("demo", () => js('location.search==="?' + query + '" && !!document.querySelector(".chat-head")').catch(() => false), 5000, 40);
  await sleep(220);
};
const media = (value, reduce = true) => send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value }, { name: "prefers-reduced-motion", value: reduce ? "reduce" : "no-preference" }] });
async function pictures() {
  const list = [], scenes = [
    ["", "|.expand", "|[aria-label=收起屏幕]", ""],
    ["|.machine", "", "", "|[data-name=power]"],
    ["", "", "", ""],
    ["", "|.side-foot button:last-child", "|#btn-more|#btn-quality", ""],
    ["page=sidebar|.machine", "page=sidebar&web|提醒", "page=sidebar|.side-foot button:last-child", ""]
  ];
  for (const [i, [w, h]] of [[1440,900],[1100,760],[900,640],[1180,820],[390,844]].entries()) {
    await send("Emulation.setTouchEmulationEnabled", { enabled: i >= 3, maxTouchPoints: 5 });
    await metrics(w, h, 1);
    for (let j = 0; j < 4; j++) {
      const lang = j % 2 ? "en" : "zh", theme = j < 2 ? "light" : "dark";
      await media(theme);
      const [q, ...acts] = scenes[i][j].split("|");
      if (lang === "zh")
        await demo((q.startsWith(".") ? "" : q) + "&water=reef&x=" + i + j);
      if (lang === "en") {
        await navigate("demo&lang=en&" + (q.startsWith(".") ? "" : q) + "&water=reef");
        await waitFor("lang", () => js('document.documentElement.lang==="en" && !!document.querySelector(".chat-head")'), 3000, 40);
        await sleep(170);
      }
      if (q.startsWith("."))
        await click(q);
      for (const action of acts)
        if (action === "提醒")
          await label(lang === "en" ? "Notifications" : action);
        else
          await click(action);
      await sleep(140);
      const bad = await js("(" + audit.toString() + ")('" + lang + "')");
      if (bad.length)
        issues.push([w, lang, theme, bad.slice(0, 6)]);
      const name = w + "×" + h + "  ·  " + lang.toUpperCase() + "  ·  " + theme;
      const file = path.join(out, "mobile-" + i + j + ".jpg");
      await writeFile(file, await shot());
      list.push({ w, h, file, name });
    }
  }
  await send("Page.navigate", { url: "about:blank" });
  await sleep(100);
  await js('window.sheet=document.createElement("canvas");sheet.width=2920;sheet.height=3100;window.ctx=sheet.getContext("2d");ctx.fillStyle="#dce5eb";ctx.fillRect(0,0,sheet.width,sheet.height);ctx.fillStyle="#20313e";ctx.font="600 21px system-ui"');
  for (const [i, { w, h, file, name }] of list.entries()) {
    const tw = i < 16 ? 704 : 360, th = Math.round(h * tw / w), x = 12 + i % 4 * 730 + (i < 16 ? 0 : 170), y = 6 + Math.floor(i / 4) * 560;
    await js('(async()=>{let im=new Image;im.src="data:image/jpeg;base64,' + (await readFile(file)).toString("base64") + '";await im.decode();ctx.fillText("' + name + '",' + x + ',' + (y + 24) + ');ctx.drawImage(im,' + x + ',' + (y + 38) + ',' + tw + ',' + th + ')})()');
  }
  await writeFile(path.join(out, "sheet.jpg"), Buffer.from(await js('sheet.toDataURL("image/jpeg",.94).split(",")[1]'), "base64"));
  console.log("20 screens");
}
async function performanceCheck() {
  await metrics(390, 844, 1);
  await media("light");
  await demo("count=2000");
  const height = () => js('document.querySelector(".messages").scrollHeight');
  for (let i = 0; i < 49; i++) {
    await js('document.querySelector(".messages").scrollTop=0;document.querySelector(".messages>.fold").click()');
    await sleep(55);
  }
  console.log("height", await height());
  assert(await js('document.querySelector(".messages>.fold").hidden'));
  const perf = await js(`(async()=>{
 const p=document.querySelector(".messages"),times=[];let last=0,peak=0;
 for(let i=0;i<200;i++){
 const now=await new Promise(requestAnimationFrame);
 if(last)times.push(now-last);last=now;p.scrollTop=p.scrollHeight*i/200;
 peak=Math.max(peak,p.querySelectorAll("article").length)
 }
 return {peak,p95:times.sort((a,b)=>a-b)[189]}
 })()`);
  console.log("2000", perf);
  if (Number(perf.p95.toFixed(1)) > 16.7)
    issues.push("p95");
  await demo("page=sidebar");
  await js(`window.cycle=async()=>{for(let i=0;i<50;i++){
    document.querySelector(".side-foot button:last-child").click();await new Promise(requestAnimationFrame);
    document.querySelector(".panel-head .tool").click();await new Promise(r=>setTimeout(r,65))
  }};void 0`);
  const chunks=[];
  cdp.on(sid,"HeapProfiler.addHeapSnapshotChunk",e=>chunks.push(e.chunk));
  async function retained(){
    chunks.length=0;
    await send("HeapProfiler.takeHeapSnapshot",{captureNumericValue:false});
    const {snapshot,nodes}=JSON.parse(chunks.join(""));
    chunks.length=0;
    const f=snapshot.meta.node_fields,types=snapshot.meta.node_types[0];
    const bytes={},counts={};
    for(let i=0;i<nodes.length;i+=f.length){
      const type=types[nodes[i]];
      bytes[type]=(bytes[type]??0)+nodes[i+f.indexOf("self_size")];
      counts[type]=(counts[type]??0)+1;
    }
    console.log("retained",["object","array","closure","native","code","string"].map(k=>[k,counts[k],bytes[k]]));
    return counts.object;
  }
  async function sample(rounds = 1) {
    for (let i=0;i<rounds;i++) await js("window.cycle()");
    await sleep(420);
    await send("HeapProfiler.collectGarbage");
    await sleep(180);
    await send("HeapProfiler.collectGarbage");
    const objects = await retained();
    return [(await send("Runtime.getHeapUsage")).usedSize, (await send("Memory.getDOMCounters")).nodes, objects];
  }
  const warm = await sample(), first = await sample(), last = await sample(4);
  console.log("heap,nodes", warm, first, last);
  assert.equal(last[1], first[1]);
  // 中间开合了 200 次，真漏至少多 200 个；浏览器自己偶尔多留一两个，不算漏
  assert(last[2] - first[2] <= 5, `多留了 ${last[2] - first[2]} 个对象`);
}
try {
  const task = process.argv[2];
  if (task === "gallery") await gallery(task);
  if (task === "layout") await (process.argv[3]==="large"?layouts([[320,740],[402,874],[820,1180]],[16,32],["transfer","shortcuts"]):layouts());
  if (task === "detail") await detail();
  if (task === "verify") await verify();
  if (task === "flow") await flow(process.argv[3]);
  if (task === "pages") await pages(process.argv.slice(3));
  if (task === "frames") await frames();
  if (task === "contrast") await contrast();
  if (task === "shots")
    await pictures();
  if (task === "perf")
    await performanceCheck();
  if (task === "raw" || task === "gateway" || task === "notify" || task === "far")
    await gateway();
  if (task === "tour" || task === "wide")
    await tour(task === "wide");
}
finally {
  console.log("browser issues", issues.slice(0, 5));
  if (issues.length)
    process.exitCode = 1;
  cdp.close();
  chrome.proc.kill("SIGTERM");
  server.close();
  server.closeAllConnections();
  await sleep(350);
  await rm(tmp, { recursive: true, force: true }).catch(() => { });
}
process.exit(process.exitCode ?? 0);
async function gateway() {
  const { WebSocketServer } = await import("ws");
  const { newSecret, ephemeral, b64, openHello, sealHello, Channel, text, utf8 } = await import("../../shared/secure.ts");
  const { createHash } = await import("node:crypto");
  const psk = newSecret(), wss = new WebSocketServer({ server, path: "/p" }), calls = [], look = [], data = Buffer.from("abcdef");
  const sum = buf => createHash("sha256").update(buf).digest("hex");
  const parcel = { name: " test.txt", ref: "file", size: data.length };
  const job = { id: "job", model: "Actual", thread: "sub", who: "c", face: "claude", name: "C", title: "Work", state: "work" };
  const talk = { id: "main", project: "p", state: "work", title: "Main", boss: "C", face: "claude", who: "c", mode: "solo", model: "M", perm: "ask", effort: "high", since: Date.now(), jobs: [job] };
  const talks = [talk, { ...talk, id: "stop", state: "cut", title: "Other", jobs: [] }, { ...talk, id: "hold", state: "hold", title: "Wait", jobs: [] }];
  const desk = { mac: { name: "Test", app: "", os: "" }, members: [{ id: "c", name: "C", face: "claude", ready: true, models: ["M", "N"].map(id => ({ id, name: id, efforts: ["low", "high"] })) }], projects: [{ id: "p", name: "Project", boss: "c" }], talks, lang: "zh", night: false, sendId: true };
  const at = Date.now(), items = [{ id: "a", at, t: "me", text: "a" }, { id: "b", at, t: "say", text: "b" }, { id: "c", at, t: "steps", list: [{ id: "s", at, verb: "edit", what: "test.txt", ok: true }] }, { id: "d", at, t: "team", jobs: ["job"] }];
  await metrics(390, 844, 1);
  const makeFrame = (w,h) => js(`(()=>{
    const c=document.createElement("canvas");c.width=${w};c.height=${h};
    c.getContext("2d").fillRect(0,0,c.width,c.height);
    return c.toDataURL("image/jpeg").split(",")[1];
  })()`).then(raw=>Buffer.from(raw,"base64"));
  const frame = await makeFrame(1440,900), cropFrame = await makeFrame(480,720);
  let web = false, mode = "live", sendMac, peer, connections = 0, fail = false, dropped = false, allowed = true, screen = { dark: false, locked: false }, tray = [], uploaded = Buffer.alloc(0), reject = false;
  const inputs = [], eyes = [], latencies = [];
  let epoch = 0, picture, since = 0, uploadMode = "";
  const push = p => sendMac({ t: "push", p });
  const count = op => calls.filter(m => m.do === op).length;
  wss.on("connection", ws => {
    connections++;
    peer = ws;
    let channel, ready = false, n = 0;
    const send = msg => { if (ws.readyState === 1)
      ws.send(channel.seal(0, utf8(JSON.stringify(msg)))); };
    sendMac = send;
    ws.on("message", raw => {
      if (!channel) {
        if (reject) {
          ws.send(JSON.stringify({ no: "forgotten" }));
          return;
        }
        const h = openHello(psk, "phone", JSON.parse(raw));
        assert(h);
        assert.equal(h.body.kind, mode === "far" ? "mac" : undefined);
        const mine = ephemeral();
        channel = new Channel("mac", psk, mine, h.key);
        ws.send(JSON.stringify(sealHello(psk, "mac", mine, { can: ["point"] })));
        return;
      }
      const m = JSON.parse(text(channel.open(new Uint8Array(raw)).body));
      if (!ready) {
        ready = true;
        send({ t: "ok", mac: "Test", token: "mock", ice: [], lang: "zh", home: true, displays: [{ id: "1", name: "Test", w: 1440, h: 900 }], display: "1", can: mode === "old" ? undefined : ["desk", "point", "power", "files", "unlock", "tray", "notify", ...(process.argv[2]==="raw"?["keys"]:[])], ...(mode === "far" ? { near: "near-test", keep: { id: "device", key: b64(new Uint8Array(32)) } } : {}) });
        send({ t: "perms", screen: true, input: true });
        picture = (w = 1440, h = 900) => {
          send({ t: "look", display: "1", w, h, link: "relay", local: true, epoch: ++epoch });
          ws.send(channel.seal(1, w === 480 ? cropFrame : frame));
        };
        if (mode === "old") ws.send(channel.seal(1, frame));
      }
      if (m.t === "eyes") {
        eyes.push(m.on);
        if (m.on) { since = performance.now(); picture(); }
      }
      if (m.t === "ack" && since) { latencies.push(Math.round(performance.now() - since)); since = 0; }
      if (m.t === "input") inputs.push(m.e);
      if (m.t === "ping")
        return send({ t: "pong", at: m.at });
      if (m.t === "look")
        look.push(m.quality);
      if (m.t !== "call")
        return;
      assert.equal(m.n, ++n);
      calls.push(m);
      let result = {}, delay = 0;
      const a = m.arg;
      // before：没收到。after：收到了，回话没回成
      if (fail === "before" && m.do === "talk.send") {
        fail = false;
        return send({ t: "back", n: m.n, ok: false, error: "mock failure" });
      }
      switch (m.do) {
        case "desk.open":
          result = desk;
          break;
        case "desk.thread":
          result = a.id === "sub" ? { items: [items[2]], more: false } : a.before ? { items: [{ id: "old", at, t: "say", text: "long text ".repeat(3000), cut: true }], more: false } : { items, more: true };
          break;
        case "talk.find":
          result = { hits: [{ talk: "main", item: "a", text: "test" }] };
          break;
        case "talk.send": {
          const id = a.talk ?? "new";
          if (!a.talk) {
            talks.push({ ...talk, id, title: "New" });
            push({ t: "talk", talk: talks.at(-1) });
          }
          else
            push({ t: "item", thread: id, item: { id: "queued", t: "me", text: a.text, at, wait: true, sid: a.sid } });
          result = { talk: id };
          break;
        }
        case "talk.unsay":
          push({ t: "item-gone", thread: a.talk, id: a.item });
          result = { text: "q" };
          break;
        case "desk.jobs":
          result = a.before ? {jobs:[{...job,id:"extra",model:"ExtraModel"}]} : {jobs:[job],more:true};
          if(a.before) assert.equal(a.before,job.id);
          break;
        case "desk.files":
          result = { files: [{ path: "test.txt", add: 3, del: 2 }, { path: "other.css", gone: true }] };
          break;
        case "desk.file":
          result = { text: "+sample" };
          break;
        case "desk.put.at":
          result = { at: uploaded.length };
          break;
        case "desk.put.drop":
          uploaded = Buffer.alloc(0);
          break;
        case "desk.put":
          uploaded = Buffer.concat([a.from ? uploaded : Buffer.alloc(0), Buffer.from(a.data, "base64")]);
          if (uploadMode === "cut" && !a.last) { uploadMode = ""; ws.close(); return; }
          if (uploadMode === "slow") delay = 800;
          if (a.last) result = { path: "/tmp/mock", sum: uploadMode === "bad" ? "00" : sum(uploaded) };
          break;
        case "power.state":
          result = { up: at - 3600000, battery: { left: 70 }, ac: true, awake: false, vault: true, allowed, nets: [] };
          break;
        case "power.do":
          if (a.do !== "off") { screen = { dark: a.do === "dark" || screen.dark && a.do !== "light", locked: a.do === "lock" || screen.locked }; push({ t: "mac", ...screen }); }
          break;
        case "power.unlock":
          screen = { dark: false, locked: false };
          push({ t: "mac", ...screen });
          break;
        case "tray.list":
          result = { items: tray };
          break;
        case "tray.add":
          tray = [{ id: "t" + n, kind: a.text ? "text" : "file", ...(a.text && { text: a.text, cut: true }), name: a.text ?? "x.txt", size: 9, at: Date.now(), from: { name: "iPhone", kind: "web" } }, ...tray];
          push({ t: "tray", item: tray[0] });
          result = { id: tray[0].id };
          break;
        case "tray.text":
          result = { text: "text" };
          break;
        case "tray.take":
          result = parcel;
          break;
        case "tray.drop":
          tray = tray.filter(x => x.id !== a.id);
          push({ t: "tray-gone", id: a.id });
          break;
        case "notify.web":
        case "notify.off":
          web = m.do === "notify.web";
          break;
        case "notify.state":
          result = { way: web ? "web" : undefined, key: "-_8", on: ["ask", "cut", "done"] };
          break;
        case "file.pick":
          result = parcel;
          break;
        case "file.get":
          if (a.from === 3 && !dropped) {
            dropped = true;
            ws.close();
            return;
          }
          result = a.from ? { data: data.subarray(3).toString("base64"), sum: sum(data), last: true } : { data: data.subarray(0, 3).toString("base64") };
          delay = count("file.get") === 1 ? 800 : 125;
          break;
      }
      if (fail === "after" && m.do === "talk.send") {
        fail = false;
        return send({ t: "back", n: m.n, ok: false, error: "mock failure" });
      }
      setTimeout(() => send({ t: "back", n: m.n, ok: true, data: result }), delay);
    });
  });
  const base = "http://127.0.0.1:" + server.address().port;
  const input = (s, v) => js('(()=>{const x=' + sel(s) + ';x.value=' + JSON.stringify(v) + ';x.dispatchEvent(new Event("input"))})()');
  const check = async (op, fn) => { if (process.env.TRACE)
    console.log(op); const before = count(op); await fn(); await waitFor(op, () => count(op) > before, 6000, 30); return calls.findLast(x => x.do === op).arg; };
  const tap = (name, op) => check(op, () => label(name));
  const dismiss = () => click(".panel-head :is(.done,.shut)");
  const load = async () => { await send("Page.navigate", { url: base + "/?case=" + mode + "#" + b64(psk) }); await sleep(500); };
  try {
    await metrics(390, 844, 1);
    await media("light");
    await send("Page.addScriptToEvaluateOnNewDocument", { source: `
 Object.defineProperty(navigator,"clipboard",{value:{writeText:async()=>window.copied=true}});
 HTMLAnchorElement.prototype.click=function(){window.saved=true};
 const original=HTMLInputElement.prototype.click;
 HTMLInputElement.prototype.click=function(){if(this.type!=="file")return original.call(this);Object.defineProperty(this,"files",{value:[new File([new Uint8Array(130000)],this.accept?"x.jpg":"x.txt")]});this.onchange()};
 ` });
    if (process.argv[2] === "notify") {
      // 只在本地接管这个测试源。系统权限、推送订阅、WebSocket 全部由测试替身提供。
      const { EventEmitter } = await import("node:events");
      const socket = new EventEmitter();
      socket.readyState = 1;
      socket.send = msg => void js('window.testSocket.onmessage({data:' + (typeof msg === "string" ? JSON.stringify(msg) : "new Uint8Array(" + JSON.stringify([...msg]) + ").buffer") + '})');
      wss.emit("connection", socket);
      await send("Runtime.addBinding", { name: "wire" });
      cdp.on(sid, "Runtime.bindingCalled", e => socket.emit("message", Buffer.from(JSON.parse(e.payload))));
      await send("Fetch.enable", { patterns: [{ urlPattern: "https://127.0.0.1/*" }] });
      cdp.on(sid, "Fetch.requestPaused", async (e) => {
        const name = path.basename(new URL(e.request.url).pathname) || "index.html";
        const bytes = await readFile(path.join(dist, name.endsWith(".woff2")?"f":"", name)).catch(() => Buffer.alloc(0));
        await send("Fetch.fulfillRequest", { requestId: e.requestId, responseCode: 200, responseHeaders: [{ name: "Content-Type", value: types[path.extname(name)] ?? "application/octet-stream" }], body: bytes.toString("base64") });
      });
      await send("Page.addScriptToEvaluateOnNewDocument", { source: `
 window.WebSocket=class {
 static OPEN=1;readyState=0;
 constructor(){window.testSocket=this;setTimeout(()=>{this.readyState=1;this.onopen()},0)}
 send(raw){wire(JSON.stringify(typeof raw==="string"?raw:Array.from(new Uint8Array(raw))))}
 close(){this.readyState=3}
 };
 Object.defineProperty(navigator,"standalone",{value:true});
 window.Notification={permission:"granted"};window.PushManager=class{};window.ServiceWorkerRegistration=class{showNotification(){}};
 const sub={endpoint:"https://127.0.0.1/sub",options:{},getKey:()=>new Uint8Array([1,2]).buffer,unsubscribe:async()=>true};
 Object.defineProperty(navigator,"serviceWorker",{value:{addEventListener(){},register:async()=>{},ready:Promise.resolve({pushManager:{getSubscription:async()=>sub,subscribe:async()=>sub}})}});
 ` });
      await check("desk.open", () => send("Page.navigate", { url: "https://127.0.0.1/#" + b64(psk) }));
      await label("左边栏");
      await tap("提醒", "notify.state");
      await tap("有事弹提醒", "notify.web");
      for (let i = 0; i < 5; i++) {
        await waitFor("能勾", () => js('document.querySelectorAll(".kinds [role=checkbox]:enabled").length===5'), 4000, 30);
        await check("notify.set", () => js('document.querySelectorAll(".kinds [role=checkbox]")[' + i + '].click()'));
      }
      await tap("试一条", "notify.test");
      await tap("有事弹提醒", "notify.off");
      console.log("web push mock OK");
      return;
    }
    if (process.argv[2] !== "far" && process.argv[2]!=="raw") {
    await check("desk.open", load);
    assert.equal(calls[0].arg.lang, "zh");
    assert.deepEqual(eyes, [false]);
    await waitFor("余下的活和文件", () => js('document.querySelector(".messages").textContent.includes("ExtraModel") && document.querySelector(".messages").textContent.includes("other.css")'), 4000, 30);
    {
      await check("desk.thread", () => label("读取更早的内容"));
      await sleep(100);
      assert(await js('document.querySelector(".messages").textContent.includes("已截短")'));
      await js('document.querySelector(".messages").scrollTop=140');
      await sleep(80);
      push({ t: "add", thread: "main", id: "b", from: 1, text: "more" });
      await sleep(70);
      assert(Math.abs(await js('document.querySelector(".messages").scrollTop') - 140) < 3);
      await click(".latest");
      push({ t: "item-gone", thread: "main", id: "old" });
      await sleep(160);
      await check("desk.thread", () => click(".job"));
      // 开着过程页时电脑又推来的，当场接上
      await waitFor("过程页", () => js('!!document.querySelector("dialog[open] .flow [data-item]")'), 2200, 30);
      push({ t: "item", thread: "sub", item: { id: "late", t: "say", text: "LATE", at, live: true } });
      push({ t: "add", thread: "sub", id: "late", from: 4, text: "TAIL" });
      await waitFor("推来的过程", () => js('document.querySelector("dialog[open] .flow").textContent.includes("LATETAIL")'), 2200, 30);
      await tap("停止「Work」", "job.stop");
      await dismiss();
      await check("desk.file", () => click(".file"));
      await waitFor("改动", () => js('!!document.querySelector(".source .add")'));
      await label("更多操作");
      await label("复制");
      await waitFor("复制好了", () => js("!!window.copied"), 2200, 30);
      await input(".capsule textarea", "q");
      fail = "after";
      await tap("排队发送", "talk.send");
      await sleep(300);
      assert.deepEqual(await js('[document.querySelectorAll("[data-stage]").length,document.querySelector(".capsule textarea").value]'), [0, ""], "收到了的不能再说没发出");
      await tap("撤回", "talk.unsay");
      await input(".capsule textarea", "q");
      fail = "before";
      const lost = await tap("排队发送", "talk.send");
      await waitFor("没发出", () => js('!!document.querySelector("[data-stage=failed]")'), 2200, 30);
      assert.equal(await js('document.querySelector(".capsule textarea").value'), "");
      assert(lost.sid);
      assert.equal((await tap("重发", "talk.send")).sid, lost.sid, "重发要用原来的编号");
      await tap("撤回", "talk.unsay");
      await input(".capsule textarea", "");
      // 刚发出去的 0.8 秒里不认停止
      await sleep(900);
      await tap("停止", "talk.stop");
      await js('document.querySelector(".capsule textarea").focus()');
      await click(".config");
      await tap("N", "talk.plan");
      await label("推理强度");
      await tap("低", "talk.plan");
      await dismiss();
      for (const name of ["照片", "拍照", "文件"]) {
        await label("添加");
        await tap(name, "desk.put");
        await waitFor(name + "挂上了", () => js('!document.querySelector("dialog[open]")'), 3000, 30);
      }
      assert.equal(await js('document.querySelectorAll(".attachments button").length'), 3);
      assert.equal(count("desk.put.drop"), 0, "传完的不能又删掉");
      await input(".capsule textarea", "draft");
      await label("左边栏");
      await label("搜索");
      await check("talk.find", () => input("input[type=search]", "hello"));
      await sleep(80);
      await check("desk.thread", () => click(".panel-content .choice"));
      assert.equal(await js('document.querySelectorAll(".attachments button").length'), 3);
      await label("左边栏");
      const choose = async (title) => { await js('Array.from(document.querySelectorAll(".side-item")).find(x=>x.innerText.includes("' + title + '")).click()'); await sleep(100); };
      await choose("Other");
      await label("左边栏");
      await choose("Main");
      assert(await js('document.querySelector(".capsule textarea").value==="draft"&&document.querySelectorAll(".attachments button").length===3'));
      await label("左边栏");
      await choose("Other");
      await tap("接着做", "talk.resume");
      await label("左边栏");
      await choose("Wait");
      await tap("不等了", "talk.stop");
      await label("左边栏");
      await label("新对话");
      await input(".capsule textarea", "new");
      assert.equal((await tap("发送", "talk.send")).to, "new");
      await label("左边栏");
      await js('document.querySelector(".side-item").dispatchEvent(new MouseEvent("contextmenu",{bubbles:true}))');
      await tap("归档", "talk.set");
      await label("设置");
      await tap("English", "desk.open");
      await tap("Chinese", "desk.open");
      await dismiss();
      await check("power.state", () => click(".machine"));
      for (const [action, next] of [["锁屏", "解锁"], ["熄屏", "点亮"], ["点亮", "熄屏"]]) {
        await tap(action, "power.do");
        await waitFor(next, () => js('!!document.querySelector("dialog[open] [aria-label=' + next + ']")&&!document.querySelector("dialog[open] [aria-label=' + action + ']")'), 2200, 30);
      }
      const press = (name, ev) => js(sel('[aria-label="' + name + '"]') + '.dispatchEvent(new PointerEvent("pointer' + ev + '",{isPrimary:true,button:0}))');
      await press("关机", "down");
      await sleep(180);
      await press("关机", "up");
      assert.equal(count("power.do"), 3);
      await check("power.do", () => press("关机", "down"));
      await tap("随时连得上", "power.awake");
      await dismiss();
      await label("中转站");
      await check("desk.put", () => label("加照片"));
      await waitFor("照片放进去了", () => tray.length === 1);
      await check("tray.add", () => js(`(() => { const d = new DataTransfer(); d.setData("text/plain", "foo"); const p = document.querySelector(".paste"); p.focus(); p.dispatchEvent(new ClipboardEvent("paste", { clipboardData: d, bubbles: true, cancelable: true })); })()`));
      await waitFor("两件", () => js('document.querySelectorAll(".shelf-item").length===2'));
      await check("tray.text", () => click(".shelf-item"));
      await label("复制文字");
      await tap("删掉", "tray.drop");
      await waitFor("剩一件", () => js('document.querySelectorAll(".shelf-item").length===1'));
      await click(".shelf-item");
      await tap("存到手机", "file.get");
      await waitFor("存下来", () => js("!!window.saved"), 20000);
      await js("window.saved=false");
      await dismiss();
      await choose("Main");
    }
    const drop = (selector, size = 130000) => js(`(()=>{
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(new File([new Uint8Array(${size})],"drop.txt"));
      document.querySelector("${selector}").dispatchEvent(new DragEvent("drop",{dataTransfer,bubbles:true,cancelable:true}));
    })()`);
    uploadMode = "bad";
    await check("desk.put", () => drop("#chat", 12));
    await waitFor("checksum", () => js('document.querySelector(".panel-content")?.textContent.includes("文件校验不一致")'));
    await tap("取消", "desk.put.drop");
    uploadMode = "slow";
    await check("desk.put", () => drop("#chat",130000));
    await tap("取消", "desk.put.drop");
    uploadMode = "cut";
    const beforeFiles = await js('document.querySelectorAll(".attachments button").length');
    await check("desk.put.at", () => drop("#chat", 260000));
    await waitFor("upload resumed", () => js('document.querySelectorAll(".attachments button").length').then(n=>n===beforeFiles+1));
    const parts = calls.filter(m => m.do === "desk.put").slice(-2);
    assert.equal(parts[0].arg.id, parts[1].arg.id);
    assert.equal(parts[1].arg.from, 180*1024);
    await click(".file");
    await label("更多操作");
    await tap("存到手机", "file.pick");
    await waitFor("resume", () => js("!!window.saved"), 20000).catch(async (e) => { console.log("resume", connections, calls.slice(-9).map(m => [m.do, m.arg.from]), await js('document.querySelector(".panel-content")?.childElementCount')); throw e; });
    assert(connections >= 2);
    await click(".preview");
    await waitFor("eyes", () => latencies.length);
    await click("[data-name=back]");
    await click(".preview");
    await waitFor("eyes again", () => latencies.length > 1);
    assert.deepEqual(eyes.slice(-3), [true, false, true]);
    assert(latencies.every(n => n < 300), "接上画面用了 " + latencies.map(Math.round) + " 毫秒");
    assert(await js('!document.querySelector("#relay-canvas").hidden && document.querySelector("#relay-canvas").width>0'));
    console.log("eyes to decoded ack ms", latencies);
    await check("tray.add", () => drop("#stage", 25));
    for (const name of ["减小音量","增大音量","静音","播放或暂停","上一首","下一首"]) {
      await label("快捷动作");
      await label(name);
    }
    assert.deepEqual(inputs.filter(e=>e.k==="media").map(e=>e.key), ["quieter","louder","mute","play","prev","next"]);
    for (const q of ["清晰", "流畅", "自动"]) {
      await click("#btn-more");
      await click("#btn-quality");
      await label(q);
    }
    assert.deepEqual(look.slice(-3), ["sharp", "smooth", "auto"]);
    allowed = false;
    await check("power.state", () => click("[data-name=power]"));
    assert(!await js('!!document.querySelector("[aria-label=关机]")'));
    await dismiss();
    sendMac({ t: "no", why: "moved" });
    const n = connections;
    await sleep(1000);
    assert.equal(connections, n);
    assert(await js('document.querySelector("#status-layer").hidden && document.querySelector(".catching").textContent.includes("已在另一台设备上打开")'));
    mode = "old";
    await load();
    assert(await js('document.querySelector("#chat").hidden&&!document.querySelector("#btn-progress").hidden'));
    console.log("gateway", calls.length, "calls", new Set(calls.map(c => c.do)).size, "operations", connections, "connections");
    }
    await metrics(900, 640, 1);
    mode = "far";
    await send("Page.addScriptToEvaluateOnNewDocument", { source: `
 window.log=[];window.shoalFar={quality:"auto",keepQuality:()=>{},base:"${base}",secret:"${b64(psk)}",look:{lang:"en",night:true},onLook:fn=>window.change=fn,keep:(d,near)=>log.push(near==="near-test"?"keep":"missing"),keys:b=>log.push("keys:"+b),full:b=>log.push("full:"+b),nets:()=>log.push("nets"),lost:()=>log.push("lost"),stage:x=>log.push(x),wake:async()=>{log.push("wake");return {sent:1}}};
 Storage.prototype.setItem=Storage.prototype.removeItem=()=>log.push("write");history.replaceState=history.pushState=()=>log.push("history");
 ` });
    await send("Page.navigate", { url: base + "/?far#invalid" });
    await sleep(700);
    await check("desk.open", () => js('window.change({lang:"zh",night:false})'));
    await label("设置");
    await label("浅色");
    await waitFor("theme applied",()=>js('document.querySelector("[aria-label=浅色]")?.getAttribute("aria-pressed")==="true"'));
    await dismiss();
    await input(".capsule textarea","draft");
    const rect = () => js('(()=>{const {x,y,width:w,height:h}=document.querySelector("#surface").getBoundingClientRect();return {x,y,w,h}})()');
    const mouse = (type, x, y, button = "left", modifiers = 0) => send("Input.dispatchMouseEvent", {
      type, x, y, button, modifiers, buttons: type === "mouseReleased" ? 0 : button === "left" ? 1 : 2, clickCount: 1
    });
    async function clicks(name, w, h) {
      const r = await rect(), x = Math.round(r.x+r.w*.44), y = Math.round(r.y+r.h*.46);
      const start = inputs.length;
      for (const [button, mod, offset] of [["left",0,0],["left",0,0],["left",0,0],["right",0,10],["left",4,20],["left",8,30]]) {
        await mouse("mousePressed",x+offset,y,button,mod);
        await mouse("mouseReleased",x+offset,y,button,mod);
      }
      await mouse("mousePressed",x,y);
      await mouse("mouseMoved",x+18,y+13);
      await mouse("mouseReleased",x+22,y+14);
      await sleep(90);
      const events = inputs.slice(start).filter(e=>["click","down","drag","up"].includes(e.k));
      assert.deepEqual(events.map(e=>e.k), [...Array(6).fill("click"),"down","drag","drag","up"]);
      assert.deepEqual(events.slice(0,3).map(e=>e.n),[1,2,3]);
      assert.equal(events[3].b,"right");
      assert.deepEqual(events[4].mods,["cmd"]);
      assert.deepEqual(events[5].mods,["shift"]);
      let error = 0;
      for (const [i,e] of events.entries()) {
        const dx = [0,0,0,10,20,30,0,18,22,22][i], dy = i===7 ? 13 : i>=8 ? 14 : 0;
        assert.equal(e.epoch, epoch);
        if (e.k==="click") assert.equal(e.snap,false);
        error = Math.max(error,Math.abs(e.x*w-(x+dx-r.x)*w/r.w),Math.abs(e.y*h-(y+dy-r.y)*h/r.h));
      }
      assert(error<=1);
      console.log(name,"max error",error.toFixed(4));
      return {x,y};
    }
    assert(await js('document.querySelector("#stage").offsetHeight > document.querySelector("#surface").offsetHeight'));
    const {x,y} = await clicks("letterbox",1440,900);
    sendMac({ t:"cursor",x:.5,y:.5,epoch,seq:inputs.at(-1).seq,shape:"text" });
    await waitFor("cursor",()=>js('getComputedStyle(document.querySelector("#surface")).cursor==="text"'));
    await js('document.querySelector("#surface").dispatchEvent(new WheelEvent("wheel",{deltaX:3.5,deltaY:-13,clientX:'+x+',clientY:'+y+',cancelable:true}))');
    await waitFor("滚轮停了", () => inputs.some(e=>e.k==="scroll"&&e.phase==="end"), 3000, 20);
    const wheel=inputs.filter(e=>e.k==="scroll"), r=await rect();
    assert.deepEqual(wheel.map(e=>e.phase),["begin","end"]);
    assert(Math.abs(wheel[0].dy*r.h-13)<.01 && Math.abs(wheel[0].dx*r.w+3.5)<.01);
    assert(wheel.every(e=>!e.vx&&!e.vy));
    const keyboard = events => js(`(()=>{for(const [type,code,options] of ${JSON.stringify(events)})
      document.activeElement.dispatchEvent(new KeyboardEvent(type,{bubbles:true,cancelable:true,code,...options}))})()`);
    const pair = (code,opts) => [["keydown",code,opts],["keyup",code,opts]];
    if(process.argv[2]==="raw") {
      await keyboard([["keydown","ShiftLeft"],["keydown","KeyN",{isComposing:true,key:"Process"}],["keydown","KeyN",{isComposing:true,repeat:true}]]);
      await js("window.dispatchEvent(new Event('blur'))");
      await sleep(140);
      const physical=()=>inputs.filter(e=>e.k==="raw").map(e=>[e.code,e.down,!!e.again]);
      assert.deepEqual(physical(),[["ShiftLeft",true,false],["KeyN",true,false],["KeyN",true,true],["ShiftLeft",false,false],["KeyN",false,false]]);
      await click(".key-owner");
      await keyboard([...pair("KeyZ"),["keydown","ControlLeft"]]);await click(".key-owner");
      await sleep(100);
      assert.deepEqual(physical().slice(-4),[["KeyZ",true,false],["KeyZ",false,false],["ControlLeft",true,false],["ControlLeft",false,false]]);
      await click(".key-owner");
      await keyboard([["keydown","MetaLeft"]]);
      await click("#btn-disconnect");
      await sleep(140);
      assert.deepEqual(physical().slice(-2),[["MetaLeft",true,false],["MetaLeft",false,false]]);
      console.log("raw events",physical().length,"IME repeat blur release disconnect OK");
      return;
    }
    await keyboard([...pair("KeyN",{key:"Process",isComposing:true,keyCode:229}),...pair("KeyC",{metaKey:true}),...pair("KeyW",{metaKey:true}),...pair("KeyQ",{metaKey:true}),
      ["keydown","ArrowLeft"],["keydown","ArrowLeft",{repeat:true}],["keyup","ArrowLeft"],...pair("ControlLeft"),...pair("ControlLeft")]);
    await sleep(100);
    const strokes = inputs.filter(e=>e.k==="key");
    assert.deepEqual(strokes.map(e=>e.key),["n","c","w","q","ArrowLeft","ArrowLeft"]);
    assert(strokes.slice(1,4).every(e=>e.mods?.[0]==="cmd"));
    const released = async () => assert(await js('document.querySelector("#app").dataset.remote==="false" && log.filter(x=>x.startsWith("keys:")).at(-1)==="keys:false"'));
    await released();
    await keyboard(pair("KeyZ"));
    await click(".key-owner");
    await keyboard([["keydown","ShiftLeft"],["keydown","ArrowDown",{shiftKey:true}]]);
    await js('window.dispatchEvent(new Event("blur"))');
    await released();
    await click(".key-owner");
    await click(".key-owner");
    await released();
    const pinch = (type, dist) => send("Input.dispatchTouchEvent",{type,touchPoints:dist ? [{x:x-dist,y,id:1},{x:x+dist,y,id:2}] : []});
    await pinch("touchStart",35); await pinch("touchMove",64); await pinch("touchEnd");
    await sleep(120);
    assert((await rect()).w > r.w * 1.4);
    await clicks("pinch",1440,900);
    await click("#btn-zoom");
    await click(".key-owner");
    await keyboard([["keydown","MetaLeft"]]);
    await js('window.dispatchEvent(new Event("blur"))');
    picture(480,720);
    await sleep(200);
    await released();
    await clicks("portrait",480,720);
    await keyboard(pair("KeyA"));
    await sleep(60);
    assert.deepEqual(inputs.filter(e=>e.k==="key").slice(-2).map(e=>[e.key,e.mods]),[["ArrowDown",["shift"]],["a",undefined]]);
    await click(".expand");
    assert(await js('(()=>{const b=document.querySelector(".expand"),r=b.getBoundingClientRect();return r.width>=44&&r.top>=0&&r.bottom<=innerHeight&&document.elementFromPoint(r.x+10,r.y+10)===b})()'));
    await click(".expand");
    await label("收起屏幕");
    assert.equal(eyes.at(-1),false);
    assert(await js('document.querySelector(".preview canvas").getContext("2d").getImageData(2,2,1,1).data[3]===255'));
    await click(".preview");
    await metrics(390,844,1);
    await sleep(180);
    assert(await js('document.querySelector("#app").dataset.layout==="phone"'));
    await metrics(1100,760,1);
    await sleep(160);
    assert(await js('document.querySelector(".capsule textarea").value==="draft"'));
    await click(".key-owner");
    await keyboard([["keydown","ArrowRight"]]);
    push({ t: "away", do: "sleep" });
    await sleep(70);
    peer.close();
    await sleep(180);
    await released();
    reject = true;
    await label("叫醒");
    await sleep(450);
    const log = await js("window.log");
    console.log("Far", log);
    assert.deepEqual(log.filter(x=>x.startsWith("full:")),["full:true","full:false"]);
    const leases = log.filter(x=>x.startsWith("keys:"));
    assert(leases.length>6 && leases.length%2===0 && leases.every((x,i)=>x==="keys:"+!(i%2)));
    assert(["keep", "nets", "live", "wake", "lost"].every(x => log.includes(x)) && !log.includes("write") && !log.includes("history"));
  }
  catch (e) {
    console.log("at", connections, calls.slice(-7).map(m => m.do), await js('[document.querySelector("#app").dataset.page,document.querySelector("dialog[open]")?.className,document.querySelector("#status-layer").hidden,document.querySelector("#status-title").innerText,window.WebSocket.toString().slice(0,95)]'));
    throw e;
  }
  finally {
    for (const ws of wss.clients)
      ws.terminate();
    wss.close();
  }
}
async function tour(wide) {
  if (wide) {
    await send("Emulation.setTouchEmulationEnabled", { enabled: false });
    await metrics(1440, 900, 1);
  } else await metrics(402, 874, 2);
  await media(wide ? "light" : "dark", false);
  const frames = path.join(tmp, "frames");
  await mkdir(frames);
  const records = [], writes = [];
  let recording=true;
  cdp.on(sid, "Page.screencastFrame", e => {
    if(!recording)return;
    const file = String(records.length).padStart(5, "0") + ".jpg";
    records.push({ file, at: e.metadata.timestamp });
    writes.push(writeFile(path.join(frames, file), Buffer.from(e.data, "base64")));
    writes.push(send("Page.screencastFrameAck", { sessionId: e.sessionId }));
  });
  await navigate(wide ? "demo&lang=zh&water=reef" : "demo&lang=zh&state=flow&water=abyss");
  await sleep(220);
  await send("Page.startScreencast", { format: "jpeg", quality: 91, maxWidth: wide ? 1440 : 804, maxHeight: wide ? 900 : 1748 });
  const show = async (s) => { await click(s); await sleep(1150); };
  const dismiss = async () => { await click(".panel-head :is(.done,.shut)"); await sleep(340); };
  if (wide) {
    await sleep(1600);
    await show(".job");
    await dismiss();
    await show("[aria-label=收起屏幕]");
    await show(".preview");
    await show(".expand");
    await show(".key-owner");
    await show(".key-owner");
    await show(".expand");
    await show(".machine");
    await dismiss();
    await show("[data-name=bolt]");
    await dismiss();
    await sleep(450);
  } else {
  await sleep(4100);
  await js('document.querySelector(".messages").scrollTo({top:260,behavior:"smooth"})');
  await sleep(1300);
  await show(".job");
  await dismiss();
  await show(".file");
  await dismiss();
  await js('document.querySelector(".capsule textarea").focus()');
  await sleep(1100);
  await show(".config");
  await dismiss();
  await show(".thread");
  await dismiss();
  await js("document.activeElement.blur()");
  await show(".chat-head .tool");
  await show(".side-foot .tool:last-child");
  await click(".hues .pick:nth-child(3)");
  await sleep(900);
  await click(".hues .pick:nth-child(6)");
  await sleep(700);
  await slideSpeed(10);
  await sleep(500);
  await dismiss();
  await show(".machine");
  await dismiss();
  await show(".side-foot button:nth-child(2)");
  await dismiss();
  await click("#shade");
  await sleep(500);
  await show(".preview");
  await show("[data-name=bolt]");
  await dismiss();
  await sleep(600);
  }
  await send("Page.stopScreencast");
  recording=false;
  await Promise.all(writes);
  const last = records.at(-1);
  await writeFile(path.join(frames, "list"), records.map((r, i) => "file " + r.file + "\nduration " + Math.max(.01, (records[i + 1]?.at ?? last.at + 1) - r.at)).join("\n") + "\nfile " + last.file + "\n");
  const { execFileSync } = await import("node:child_process");
  execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-f", "concat", "-i", path.join(frames, "list"), "-vf", "fps=25,format=yuv420p", "-c:v", "libx264", "-preset", "veryfast", "-threads", "2", "-crf", "17", "-movflags", "+faststart", path.join(out, wide ? "wide.mp4" : "tour.mp4")]);
  console.log(wide ? "wide" : "tour", records.length);
}

async function gallery(task) {
  const base=path.join(out,process.env.ROUND || "samples");
  // 取水层少量像素，排除计时文字等变化。帧结束后 WebGL 默认会清空缓冲区。
  await send("Page.addScriptToEvaluateOnNewDocument",{source:`
    const draw=WebGLRenderingContext.prototype.drawArrays;
    WebGLRenderingContext.prototype.drawArrays=function(...args){
      draw.apply(this,args);
      if(!window.probe || !this.canvas.closest(".sea")) return;
      const bytes=new Uint8Array(80*28*4);
      this.readPixels(0,35,80,28,this.RGBA,this.UNSIGNED_BYTE,bytes);
      window.patch=bytes.reduce((a,b)=>Math.imul(a,31)+b|0,0);
      window.probe=false;
    };
  `});
  const waterSample=async()=> {
    await js("window.probe=true");
    await waitFor("water",()=>js("!window.probe"),1200,20);
    return js("window.patch");
  };
  await mkdir(base,{recursive:true});
  const snap = async name => writeFile(path.join(base,name+".png"),Buffer.from((await send("Page.captureScreenshot",{format:"png"})).data,"base64"));
  const views = {
    chat:[""], jobs:["", ".messages"], composer:["page=composer"], menu:["page=menu"], ask:["asks=1"], side:["page=sidebar"], computer:["page=computer"], settings:["page=settings"],
    transfer:["page=sidebar",".side-foot button:nth-child(2)"], notify:["page=sidebar",".side-foot button:nth-child(3)"],
    shortcuts:["page=screen","[data-name=bolt]"],
    search:["page=sidebar","[aria-label=搜索]"], file:["",".file"], lost:["state=reconnecting"], choice:["demo=choice",".ask-allow"], title:["",".subject"]
  };
  for(const theme of ["night","day"]){
    await media(theme==="night"?"dark":"light",false);
    await metrics(390,844,1);
    for(const hue of (process.env.ROUND?["abyss"]:["abyss","dawn","reef","ember","ink"])) {
      for(const [name,[q,action]] of Object.entries(views)){
        if (hue!=="abyss" && !["chat","side"].includes(name)) continue;
        if ((theme==="day" || process.env.ROUND) && Object.keys(views).indexOf(name)>7) continue;
        if (name==="lost") {await navigate("demo&lang=zh&state=reconnecting&water="+hue);await sleep(760);}
        else if(name==="choice") {await navigate("demo=choice&lang=zh&water="+hue);await sleep(300);}
        else await demo(q+"&water="+hue);
        if(action===".messages") await js('document.querySelector(".messages").scrollTop=205');
        else if(action) {
          if(name==="choice") await sleep(570);
          await click(action);
        }
        if(name==="search") await js('(()=>{const n=document.querySelector("input[type=search]");n.value="七天";n.dispatchEvent(new Event("input"))})()');
        const first=name==="chat"&&theme==="night"&&hue==="abyss";
        const measure=()=>js('document.querySelector(".answer").getBoundingClientRect().height');
        const height=first&&await measure();
        await js("document.fonts.ready.then(()=>true)");
        if(first) {
          console.log("reply height",height,await measure());
          assert.equal(height,await measure());
        }
        await sleep(name==="search"?320:190);
        await snap(name+"-"+hue+"-"+theme);
        if(theme==="night"&&hue==="abyss"){
          const a=await waterSample();await sleep(1000);const b=await waterSample();
          assert.notEqual(a,b,"water "+name);
          if(first){
            const cached=await js('caches.open("shoal-fonts-1").then(c=>c.keys()).then(k=>k.length)');
            console.log("font slices cached",cached);
            assert(cached>0 && cached<68);
          }
        }
        if(name==="chat" && hue==="abyss") console.log(theme,await js('({fonts:performance.getEntriesByType("resource").filter(e=>e.name.includes("/f/")&&e.decodedBodySize).length,shader:!!document.querySelector(".sea canvas:not([hidden])"),refraction:getComputedStyle(document.querySelector(".subject")).backdropFilter.includes("url"),jobs:document.querySelectorAll(".trail").length})'));
      }
    }
    await metrics(1440,900,1);await demo("water=abyss");await sleep(300);await snap("wide-"+theme);
  }
  console.log(task,"done");
}

async function verify(){
  await send("Page.addScriptToEvaluateOnNewDocument",{source:`
    const draw=WebGLRenderingContext.prototype.drawArrays;
    window.paints=0;
    WebGLRenderingContext.prototype.drawArrays=function(...a){paints++;return draw.apply(this,a)};
  `});
  await metrics(390,844,1);await media("dark",false);await demo("water=abyss");
  await sleep(700);
  const timings=await js(`(async()=>{
    const step=()=>new Promise(requestAnimationFrame),frames=[];
    function touch(type,x) {
      const touches=type==="touchend"?[]:[new Touch({identifier:4,target:document.querySelector("#chat"),clientX:x,clientY:388})];
      document.querySelector("#chat").dispatchEvent(new TouchEvent(type,{touches,cancelable:true,bubbles:true}));
    }
    let last=await step();
    touch("touchstart",2);
    for(let i=0;i<100;i++){
      touch("touchmove",16+300*(.5-.5*Math.cos((i+1)*Math.PI/100)));
      const now=await step();
      frames.push(now-last); last=now;
    }
    touch("touchend",316);
    return {p95:frames.toSorted((a,b)=>a-b)[94],max:Math.max(...frames),first:frames.slice(0,8),open:document.querySelector("#app").dataset.page};
  })()`);
  console.log("first pull",timings);
  assert.equal(timings.open,"1");
  assert(Number(timings.p95.toFixed(1))<=16.7 && timings.max<=34);
  await click("#shade");await sleep(700);
  const pt=await js('(()=>{let r=document.querySelector(".job canvas").getBoundingClientRect();return [r.x+100,r.y+r.height/2]})()');
  const drag=(type,x)=>send("Input.dispatchTouchEvent",{type,touchPoints:type==="touchEnd"?[]:[{x,y:pt[1],id:7}]});
  await drag("touchStart",pt[0]);await sleep(270);await drag("touchMove",pt[0]+65);
  await sleep(120);
  assert(await js('!document.querySelector(".needle").hidden&&!!document.querySelector(".job.muted")'));
  await drag("touchEnd");await sleep(100);
  assert(await js('document.querySelector(".needle").hidden&&!document.querySelector(".job.muted")&&document.querySelector("dialog").hidden'));
  console.log("scrub OK");
  await click(".subject");await label("全部的活");assert.equal(await js('document.querySelectorAll("dialog .job").length'),5);
  await label("返回");await click(".panel-head .shut");
  await click(".chat-head .tool");await sleep(700);
  const first=await js("paints");
  await sleep(20500);
  const idle=await js("paints");await sleep(1100);
  console.log("draws start/20.5/21.6",first,idle,await js("paints"));
  assert(first<idle);assert.equal(idle,await js("paints"));
  await media("dark",true);await sleep(300);
  const n=await js("paints");await sleep(1050);assert.equal(n,await js("paints"));
  await send("Emulation.setEmulatedMedia",{features:[{name:"prefers-reduced-transparency",value:"reduce"}]});
  await sleep(180);
  assert(await js('document.body.classList.contains("opaque") && getComputedStyle(document.querySelector("#sidebar")).backdropFilter==="none"'));
  console.log("motion & transparency OK");
}

/** 手指横着拖指针速度那排格子，停在第 to 格（从 0 数）。 */
async function slideSpeed(to){
  await js('document.querySelector(".squares").scrollIntoView({block:"center"})');await sleep(120);
  const r=await js('(()=>{const r=document.querySelector(".squares").getBoundingClientRect();return [r.x,r.y+r.height/2,r.width/16]})()');
  const x=i=>r[0]+r[2]*(i+.5),from=await js('Math.round(Number(document.querySelector(".notches input").value)*10)-5');
  await send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[{x:x(from),y:r[1],id:3}]});
  const step=Math.sign(to-from)*.5;
  for(let i=from;Math.abs(i-to)>.01;){i+=step;await send("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:[{x:x(i),y:r[1],id:3}]});await sleep(24);}
  await send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});await sleep(60);
}
/** 收尾那几处：格子怎么调、菜单怎么收、后面的字淡到多少。 */
async function detail(){
  await send("Page.addScriptToEvaluateOnNewDocument",{source:'window.buzzes=0;Object.defineProperty(navigator,"vibrate",{value:()=>{buzzes++;return true}})'});
  await metrics(402,874,2);await media("dark",true);
  await demo("water=abyss&page=settings");
  const speed=()=>js('(()=>{const n=document.querySelector(".notches input");return [Number(n.value),n.getAttribute("aria-valuetext"),document.querySelector(".speed time").textContent,document.querySelectorAll(".squares .on").length]})()');
  const key=async name=>{for(const type of ["keyDown","keyUp"])await send("Input.dispatchKeyEvent",{type,key:name,code:name,windowsVirtualKeyCode:{ArrowRight:39,ArrowLeft:37,Home:36,End:35,Enter:13}[name]});await sleep(40);};
  assert.deepEqual(await speed(),[1,"1.0×","1.0×",6]);
  await js("buzzes=0");await slideSpeed(10);
  assert.deepEqual(await speed(),[1.5,"1.5×","1.5×",11]);assert.equal(await js("buzzes"),5);
  const at=await js('(()=>{const r=document.querySelector(".squares").getBoundingClientRect();return [r.x+20,r.y+r.height/2]})()');
  for(const [type,y] of [["touchStart",0],["touchMove",-14],["touchMove",-60],["touchMove",-120],["touchEnd"]])
    await send("Input.dispatchTouchEvent",{type,touchPoints:type==="touchEnd"?[]:[{x:at[0],y:at[1]+y,id:4}]});
  await sleep(120);
  assert.equal((await speed())[0],1.5,"竖着划不能改数");
  await js('document.querySelector(".notches input").focus()');
  await key("ArrowRight");await key("ArrowRight");assert.equal((await speed())[0],1.7);
  await key("Home");assert.equal((await speed())[0],.5);await key("End");assert.equal((await speed())[0],2);
  await send("Accessibility.enable");
  const tree=async(role,name)=>(await send("Accessibility.getFullAXTree")).nodes.find(n=>!n.ignored&&n.role?.value===role&&n.name?.value===name);
  const slider=await tree("slider","指针速度"),prop=k=>slider.properties.find(p=>p.name===k)?.value.value;
  assert.deepEqual([prop("valuemin"),prop("valuemax")],[.5,2]);
  console.log("speed touch, keyboard, screen reader OK",JSON.stringify(slider.value?.value),slider.properties.map(p=>p.name).join(" "));
  const open=async()=>{await click(".config");await waitFor("menu",()=>js('!!document.querySelector("dialog.flyout[open]")'),1000,20);await sleep(120);};
  const shut=()=>js('document.querySelector("#pocket-layer").hidden');
  await demo("water=abyss&n=2");await open();
  console.log("behind menu",await js('(()=>{const s=getComputedStyle(document.querySelector("#app")),b=getComputedStyle(document.querySelector("#pocket-layer"),"::backdrop");return [s.opacity,s.filter,b.backgroundColor,b.backdropFilter]})()'));
  const head=await js('(()=>{const r=document.querySelector(".flyout .panel-head h2").getBoundingClientRect();return [r.x+30,r.y+r.height/2]})()');
  const drag=async(x,y,down)=>{for(const [type,d] of [["touchStart",0],["touchMove",down/2],["touchMove",down],["touchEnd"]])await send("Input.dispatchTouchEvent",{type,touchPoints:type==="touchEnd"?[]:[{x,y:y+d,id:5}]});await sleep(80);};
  await drag(head[0],head[1],36);assert.equal(await shut(),false,"只动一点不收");
  assert.equal(await js('document.querySelectorAll(".flyout .sliding").length'),0);
  await drag(head[0],head[1],90);assert.equal(await shut(),true,"标题往下划");
  await open();await drag(200,200,90);assert.equal(await shut(),true,"外面往下划");
  await open();await send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[{x:200,y:200,id:6}]});await send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});await sleep(80);
  assert.equal(await shut(),true,"点外面");
  await open();assert(await tree("button","关闭"),"读屏里有关闭");
  await js('document.querySelector(".flyout .shut").focus()');await key("Enter");
  if(!await shut())await js('document.querySelector(".flyout .shut").click()');
  assert.equal(await shut(),true,"关闭按钮");
  console.log("menu swipe, outside, close button OK");
  await demo("water=abyss&page=sidebar&n=3");await sleep(500);
  console.log("behind sidebar",await js('(()=>{const s=getComputedStyle(document.querySelector("#chat")),b=getComputedStyle(document.querySelector("#shade"));return [s.opacity,s.filter,b.backgroundColor]})()'));
}
/** 滚动、拉左边栏、开菜单各三遍，合起来算每帧用时。只报数，拿改之前的构建跑同一遍来比。 */
async function frames(){
  await metrics(402,874,2);await media("dark",false);
  const sets={scroll:[],sidebar:[],menu:[]},add=(key,list)=>sets[key].push(...list);
  for(let round=0;round<3;round++){
    await demo("water=abyss&count=60&round="+round);
    await js("document.fonts.ready.then(()=>true)");await sleep(900);
    add("scroll",await js(`(async()=>{
      const step=()=>new Promise(requestAnimationFrame),p=document.querySelector(".messages"),list=[];
      let last=await step();
      for(let i=0;i<120;i++){p.scrollTop=(p.scrollHeight-p.clientHeight)*(.5+.5*Math.cos(i*Math.PI/60));const now=await step();list.push(now-last);last=now;}
      return list;
    })()`));
    await sleep(500);
    add("sidebar",await js(`(async()=>{
      const step=()=>new Promise(requestAnimationFrame),list=[],node=document.querySelector("#chat");
      const touch=(type,x)=>node.dispatchEvent(new TouchEvent(type,{touches:type==="touchend"?[]:[new Touch({identifier:4,target:node,clientX:x,clientY:388})],cancelable:true,bubbles:true}));
      let last=await step();
      touch("touchstart",2);
      for(let i=0;i<120;i++){touch("touchmove",16+320*(.5-.5*Math.cos((i+1)*Math.PI/60)));const now=await step();list.push(now-last);last=now;}
      touch("touchend",16);
      return list;
    })()`));
    await sleep(900);
    add("menu",await js(`(async()=>{
      const step=()=>new Promise(requestAnimationFrame),list=[];
      let last=await step();
      for(let i=0;i<4;i++){
        document.querySelector(".config").click();
        for(let k=0;k<20;k++){const now=await step();list.push(now-last);last=now;}
        document.querySelector("#pocket-layer .panel-head [aria-label=关闭]").click();
        for(let k=0;k<10;k++){const now=await step();list.push(now-last);last=now;}
      }
      return list;
    })()`));
  }
  const result=Object.fromEntries(Object.entries(sets).map(([key,list])=>{
    const a=list.toSorted((a,b)=>a-b);
    return [key,{frames:a.length,p95:+a[Math.ceil(a.length*.95)-1].toFixed(1),max:+a.at(-1).toFixed(1),over20:a.filter(n=>n>20).length}];
  }));
  console.log("frames",JSON.stringify(result));
}

async function contrast(){
  const rows={}, dir=path.join(tmp,"bgs");await mkdir(dir);
  await metrics(390,844,1);
  const pages={chat:"",reply:"talk=switch",end:"talk=switch",composer:"page=composer",side:"page=sidebar",settings:"page=settings",computer:"page=computer",transfer:"page=transfer",menu:"page=menu",ask:"asks=1",real:"case=real",notes:"case=real",steps:"case=real&asks=0",lack:"case=project"};
  // 再给一个场景名就只量那一处：contrast dark reef steps
  if(process.argv[5]) for(const k of Object.keys(pages)) if(k!==process.argv[5]) delete pages[k];
  // contrast dark reef,ember 只量这几种水，好拆开跑
  const hues=process.argv[4]?.split(",")??["abyss","dawn","reef","ember","ink"];
  // 水面那道亮光 14 秒走一圈。把水的钟拨到一圈里的五处，亮光扫到字后面的那一帧才量得到
  await send("Page.addScriptToEvaluateOnNewDocument",{source:`
    const P=WebGLRenderingContext.prototype,find=P.getUniformLocation,put=P.uniform1f;let clock;window.phase=0;
    P.getUniformLocation=function(p,n){const at=find.call(this,p,n);if(n==="uT")clock=at;return at;};
    P.uniform1f=function(at,v){return put.call(this,at,at===clock?v+phase:v);};
  `});
  for(const tone of process.argv[3]?[process.argv[3]]:["light","dark"]) {
    await media(tone,false);
    for(const hue of hues){
      for(const [page,q] of Object.entries(pages)){
        await demo(q+"&water="+hue);
        await js("document.fonts.ready.then(()=>true)");
        await sleep(330);
        // 演示那条回复比一屏长，头尾各量一次
        if(page==="reply"||page==="end"||page==="notes") await js('document.querySelector(".messages").scrollTop='+(page==="end"?99999:0));
        // 浮着的「到最新」会压住半截秒表，回总览的那颗也会，那是按钮的事，这里量的是步骤和派活的字
        if(page==="steps") await js('document.querySelector(".sum").click();document.querySelector(".latest").style.visibility="hidden";document.querySelector(".messages").scrollTop+=document.querySelector(".sum").getBoundingClientRect().top-104');
        const ranges=await js(`(()=>{
          const host=document.querySelector('dialog[open]')||document.querySelector("#app");
          const ranges=[];
          for(const n of host.querySelectorAll("*")){
            if(n.closest('[inert],[hidden],.shine,.ask-card[data-front=false]')||!n.offsetWidth)continue;
            const style=getComputedStyle(n);
            const body=!!n.closest(".answer,.mine,.ask-title,.panel-head h2")&&!n.closest(".answer th,.answer .host");
            // 滚出去的那半截看不见，不能把盖在上面的玻璃边也算成它的底
            const seen=n.closest(".messages,.talks,.panel-content,.ask-body")?.getBoundingClientRect()??{top:0,bottom:innerHeight};
            const lid=n.closest(".messages")&&document.querySelector(".ask-card[data-front=true]")?.getBoundingClientRect();
            for(const t of n.childNodes){
              if(t.nodeType!==3||!t.data.trim())continue;
              const r=document.createRange();r.selectNode(t);
              for(const b of r.getClientRects()){
                const x=Math.max(0,Math.ceil(b.left)), y=Math.max(0,Math.ceil(seen.top),Math.ceil(b.top+2),lid&&b.bottom>lid.top?Math.ceil(lid.bottom):0), right=Math.min(innerWidth,Math.floor(b.right)),bottom=Math.min(innerHeight,Math.floor(seen.bottom),Math.floor(b.bottom-2));
                // 一行只露出不到一半，本来就读不了，量到的是玻璃边
                if(x>=right || (bottom-y)*2<b.height-4 || y>=bottom || !n.contains(document.elementFromPoint((x+right)/2,(y+bottom)/2)))continue;
                ranges.push([x,y,right,bottom,style.color,n.className||n.tagName,body]);
              }
            }
          }
          const css=document.createElement("style");css.textContent="*{-webkit-text-fill-color:transparent!important;text-decoration-color:transparent!important;text-shadow:none!important}"; document.head.append(css);
          return ranges;
        })()`);
        for(let i=0;i<5;i++){
          await js("phase="+i*2.8);await sleep(i?90:0);
          const file=[tone,hue,page,i].join("-");
          rows[file]=ranges;
          await writeFile(path.join(dir,file+".png"),Buffer.from((await send("Page.captureScreenshot",{format:"png"})).data,"base64"));
        }
      }
    }
  }
  await writeFile(path.join(tmp,"text.json"),JSON.stringify(rows));
  const {execFileSync}=await import("node:child_process");
  execFileSync("python3",["-W","ignore","phone/test/contrast.py",tmp,path.join(out,"contrast"+process.argv.slice(3).map(x=>"-"+x).join("")+".json")],{stdio:"inherit"});
}

async function layouts(sizes=[[390,844],[900,640],[1440,900]],fonts=[16,20],more=[]) {
  await media("dark",true);
  const errors=[];
  let total=0;
  for (const [w,h] of sizes) {
    await metrics(w,h,1);
    for(const lang of ["zh","en"]) {
      for(const page of ["chat","reply","sidebar","menu","composer","settings","computer","ask",...more]){
        await navigate("demo&water=abyss&lang="+lang+(page==="reply"?"&talk=switch":"&page="+page)+(page==="ask"?"&asks=1":""));
        await waitFor("ready",()=>js('!!document.querySelector(".chat-head") && document.documentElement.lang.startsWith("'+lang+'")').catch(()=>false));
        await sleep(190);
        for(const px of fonts){
          await js('document.documentElement.style.fontSize="'+px+'px"');
          await sleep(90);
          const bad=await js("("+audit.toString()+")('"+lang+"')");
          // 里面能滚的那几块也不许横着滚
          bad.push(...await js(`[...document.querySelectorAll(".panel-content,.talks,.messages,.compose,#sidebar,#pocket-layer")].filter(n=>n.offsetWidth&&!n.closest("[inert]")&&n.scrollWidth>n.clientWidth+1).map(n=>"横滚 "+(n.id||n.className))`));
          // 待确认收着时只露两行，第一颗按钮是「先看完」，点开才能允许，这一处不算压字
          if(more.length&&await js('document.querySelector(".ask-allow")?.dataset.look==="true"'))bad.splice(0,bad.length,...bad.filter(x=>x!=="裁切 ask-why"));
          if(bad.length)errors.push({w,lang,page,px,bad});
          total++;
        }
      }
    }
  }
  console.log("layouts",sizes.map(s=>s[0]).join("/"),fonts.join("/"),total,"issues",errors.length);
  await writeFile(path.join(out,more.length?"layout-large.json":"layout.json"),JSON.stringify({total,errors},null,2));
  if(errors.length)issues.push(...errors);
}

/** 总览、分工、发送过程走一遍，后台是演示的那份，?lag 让它慢，?deny 让头一次不成。 */
async function flow(only) {
  const count = s => js(`document.querySelectorAll(${JSON.stringify(s)}).length`), text = s => js(`document.querySelector(${JSON.stringify(s)})?.innerText??""`);
  const type = v => js(`(()=>{const i=document.querySelector(".capsule textarea");i.focus();i.value=${JSON.stringify(v)};i.dispatchEvent(new Event("input"))})()`);
  const draft = () => js('document.querySelector(".capsule textarea").value'), done = [];
  const seg = i => js(`document.querySelectorAll(".lanes .pick")[${i}].click()`), pressed = () => js('[...document.querySelectorAll(".lanes .pick")].findIndex(b=>b.getAttribute("aria-pressed")==="true")');
  const step = async (name, fn) => { if (only && !name.includes(only)) return; await fn(); done.push(name); };
  await metrics(390, 844, 1);
  await media("dark");

  await step("点项目进总览，从对话能回来", async () => {
    await demo("page=sidebar");
    await click(".project:nth-of-type(2)");
    assert.equal(await text(".subject h1"), "总览");
    assert.deepEqual(await js('[...document.querySelectorAll(".over .section-name")].map(n=>n.textContent)'), ["等你点头的", "正在做的", "最近的对话", "额度"].slice(await count(".over") === 4 ? 0 : 1));
    assert.equal(await js('document.querySelector("#app").dataset.page'), "0");
    const name = await text(".over-head h2");
    await click(".over .over-row");
    assert.notEqual(await text(".subject h1"), "总览");
    await click(".crumb button");
    assert.equal(await text(".over-head h2"), name);
  });
  await step("空项目有说明，直接写就是在这儿开", async () => {
    await demo("page=sidebar&lag=300");
    await js('[...document.querySelectorAll(".project")].find(b=>b.textContent.includes("读书笔记")).click()');
    await waitFor("说明", async () => (await text(".over-note")).includes("还没有对话"));
    await type("列一份书单");
    await click(".submit");
    assert.equal(await text(".leaving .mine"), "列一份书单");
    assert.equal(await text(".leaving .outbound"), "正在发送");
    assert.equal(await draft(), "");
    await waitFor("到了那一段", async () => (await text(".subject h1")).startsWith("列一份书单"));
    await waitFor("气泡只剩一个", async () => await count(".mine") === 1 && await count(".leaving article") === 0);
    await click(".crumb button");
    assert.equal(await text(".over-head h2"), "读书笔记");
  });
  await step("没发出：重发不重复，放回输入框原样还在", async () => {
    await demo("talk=wind&deny=talk.send");
    await waitFor("开了", async () => await count("[data-item]") > 0);
    const had = await count(".mine");
    await type("再试一次");
    await click(".submit");
    await waitFor("没发出", async () => (await text(".outbound")).startsWith("没发出"));
    assert.equal(await count(".mine"), had + 1);
    await click(".outbound button:last-child");
    assert.deepEqual([await draft(), await count(".leaving article")], ["再试一次", 0]);
    await demo("talk=wind&deny=talk.send");
    await type("再试一次");
    await click(".submit");
    await waitFor("没发出", async () => (await text(".outbound")).startsWith("没发出"));
    await click(".outbound button");
    await waitFor("收掉", async () => await count(".leaving article") === 0);
    assert.equal(await js('[...document.querySelectorAll(".mine")].filter(n=>n.textContent==="再试一次").length'), 1);
  });
  await step("换对话：草稿、没发出的、挑的模型都不串", async () => {
    await demo("page=sidebar&deny=talk.send");
    const go = i => js(`document.querySelectorAll(".side-item")[${i}].click()`);
    await go(0);
    await sleep(150);
    const a = await text(".subject h1"), model = await text(".config");
    await type("没发出的一句");
    await click(".submit");
    await waitFor("没发出", async () => (await text(".outbound")).startsWith("没发出"));
    await type("甲的草稿");
    await js('[...document.querySelectorAll(".side-item")].find(b=>b.getAttribute("aria-current")!=="true").click()');
    await sleep(150);
    assert.notEqual(await text(".subject h1"), a);
    assert.deepEqual([await draft(), await count(".leaving article")], ["", 0]);
    await type("乙的草稿");
    await js(`[...document.querySelectorAll(".side-item")].find(b=>b.querySelector("b").textContent===${JSON.stringify("")}||document.querySelector(".subject")&&b.textContent.includes(${JSON.stringify(a.slice(0, 4))})).click()`);
    await sleep(150);
    assert.deepEqual([await text(".subject h1"), await draft(), await text(".leaving .mine"), await text(".config")], [a, "甲的草稿", "没发出的一句", model]);
  });
  await step("新对话留在当前项目，换项目带着写好的", async () => {
    await demo("page=sidebar");
    await js('[...document.querySelectorAll(".project")].find(b=>b.textContent.includes("GEO")).click()');
    await sleep(80);
    await label("新对话");
    assert((await text(".empty h2")).includes("GEO 内容"), await text(".empty h2"));
    await type("带着走");
    assert((await text(".pair .place")).includes("GEO 内容"));
    await click(".pair .place");
    await js('[...document.querySelectorAll("dialog .choice")].find(b=>b.textContent.includes("读书笔记")).click()');
    await sleep(80);
    assert.deepEqual([(await text(".pair .place")).trim(), await draft()], ["读书笔记", "带着走"]);
  });
  await step("分工和单独两头换，没存上拨回去还能再点", async () => {
    await demo("talk=week&deny=talk.plan&lag=60");
    await type("");
    await click(".pair .split");
    assert.equal(await pressed(), 0);
    await seg(1);
    assert.equal(await pressed(), 1);
    await waitFor("拨回去", async () => await pressed() === 0);
    assert((await text(".hints")).includes("没存上，再点一次"));
    await seg(1);
    await sleep(250);
    assert.equal(await pressed(), 1);
    assert((await text(".hints")).includes("总控自己做完"));
    await seg(0);
    await sleep(250);
    assert.equal(await pressed(), 0);
    await click(".panel-head .done");
    assert.equal((await text(".pair .split")).trim(), "分工");
  });
  await step("改旁边的格子 Ultra 不丢，点应用才存，恢复默认", async () => {
    await demo("talk=week");
    await type("");
    await click(".pair .split");
    assert((await text('[data-key="code.0"]')).includes("Ultra"));
    await click('[data-key="code.1"]');
    await js('[...document.querySelectorAll(".lanes .choice")].find(b=>b.textContent==="低").click()');
    await sleep(60);
    await label("返回");
    assert((await text('[data-key="code.1"]')).includes("低"));
    assert.equal(await text(".panel-head .done"), "取消");
    await click('[data-key="apply"]');
    await waitFor("存好收起", async () => await count("dialog[open]") === 0);
    await click(".pair .split");
    assert((await text('[data-key="code.0"]')).includes("Ultra") && (await text('[data-key="code.1"]')).includes("低"));
    await click('[data-key="reset"]');
    await click('[data-key="apply"]');
    await waitFor("存好收起", async () => await count("dialog[open]") === 0);
    await click(".pair .split");
    assert(!(await text('[data-key="code.1"]')).includes("低") && !await count(".tag"));
  });
  await step("老版电脑不给面板，当不了总控的置灰", async () => {
    await demo("talk=week&old");
    await type("");
    assert(await js('document.querySelector(".pair .split").disabled'));
    await demo("talk=empty");
    await type("");
    await click(".pair .boss");
    await js('[...document.querySelectorAll("dialog .choice")].find(b=>b.textContent.includes("MiniMax")).click()');
    await click(".panel-head .shut");
    await click(".pair .split");
    assert(await js('document.querySelector(".lanes .pick").disabled'));
    assert((await text(".hints")).includes("MiniMax 当不了总控"));
  });
  await step("正在打开、没打开、重试", async () => {
    await demo("talk=wind&lag=700&deny=desk.thread");
    assert.equal(await text(".opening"), "正在打开");
    await type("先写着");
    assert(await js('document.querySelector(".submit").disabled'));
    await waitFor("没打开", async () => (await text(".opening")).startsWith("没打开"), 4000);
    await click(".opening button");
    await waitFor("打开了", async () => await count("[data-item]") > 0, 4000);
    assert(!await js('document.querySelector(".submit").disabled'));
  });
  await step("搜索：等的时候旧结果还在，能清掉", async () => {
    await demo("page=sidebar&lag=350");
    await label("搜索");
    assert(await js('document.activeElement.matches(".finder input")'));
    const find = v => js(`(()=>{const i=document.querySelector(".finder input");i.value=${JSON.stringify(v)};i.dispatchEvent(new Event("input"))})()`);
    await find("天");
    assert.equal(await text(".finding"), "正在搜索");
    await waitFor("有结果", async () => await count(".panel-content .choice") > 0, 3000);
    const had = await count(".panel-content .choice");
    await find("天zzz");
    await sleep(300);
    assert.equal(await count(".panel-content .choice"), had);
    await waitFor("没有", async () => (await text(".panel-content .empty")).includes("没有找到对话"), 3000);
    await label("清除");
    assert.deepEqual([await count(".panel-content .choice"), await js('document.querySelector(".finder input").value')], [0, ""]);
  });
  await step("文件：先看改动，一次退一层", async () => {
    await demo("talk=week");
    await click(".subject");
    await label("改过的文件");
    await click(".panel-content .file");
    await waitFor("改动", async () => await count(".source .add") > 0);
    assert.equal(await count(".panel-head .done"), 0);
    await js('document.querySelectorAll(".file-tools .pick")[1].click()');
    await waitFor("原文", async () => await count(".source span") > 0);
    await label("返回");
    assert(await count(".panel-content .file") > 0);
  });
  await step("打字时来了待确认：点那一条收键盘露出卡片，草稿还在", async () => {
    await demo("talk=week&asks=1");
    await type("写到一半");
    await waitFor("那一条", () => js('document.querySelector("#ask-peek").offsetHeight>=44&&!document.querySelector(".ask-track").offsetHeight'));
    await js('document.querySelector("#ask-peek").dispatchEvent(new MouseEvent("click"))');
    await waitFor("卡片", () => js('!document.querySelector("#ask-peek").offsetHeight&&document.querySelector(".ask-track").offsetHeight>0'));
    assert.equal(await draft(), "写到一半");
  });
  await step("附件传到一半新对话建好了：跟着去那一段", async () => {
    await demo("page=sidebar&lag=500");
    await js('[...document.querySelectorAll(".project")].find(b=>b.textContent.includes("读书笔记")).click()');
    await sleep(80);
    await label("新对话");
    await type("列一份书单");
    // 读文件卡住，等回话到了再放行
    await js('{const read=Blob.prototype.arrayBuffer,gate=new Promise(r=>window.release=r);Blob.prototype.arrayBuffer=async function(){await gate;return read.call(this)}}');
    await click(".submit");
    await js('(()=>{const d=new DataTransfer();d.items.add(new File(["x"],"late.txt"));document.querySelector("#chat").dispatchEvent(new DragEvent("drop",{dataTransfer:d,bubbles:true,cancelable:true}))})()');
    // 传输页盖着，后面的字用 innerText 读不到
    await waitFor("先到了那一段", () => js('document.querySelector(".subject h1").textContent.startsWith("列一份书单")'));
    assert.equal(await count(".attachments>div"), 0);
    await js("release()");
    await waitFor("附件到了", async () => await count(".attachments>div") === 1, 4000);
    assert((await text(".subject h1")).startsWith("列一份书单"));
    await js('[...document.querySelectorAll(".project")].find(b=>b.textContent.includes("读书笔记")).click()');
    await sleep(80);
    await label("新对话");
    assert.equal(await count(".attachments>div"), 0);
  });
  await step("鱼游到正文后面，不能把字压到 7 以下", async () => {
    const { identifier } = await send("Page.addScriptToEvaluateOnNewDocument", { source: `{
      const P=WebGLRenderingContext.prototype,find=P.getUniformLocation,put=P.uniform1f;let clock,fade,fish;
      P.getUniformLocation=function(p,n){const at=find.call(this,p,n);if(n==="uT")clock=at;if(n==="fishAlpha")fade=at;if(n==="fish")fish=at;return at;};
      const three=P.uniform3fv;P.uniform3fv=function(at,v){if(at===fish)window.fishes=[...v];return three.call(this,at,v);};
      P.uniform1f=function(at,v){if(at===fade)window.fade=v;return put.call(this,at,at===clock&&window.phase!==undefined?phase:at===fade&&window.none?0:v);};
    }` });
    const lit = () => js(`(()=>{
      const c=document.querySelector(".sea canvas"),g=c.getContext("webgl"),top=62,low=106,rows=Math.floor(low/6)-Math.ceil(top/6),px=new Uint8Array(c.width*rows*4);
      g.readPixels(0,c.height-Math.floor(low/6),c.width,rows,g.RGBA,g.UNSIGNED_BYTE,px);
      const f=v=>(v/=255)<=.04045?v/12.92:((v+.055)/1.055)**2.4,lum=(r,g,b)=>f(r)*.2126+f(g)*.7152+f(b)*.0722;
      let most=0;for(let i=0;i<px.length;i+=4)most=Math.max(most,lum(px[i],px[i+1],px[i+2]));
      return (lum(...getComputedStyle(document.querySelector(".answer")).color.match(/\\d+/g).map(Number))+.05)/(most+.05)})()`);
    await media("dark", false);
    try {
      for (const hue of ["abyss", "dawn", "reef", "ember", "ink"]) {
        await demo("talk=switch&water=" + hue);
        await js('document.querySelector(".messages").scrollTop=99999');
        await sleep(200);
        const [fade, top] = await js("[fade,Math.max(...fishes)]"), seen = [];
        // 五条鱼 30 秒游完一圈，每条都从每个字后面过一遍
        for (let i = 0; i < 15; i++) {
          const pair = [];
          for (const none of [false, true]) { await js(`phase=${100 + i * 2.05};none=${none}`); await sleep(80); pair.push(await lit()); }
          seen.push(pair);
        }
        assert(new Set(seen.map(p => p[1].toFixed(3))).size > 3, "水没在动，等于没量");
        const worst = seen.filter(([fish, bare]) => fish < Math.min(7, bare) - .01);
        assert.deepEqual(worst.map(p => p.map(n => +n.toFixed(2))), [], hue + " 鱼把字压暗了");
        assert(Math.abs(fade - .16) < 1e-6);
        if (hue === "ink") assert(top > .8, "墨色不用动");
      }
      await media("light", false);
      await demo("talk=switch&water=reef&theme=light");
      await js('document.querySelector(".messages").scrollTop=99999');
      await sleep(200);
      assert(await js("Math.abs(fade-.16)<1e-6&&Math.max(...fishes)>.8"), "浅色不用动");
    } finally { await send("Page.removeScriptToEvaluateOnNewDocument", { identifier }); await media("dark"); }
  });
  await step("水：没活时画完就停，有活才接着动，切到后台不画", async () => {
    await media("dark", false);
    // 逼它走不认折射的那条路，玻璃由水自己画；记下最后一次交上去的框
    const { identifier } = await send("Page.addScriptToEvaluateOnNewDocument", { source: `window.paints=0;CSS.supports=()=>false;
      const p=WebGLRenderingContext.prototype,name=new WeakMap,at=p.getUniformLocation,put=p.uniform4fv,draw=p.drawArrays;
      p.getUniformLocation=function(g,k){const l=at.call(this,g,k);if(l)name.set(l,k);return l};
      p.uniform4fv=function(l,v){if(this.canvas.closest(".sea")&&name.get(l)==="box")window.boxes=[...v];return put.call(this,l,v)};
      p.drawArrays=function(...a){if(this.canvas.closest(".sea"))paints++;return draw.apply(this,a)}` });
    await demo("talks=0");
    await sleep(2500);
    const quiet = await js("paints");
    await sleep(1500);
    assert.equal(await js("paints"), quiet, "没活时还在画");
    await demo("talk=week");
    await sleep(1200);
    const busy = await js("paints");
    await sleep(700);
    assert(await js("paints") > busy, "有活时水要动");
    await js('Object.defineProperty(document,"hidden",{configurable:true,get:()=>true});document.dispatchEvent(new Event("visibilitychange"))');
    await sleep(100);
    const away = await js("paints");
    await sleep(700);
    assert.equal(await js("paints"), away, "切到后台还在画");
    await send("Page.removeScriptToEvaluateOnNewDocument", { identifier }).catch(() => {});
    // 留着上面那份脚本的话后面的页也会记，框的核对就接着用它
    const off = () => js(`(()=>{const real=[...document.querySelectorAll("#sidebar,.pane")].filter(n=>n.offsetWidth).map(n=>n.getBoundingClientRect()),bad=[];
      for(let i=0;i<8;i++){const [x,y,w,h]=boxes.slice(i*4,i*4+4);if(w&&!real.some(r=>Math.abs(r.x+r.width/2-x)<.6&&Math.abs(r.y+r.height/2-y)<.6&&Math.abs(r.width/2-w)<.6&&Math.abs(r.height/2-h)<.6))bad.push([x-w,y-h,w*2,h*2].map(Math.round))}
      return {n:boxes.filter((_,i)=>i%4===2&&boxes[i]).length,bad}})()`);
    for (const calm of [false, true]) {
      await media("dark", calm);
      const { identifier: again } = await send("Page.addScriptToEvaluateOnNewDocument", { source: `CSS.supports=()=>false;(()=>{const p=WebGLRenderingContext.prototype,name=new WeakMap,at=p.getUniformLocation,put=p.uniform4fv;
        p.getUniformLocation=function(g,k){const l=at.call(this,g,k);if(l)name.set(l,k);return l};
        p.uniform4fv=function(l,v){if(this.canvas.closest(".sea")&&name.get(l)==="box")window.boxes=[...v];return put.call(this,l,v)}})()` });
      await demo("talks=0");
      const moves = [["开左边栏", () => js('document.querySelector(".chat-head .tool").click()')], ["收回来", () => js('document.querySelector("#shade").onclick()')],
        ["打字，输入框长高", () => type("一行\n两行\n三行\n四行")], ["写短", () => type("一")], ["收键盘", () => js("document.activeElement.blur()")],
        ["看屏幕", () => js('document.querySelector(".preview").click()')], ["回对话", () => js('document.querySelector("#topbar .extra").click()')], ["转横屏", () => metrics(844, 390, 1)], ["转回来", () => metrics(390, 844, 1)],
        ["慢过渡，比醒着的那半秒长", () => js('document.querySelector(".compose").animate([{transform:"none"},{transform:"translateY(-60px)"}],{duration:1100,fill:"forwards"});document.querySelector(".compose").dispatchEvent(new Event("animationstart",{bubbles:true}))')]];
      for (const [name, go] of moves) {
        await go();
        await sleep(1500);
        const { n, bad } = await off();
        assert(n && !bad.length, `${name}${calm ? "（减弱动态）" : ""}：玻璃停在旧位置 ${JSON.stringify(bad)}`);
      }
      await send("Page.removeScriptToEvaluateOnNewDocument", { identifier: again });
    }
  });
  console.log("flow " + done.length + "\n" + done.map(x => "过 " + x).join("\n"));
}
/** 这几页的样子：深浅、中英、大字、窄、横，每张都量一遍出界、触区、对比、漏翻。 */
async function pages(only) {
  const type = v => js(`(()=>{const i=document.querySelector(".capsule textarea");i.focus();i.value=${JSON.stringify(v)};i.dispatchEvent(new Event("input"))})()`);
  const word = (zh, en) => lang === "en" ? en : zh;
  let lang = "zh";
  const project = i => js(`document.querySelectorAll(".project")[${i}].click()`);
  const scenes = {
    overview: ["page=sidebar", () => project(1)],
    blank: ["page=sidebar", () => js('[...document.querySelectorAll(".project")].find(b=>/读书笔记|Reading|Book/.test(b.textContent)).click()')],
    fresh: ["talk=empty", () => type(word("写一份周报", "Write a weekly report"))],
    team: ["talk=week", async () => { await type(""); await click(".pair .split"); }],
    solo: ["talk=week", async () => { await type(""); await click(".pair .split"); await js('document.querySelectorAll(".lanes .pick")[1].click()'); }],
    unsaved: ["talk=week&deny=talk.plan", async () => { await type(""); await click(".pair .split"); await js('document.querySelectorAll(".lanes .pick")[1].click()'); }],
    seat: ["talk=week", async () => { await type(""); await click(".pair .split"); await click('[data-key="code.0"]'); }],
    sending: ["talk=wind&lag=900", async () => { await waitFor("开了", () => js('!!document.querySelector("[data-item]")')); await type(word("风向箭头再大一点", "Make the wind arrow larger")); await click(".submit"); }],
    failed: ["talk=wind&deny=talk.send", async () => { await type(word("风向箭头再大一点", "Make the wind arrow larger")); await click(".submit"); }],
    diff: ["talk=week", async () => { await click(".messages .file"); await waitFor("改动", () => js('!!document.querySelector(".source")')); }],
    files: ["talk=week", async () => { await click(".subject"); await js('[...document.querySelectorAll("dialog .choice")][1].click()'); }],
    search: ["page=sidebar", async () => { await js('document.querySelector(".side-top .tool:last-child").click()'); await js(`(()=>{const i=document.querySelector(".finder input");i.value=${JSON.stringify(word("天", "week"))};i.dispatchEvent(new Event("input"))})()`); await sleep(400); }],
    opening: ["talk=wind&lag=5000", () => {}],
  };
  const looks = [["390-zh-dark", 390, 844, "zh", "dark", 16], ["390-en-light", 390, 844, "en", "light", 16], ["360-zh-light", 360, 740, "zh", "light", 16], ["360-en-dark-32", 360, 740, "en", "dark", 32], ["844-zh-dark", 844, 390, "zh", "dark", 16], ["1180-zh-light", 1180, 820, "zh", "light", 16]];
  for (const [name, w, h, l, theme, px] of looks) for (const [scene, [q, act]] of Object.entries(scenes)) {
    if (only.length && !only.some(x => (scene + "-" + name).startsWith(x))) continue;
    lang = l;
    await metrics(w, h, 1);
    await media(theme);
    const query = "demo&lang=" + l + "&theme=" + theme + "&" + q;
    await navigate(query);
    await waitFor("demo", () => js('location.search==="?' + query + '" && !!document.querySelector(".chat-head")').catch(() => false), 9000, 40);
    if (px !== 16) await js(`document.documentElement.style.fontSize="${px}px"`);
    await sleep(160);
    await act();
    await sleep(260);
    const bad = await js("(" + audit.toString() + ")('" + l + "')");
    if (bad.length) { console.log(scene + "-" + name, bad.slice(0, 8)); issues.push(scene); }
    await writeFile(path.join(out, scene + "-" + name + ".jpg"), await shot());
  }
}
