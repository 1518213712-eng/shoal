// nice -n 10 node phone/test/real.mjs check | layout [宽 …]
// 真实数据才会露出来的毛病，对着 ?demo&case=… 那几份走一遍。编号是 dist/audit/real/结果.md 里从上往下数的第几条。
import { strict as assert } from "node:assert";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CdpClient, evalIn, launchChrome, sleep, waitFor } from "./chrome.mjs";

const dist = process.env.DIST || path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../dist"), types = { ".woff2": "font/woff2", ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8" };
const server = http.createServer(async (req, res) => {
  const name = path.basename(new URL(req.url, "http://x").pathname) || "index.html";
  try { const body = await readFile(path.join(dist, name.endsWith(".woff2") ? "f" : "", name)); res.writeHead(200, { "Content-Type": types[path.extname(name)] ?? "application/octet-stream" }); res.end(body); }
  catch { res.writeHead(204); res.end(); }
});
await new Promise(ok => server.listen(0, "127.0.0.1", ok));
const tmp = await mkdtemp(path.join(os.tmpdir(), "real-")), chrome = await launchChrome(tmp, []), cdp = new CdpClient(chrome.wsUrl);
await cdp.connect();
const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" }), { sessionId: sid } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
const js = x => evalIn(cdp, sid, x), send = (m, a = {}) => cdp.send(m, a, sid), issues = [];
cdp.on(sid, "Runtime.exceptionThrown", e => issues.push("exception " + e.exceptionDetails.exception?.description?.slice(0, 200)));
cdp.on(sid, "Runtime.consoleAPICalled", e => { if (e.type === "error") issues.push("console error"); });
await send("Runtime.enable");
await send("Page.enable");
const size = (width, height) => send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: true });
const media = value => send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value }, { name: "prefers-reduced-motion", value: "reduce" }] });
let visits = 0;
const go = async (q, lang = "zh") => {
  const mark = "v=" + ++visits;
  await send("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?demo&lang=${lang}&${q}&${mark}` });
  await waitFor(q, () => js(`location.search.endsWith(${JSON.stringify(mark)})&&!!document.querySelector(".chat-head")&&document.documentElement.lang.startsWith("${lang}")`).catch(() => false), 6000, 30);
  await sleep(260);
};
const q = s => `document.querySelector(${JSON.stringify(s)})`;
const text = s => js(`${q(s)}?.innerText??null`), all = (s, f = "n.innerText") => js(`[...document.querySelectorAll(${JSON.stringify(s)})].map(n=>${f})`);
const click = async (s, n = 0) => { await waitFor(s, () => js(`!!document.querySelectorAll(${JSON.stringify(s)})[${n}]`), 2500, 30); await js(`document.querySelectorAll(${JSON.stringify(s)})[${n}].click()`); await sleep(110); };
const type = (s, v) => js(`(()=>{const x=${q(s)};x.value=${JSON.stringify(v)};x.dispatchEvent(new Event("input"))})()`);
const has = (whole, ...parts) => { for (const p of parts) assert(whole?.includes(p), `少了「${p}」：${whole?.slice(0, 300)}`); };
const real = "case=real&asks=0";

const checks = {
  async "1 待确认卡顶只听电脑的"() {
    await go("case=real");
    assert.deepEqual(await all(".ask-from", "[...n.querySelectorAll('.ask-by,.ask-who,.ask-project')].filter(x=>!x.hidden).map(x=>x.textContent)"),
      [["Claude 派发给", "Codex", "写七天天气卡片"], ["Claude 派发给", "Codex", "检查预报数据"], ["Claude 派发给", "Codex", "天气小站"]]);
  },
  async "2 18 缺项目、缺 AI、没登录"() {
    for (const [kind, title, hint] of [["project", "先在电脑上建一个项目", "点左边栏「项目」旁的加号"], ["member", "电脑上还没有能用的 AI", "在「设置」里安装或登录"], ["login", "Claude 要在电脑上重新登录", ""]]) {
      await go("case=" + kind);
      has(await text(".messages"), title, hint);
      await type("#chat textarea", "hello");
      assert(await js(q(".submit") + ".disabled"), kind + " 还能发");
    }
  },
  async "4 11 附件和回复里的文件"() {
    await go(real);
    await waitFor("look", () => js(`!!${q("[data-path='docs/topics.md'].link")}`), 2000, 40);
    assert.deepEqual(await all(".answer [data-path]", "[n.dataset.path,n.classList.contains('link')]"), [["src/home/WeekCard.tsx", true], ["docs/topics.md", true], ["dist/weather.zip", true], ["notes/missing.md", false]]);
    assert(!(await all(".file", "n.innerText")).some(x => x.includes("example.com")));
    for (const [s, said] of [["[data-path='dist/weather.zip']", "这种文件手机上看不了，可以存到手机"], [".messages .file", "文件已经不在了"]]) {
      await click(s);
      await sleep(120);
      has(await text(".panel-content"), said);
      // 不在了的存也存不成
      assert.equal((await all(".panel-content button")).includes("存到手机"), !said.startsWith("文件已经"));
      await click(".panel-head .done");
    }
    await click("[data-path='docs/topics.md']");
    await sleep(120);
    assert(await js(`!!${q(".panel-content .source")}`));
  },
  async "5 6 28 五种状态、总数"() {
    await go(real);
    const sum = "3 已交回 · 1 在做 · 1 等你确认 · 1 等额度 · 3 没做完";
    assert.equal(await text(".team-head .sub"), sum);
    assert.equal(await js(`${q(".subject .kin")}.getAttribute("aria-label")`), sum);
    assert.equal((await all(".messages .job")).length, 4);
    await click(".jobs>.fold");
    assert.deepEqual(await all(".messages .job", "n.dataset.stand"), ["work", "back", "ask", "held", "lost", "lost", "lost", "back", "back"]);
    const lines = await all(".messages .job .result");
    has(lines[4], "额度已用尽"); has(lines[5], "已手动停止"); has(lines[6], "发生错误");
    has(await text(".twins"), "挑一挑七天卡片的设计", "2 个并行处理");
    // 五种状态的记号和颜色都不一样
    const marks = await all(".messages .job .result", "(n.firstChild.className+(n.querySelector('path')?.getAttribute('d')??''))");
    assert.equal(new Set(marks.slice(0, 5)).size, 5);
    await go(real + "&page=sidebar");
    assert.equal((await text(".tally .sub")).replace(/\n/g, ""), sum);
    await click(".children .fold");
    await sleep(120);
    assert.equal((await text(".tally .sub")).replace(/\n/g, ""), sum);
    assert.equal((await all(".child")).length, 9);
    assert.equal((await all(".child[data-stand=back] .glyph")).length, 3);
    assert.deepEqual(await all(".child", "n.getAttribute('aria-label').split(', ').slice(1).join()"), ["在做", "已交回", "待确认", (await all(".child", "n.querySelector('.sub>span')?.textContent??''"))[3], "额度已用尽", "已手动停止", "发生错误", "已交回", "已交回"]);
    await click(".machine");
    await sleep(200);
    has(await text(".danger"), "会中断 3 件");
  },
  async "7 步骤输出没有控制符，每步有动作、对象、成败"() {
    await go(real);
    assert.equal(await js(`${q(".sum")}.getAttribute("aria-label")`), "读 1 个文件 · 改 1 个文件 · 运行 1 条命令, 1 步失败");
    await click(".sum");
    const lines = await all(".messages .steps .step", "n.innerText.replace(/\\s+/g,' ').trim()");
    assert.deepEqual(lines, ["读取 src/home/WeekCard.tsx", "修改 src/home/WeekCard.tsx", "运行 npm test WeekCard 此步骤失败"]);
    assert.equal(await text(".messages .output"), "ERROR\nExpected 7, received 5");
  },
  async "9 10 旁注、问答、记忆、小结"() {
    await go(real);
    const asides = await all(".aside");
    for (const s of ["更早的 37 条没有读进来", "已载入共同记忆：2 条、3 个文件，承接「为什么不用网格自动排」的结论", "上下文已自动压缩", "上下文已满，已带上前文结论新开对话", "应用曾中途退出，已自动继续", "Grok 额度已用尽，已由 Claude 接替", "总控调整为 Claude · Opus 5.5，推理强度很高", "已记入共同记忆：能拿到七天的逐日预报。", "未记入共同记忆", "已中断", "耗时 1 小时 3 分，派发 9 项任务，修改 2 个文件"])
      assert(asides.some(x => x.trim() === s), "少了 " + s);
    assert.equal(asides[0], "更早的 37 条没有读进来");
    assert.equal((await text(".picked")).replace(/\s+/g, " "), "Codex 询问 七天的卡片放在哪儿？ 你的回复首页最上面");
  },
  async "12 搜到派出去的活里那条"() {
    for (const [word, given] of [["Entry 3", true]]) {
      await go(real + "&page=sidebar");
      await click(".side-top .tool:last-child");
      await type("input[type=search]", word);
      await click("dialog .choice");
      await waitFor("flash", () => js(`!!${q(".flash")}`), 3000, 20);
      assert.equal((await text(".flash")).startsWith(word), given);
      const at = await js(`(()=>{const a=${q(".flash")}.getBoundingClientRect(),b=${q(".panel-content")}.getBoundingClientRect();return a.top>=b.top&&a.bottom<=b.bottom})()`);
      assert(at, "没滚到看得见的地方");
    }
    // 太久远的：翻一阵停下说一声，点「继续」接着翻
    await go("count=2000&page=sidebar");
    await click(".side-top .tool:last-child");
    await type("input[type=search]", "2 · ");
    await click("dialog .choice");
    await waitFor("seek", () => js(`!!${q(".seek button")}`), 12000, 60);
    has(await text(".seek"), "更早的记录未载入", "继续", "取消");
    await click(".seek button", 1);
    assert.equal(await js(`!!${q(".seek")}`), false);
  },
  async "13 一批活的顺序、去重、折叠"() {
    await go(real);
    await click(".jobs>.fold");
    assert.deepEqual((await all(".messages .job", "n.querySelector('.task')?.textContent")).slice(0, 7), ["写七天天气卡片", "查接口一次最多给几天", "检查预报数据", "重写七天预报组件与单元测试", "审查窄屏排布与断网兜底", "核对多天预报接口字段与限流", "分析首屏打包体积与代码拆分"]);
  },
  async "14 项目按最近有动静排"() {
    await go(real + "&page=sidebar");
    assert.deepEqual(await all(".project", "n.getAttribute('aria-label')"), ["全部", "天气小站", "读书笔记", "GEO 内容"]);
  },
  async "15 24 计时和时间"() {
    await go(real);
    has(await text(".subject"), "1:03:");
    has(await js(`[...document.querySelectorAll(".author")].at(-1).innerText`), "1:03:");
    assert(/\d\d:\d\d/.test(await js(`[...document.querySelectorAll(".author")].at(0).innerText`)));
  },
  async "16 跨天的恢复时间"() {
    for (const zone of ["Asia/Singapore", "America/Los_Angeles"]) {
      await send("Emulation.setTimezoneOverride", { timezoneId: zone });
      await go(real + "&talk=held");
      const want = await js(`(()=>{const d=new Date(Date.now()+36*3600000);return d.getMonth()+1+" 月 "+d.getDate()+" 日 "+String(d.getHours()).padStart(2,"0")})()`);
      has(await text(".breakpoint"), "等待额度恢复", "预计 " + want, "届时自动接着做", "现在接着做", "不等了");
      await go(real);
      has((await all(".messages .job"))[3], "等待额度恢复，预计 " + want);
    }
    await send("Emulation.setTimezoneOverride", { timezoneId: "" });
  },
  async "17 长名字不盖掉身份和计时"() {
    await go(real + "&talk=long");
    assert(await js(`(()=>{const b=${q(".subject")}.getBoundingClientRect();return [...document.querySelectorAll(".subject .sub>*")].every(n=>n.getBoundingClientRect().right<=b.right)&&${q(".boss-name")}.scrollWidth>${q(".boss-name")}.clientWidth})()`));
    has(await text(".subject"), "总控", "1:03:");
  },
  async "19 20 断点写原因，等你点头时能停"() {
    await go(real + "&talk=paused");
    has(await text(".breakpoint"), "网络中断", "ECONNRESET", "接着做");
    assert(!(await text(".breakpoint")).includes("不等了"));
    assert.equal((await all(".broken")).length, 1);
    for (const at of ["", "&talk=held"]) {
      await go(real + at);
      assert.equal(await js(`${q(".submit")}.getAttribute("aria-label")`), "停止");
      await click(".subject");
      has(await text(".panel-content"), "停止");
    }
  },
  async "21 22 23 过程页：往前翻、跟着更新、认得出是谁说的"() {
    await go(real);
    await click(".messages .job");
    await sleep(150);
    assert.equal((await all(".flow [data-item]")).length, 40);
    await js(`${q(".panel-content>.action")}.click()`);
    await sleep(150);
    assert.equal((await all(".flow [data-item]")).length, 80);
    has(await text(".flow"), "任务要求");
    has(await js(`[...document.querySelectorAll(".flow>.line")].at(-1).innerText`), "Codex");
    assert(await js(`${q(".flow .brief")}.innerText.startsWith("首页太挤了")`));
  },
  async "25 26 27 不认识的跳过，不露 undefined"() {
    for (const lang of ["zh", "en"]) for (const page of ["", "&page=sidebar", "&talk=long"]) {
      await go(real + page, lang);
      await js(`${q(".sum")}?.click()`);
      const body = await js("document.body.innerText");
      for (const bad of ["undefined", "NaN", "[object", "future", "[31m"]) assert(!body.includes(bad), lang + page + " 露出 " + bad);
    }
    await go(real);
    has(await text(".messages"), "分好了，几件同时做，交回来我再看。");
  },
  async "29 强度各有各的名字"() {
    await go(real + "&page=sidebar");
    has(await text(".child"), "很高");
  },
  async "老版电脑退回原来的样子"() {
    await go("old&talk=switch");
    assert(!(await js("document.body.innerText")).includes("undefined"));
    assert.equal((await all(".answer .link")).length > 0, true, "改过的文件还能点");
    await go("old");
    has(await text(".team-head"), "2 已交回 · 3 在做");
    await go("old&talk=cut");
    has(await text(".breakpoint"), "断点", "接着做");
  },
  async "另 1 滚出去再回来高度不变"() {
    await go("count=300");
    await sleep(400);
    const height = () => js(`${q("[data-item='4']")}?.getBoundingClientRect().height??null`), before = await height();
    assert(before);
    await js(`${q(".messages")}.scrollTop=0`); await sleep(120);
    for (let i = 0; i < 40 && await height() !== null; i++) { await js(`${q(".messages")}.scrollTop=0`); await sleep(80); }
    assert.equal(await height(), null, "没滚出去");
    // 高度是挂上去那一刻当场量的，量完一帧之内就不该再变
    const seen = await js(`(async()=>{const p=${q(".messages")};p.scrollTop=p.scrollHeight;const out=[];for(let i=0;i<12;i++){await new Promise(requestAnimationFrame);const n=${q("[data-item='4']")};if(n)out.push(n.getBoundingClientRect().height)}return out})()`);
    assert(seen.length > 3 && seen.every(h => h === before), JSON.stringify([before, seen]));
  },
  async "另 2 最大字号下提示字不切、不和演示数据叠"() {
    for (const [w, h] of [[320, 740], [390, 844]]) for (const lang of ["zh", "en"]) {
      await size(w, h);
      await go("talk=empty", lang);
      await js('document.documentElement.style.fontSize="32px"');
      await sleep(200);
      const r = await js(`(()=>{const i=${q(".capsule textarea")},b=${q(".capsule")}.getBoundingClientRect(),s=${q("#sample")}.getBoundingClientRect();return [i.scrollHeight<=i.clientHeight+1,b.bottom<=s.top+1]})()`);
      assert.deepEqual(r, [true, true], w + lang);
    }
    await size(390, 844);
  },
};

/** 中英、深浅、几种宽、字号到两倍：不截断、不出边、没有横着滚的。 */
async function layout(widths) {
  const scenes = {
    ask: ["case=real"], top: [real, `${q(".messages")}.scrollTop=0`], jobs: [real, `document.querySelectorAll(".jobs>.fold")[0].click()`], steps: [real, `${q(".sum")}.click()`],
    paused: [real + "&talk=paused"], held: [real + "&talk=held"], long: [real + "&talk=long"], project: ["case=project"], member: ["case=member"], login: ["case=login"],
    side: [real + "&page=sidebar"], process: [real, `document.querySelectorAll(".messages .job")[1].click()`], file: [real, `${q(".messages .file")}.click()`],
  };
  let n = 0; const bad = [];
  for (const w of widths) for (const tone of ["dark", "light"]) {
    await size(w, w < 700 ? 780 : 1100); await media(tone);
    for (const lang of ["zh", "en"]) for (const [name, [query, act]] of Object.entries(scenes)) {
      await go(query, lang);
      if (act) { await js(act + ";void 0"); await sleep(120); }
      for (const px of [16, 32]) {
        await js(`document.documentElement.style.fontSize="${px}px"`);
        await sleep(110);
        const found = await js(`(()=>{const out=[],host=document.querySelector("dialog[open]")||document.querySelector("#app");
          if(document.documentElement.scrollWidth>innerWidth)out.push("整页横滚");
          for(const n of host.querySelectorAll("*")){
            if(!(n instanceof HTMLElement)||!n.offsetWidth||n.closest("[inert],[hidden],.ask-card[data-front=false],#surface,.cells,.ime-input,.turn-hint"))continue;
            const r=n.getBoundingClientRect(),s=getComputedStyle(n),name=n.id||n.className||n.tagName;
            if(r.left<-.6||r.right>innerWidth+.6)out.push("出边 "+name);
            if(n.scrollWidth>n.clientWidth+1&&n.matches(".messages,.talks,.panel-content,.compose,.output"))out.push("横滚 "+name);
            const own=[...n.childNodes].some(x=>x.nodeType===3&&x.data.trim());
            if(own&&s.textOverflow!=="ellipsis"&&!n.matches(".ask-detail[data-cut=true],.ask-why")&&(n.scrollWidth>n.clientWidth+1&&s.overflowX!=="visible"||n.scrollHeight>n.clientHeight+1&&s.overflowY==="hidden"))out.push("截断 "+name);
            if(${JSON.stringify(lang)}==="en"&&own&&/\\p{Script=Han}/u.test(n.textContent))out.push("中文 "+name);
          }
          // 同一行里的几样不许压在一起
          for(const line of host.querySelectorAll(".line,.team-head,.aside,.picked dt,.subject .sub,.twins")){
            const l=[...line.children].filter(x=>x.offsetWidth&&getComputedStyle(x).position!=="absolute").map(x=>x.getBoundingClientRect());
            for(let i=0;i<l.length;i++)for(let j=i+1;j<l.length;j++)if(Math.min(l[i].right,l[j].right)-Math.max(l[i].left,l[j].left)>1&&Math.min(l[i].bottom,l[j].bottom)-Math.max(l[i].top,l[j].top)>1)out.push("重叠 "+line.className);
          }
          return [...new Set(out)]})()`);
        n++;
        if (found.length) bad.push([w, tone, lang, name, px, found.slice(0, 5)]);
      }
    }
  }
  console.log("real layouts", widths.join("/"), n, "issues", bad.length);
  for (const b of bad.slice(0, 24)) console.log(JSON.stringify(b));
  if (bad.length) process.exitCode = 1;
}
try {
  await size(390, 844);
  await media("dark");
  const [task = "check", ...rest] = process.argv.slice(2);
  if (task === "layout") await layout(rest.length ? rest.map(Number) : [320, 390, 820]);
  else for (const [name, fn] of Object.entries(checks)) {
    if (rest.length && !rest.some(x => name.startsWith(x))) continue;
    try { await fn(); console.log("过 ", name); }
    catch (e) { console.log("没过", name, "\n   ", String(e.message).slice(0, 700)); process.exitCode = 1; }
    finally { await media("dark"); }
  }
} finally {
  console.log("browser issues", issues.slice(0, 5));
  if (issues.length) process.exitCode = 1;
  cdp.close(); chrome.proc.kill("SIGTERM"); server.close(); server.closeAllConnections();
  await sleep(300);
  await rm(tmp, { recursive: true, force: true }).catch(() => { });
}
process.exit(process.exitCode ?? 0);
