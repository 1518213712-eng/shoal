// 仅用于本机 stage 演示。用 Chrome 的调试接口在页面里注入同样的 21 段对话。
import { tsImport } from "tsx/esm/api";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { WebSocket } from "ws";

function fixture() {
  const socket = Object.getOwnPropertyDescriptor(WebSocket.prototype, "onmessage");
  Object.defineProperty(WebSocket.prototype, "onmessage", {
    set(fn) {
      socket.set.call(this, (event) => {
        const p = JSON.parse(event.data);
        if (p.t !== "hello") return fn(event);
        const project = p.state.talks.find((x) => x.state === "work").project;
        const base = p.state.talks.find((x) => x.project === project && !x.from && !x.gone && x.state === "done");
        for (let i = 0; i <= 20; i++) {
          p.state.talks.push({
            ...base,
            id: "bench" + i,
            title: "bench" + i,
            ses: [],
            jobs: [],
            marks: [],
            touched: Date.now() + i,
          });
        }
        fn(new MessageEvent("message", { data: JSON.stringify(p) }));
      });
    },
  });
  const original = fetch;
  window.fetch = (url, options) => {
    if (url === "/api/talk.find") {
      const hit = { talk: "bench20", item: "bench20-23", at: Date.now(), who: "claude", text: "bench20 23" };
      return Promise.resolve(Response.json({ hits: [hit], more: false, talks: 1 }));
    }
    if (url === "/api/thread") {
      const { id } = JSON.parse(options.body);
      if (id.startsWith("bench"))
        return Promise.resolve(
          Response.json({
            items: Array.from({ length: id === "bench20" ? 600 : 40 }, (_, i) => ({
              id: id + "-" + i,
              at: Date.now() - 100000 + i,
              t: i % 2 ? "say" : "me",
              text: id + " " + i + " **摘要** " + "这是一段用来测试页面的文字。".repeat(12),
            })),
          }),
        );
    }
    return original(url, options);
  };
}
const port = Number(process.argv[2]);
if (!port || [4790, 4791, 4793, 4795].includes(port)) throw Error("请输入演示端口");
const { hire } = await tsImport("../../../hub/src/own", import.meta.url);
const dir = await mkdtemp(join(tmpdir(), "shoal-perf-"));
const chrome = hire(process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", [
  "--headless=new",
  "--no-sandbox",
  "--no-first-run",
  "--remote-debugging-port=0",
  "--user-data-dir=" + dir,
  "about:blank",
], { stdio: ["ignore", "ignore", "pipe"] });
const timeout = setTimeout(() => chrome.kill(), 45000);
let ws;
try {
  const debug = await new Promise((resolve, reject) => {
    chrome.stderr.on("data", (buf) => {
      const match = String(buf).match(/127\.0\.0\.1:(\d+)\//);
      if (match) resolve(match[1]);
    });
    chrome.once("exit", () => reject(Error("Chrome 已退出")));
  });
  const tabs = await (await fetch("http://127.0.0.1:" + debug + "/json/list")).json();
  ws = new WebSocket(tabs.find((x) => x.type === "page").webSocketDebuggerUrl);
  await new Promise((resolve) => ws.once("open", resolve));
  let id = 0;
  const cdp = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const key = ++id;
      function receive(raw) {
        const m = JSON.parse(raw);
        if (m.id !== key) return;
        ws.off("message", receive);
        m.error ? reject(Error(m.error.message)) : resolve(m.result);
      }
      ws.on("message", receive);
      ws.send(JSON.stringify({ method, id: key, params }));
    });
  const read = async (expression) => {
    const r = await cdp("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw Error(r.exceptionDetails.exception.description);
    return r.result.value;
  };
  const measure = async (label) => {
    await sleep(650);
    await cdp("HeapProfiler.collectGarbage");
    const { usedSize } = await cdp("Runtime.getHeapUsage");
    console.log(label, usedSize, "bytes", (await cdp("Memory.getDOMCounters")).nodes, "nodes");
    return usedSize;
  };
  await cdp("Page.enable");
  await cdp("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await cdp("Page.addScriptToEvaluateOnNewDocument", { source: "(" + fixture + ")()" });
  await cdp("Page.navigate", { url: "http://127.0.0.1:" + port + "/?demo#key=" + "s".repeat(40) });
  await sleep(1800);
  await read('document.querySelector("#side [data-act=old]")?.click()');
  const warm = process.argv.includes("--warm");
  if (warm) {
    await read('document.querySelector("#side [data-act=talk][data-id=bench0]").click()');
    await sleep(800);
    await read('document.querySelector("#side [data-act=new]").click()');
  }
  const initial = await measure(warm ? "预热后首页" : "首页");
  for (let i = 0; i <= 20; i++) {
    if (i === 20) {
      await read('document.querySelector("#side [data-act=new]").click()');
      const ratio = (await measure("返回")) / initial;
      console.log("返回首页堆占比", ratio.toFixed(4), ratio <= 1.1 ? "PASS" : "FAIL");
      if (process.argv.includes("--check") && ratio > 1.1) process.exitCode = 1;
    }
    await read('document.querySelector("#side [data-act=talk][data-id=bench' + i + ']").click()');
    // 机器忙时读取会慢，等到内容出来为止，不按固定时间判失败。
    const inside = () => read('document.querySelector("#talk").innerText.includes("bench' + i + ' ")');
    for (let n = 0; n < 60 && !(await inside()); n++) await sleep(50);
    if (!(await inside())) throw Error("未进入对话 " + i);
  }
  const distance = () =>
    read('(()=>{const c=document.querySelector("#chat");return c.scrollHeight-c.scrollTop-c.clientHeight})()');
  await sleep(350);
  const initialGap = await distance();
  for (let i = 0; i < 4; i++) await read('document.querySelector("[data-act=olderItems]").click()');
  await measure("600 条");
  const afterPrepend = await distance();
  console.log("距底部 px", initialGap, afterPrepend);
  const longTasks = await read(`(async()=>{
    const tasks=[], sc=document.querySelector("#chat");
    const obs=new PerformanceObserver(list=>tasks.push(...list.getEntries().map(x=>x.duration)));
    obs.observe({type:"longtask"});
    for(let i=0;i<=240;i++){
      sc.scrollTop=Math.abs(120-i)/120*(sc.scrollHeight-sc.clientHeight);
      await new Promise(requestAnimationFrame);
    }
    await new Promise(resolve=>setTimeout(resolve,120));
    obs.disconnect();
    return tasks;
  })()`);
  console.log("滚动长任务 ms", longTasks);
  if (longTasks.some((ms) => ms > 50)) process.exitCode = 1;
  if (process.argv.includes("--check")) {
    if (initialGap > 3 || Math.abs(afterPrepend - initialGap) > 3) throw Error("加载历史后位置变化");
    const ok = await read(`(async()=>{
      const one = s => document.querySelector(s);
      const wait = ms=>new Promise(r=>setTimeout(r,ms));
      const sc=one("#chat");
      sc.scrollTop = 0;
      await wait(300);
      one("#jumpLatest").click();
      await wait(450);
      const bottom = sc.scrollHeight-sc.scrollTop-sc.clientHeight < 3;
      const img = one("#talk .receipt img.logo");
      const icon = img?.naturalWidth>0;
      const sel=getSelection(), range=new Range();
      range.selectNodeContents(one('#talk [data-k="bench20-599"]'));
      sel.removeAllRanges(); sel.addRange(range);
      const selection=sel.toString().includes("bench20 599");
      let copy=false;
      Object.defineProperty(navigator, "clipboard", {value:{writeText: async t=>{copy=t.includes("bench20 599")}}});
      one('#talk [data-act=copyReply][data-id="bench20-599"]').click();
      one("#side [data-act=new]").click();
      one("#side [data-act=find]").click();
      const field=one("#fq");
      field.value="bench20 23";field.dispatchEvent(new Event("input"));
      await wait(600);
      one("#fl [data-n]").click();
      await wait(750);
      const target=one('#talk [data-k="bench20-23"]');
      const rect=target?.getBoundingClientRect(), area=sc.getBoundingClientRect();
      const search=!!rect && rect.bottom>area.top && rect.top<area.bottom;
      one("#side [data-act=new]").click();
      const released=!CSS.highlights.has("found");
      return {bottom,icon,selection,copy,search,released};
    })()`);
    console.log(ok);
    if (!Object.values(ok).every(Boolean)) throw Error("长对话交互检查失败");
  }
} finally {
  ws?.terminate();
  clearTimeout(timeout);
  chrome.kill();
  await sleep(200);
  await rm(dir, { force: true, recursive: true, maxRetries: 3 });
}
