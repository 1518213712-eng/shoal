import type { CallMsg, Desk, DeskLane, DeskPush, DeskItem, DeskTalk, LanePick } from "../../product/desk";
import type { RemoteClient } from "./client";
import type { Reminder } from "../../product/extras";
import { Sha256 } from "./digest";
import type { TrayItem } from "../../product/tray";
import { weather, changes, drawDemoDesktop } from "./demo";
import { lang, t } from "./ui/base";
import { cases, onMac } from "./cases";
import { countJobs } from "./ui/facts";
export function simulator(push: (p: DeskPush) => void, mac: () => { dark: boolean; locked: boolean }): RemoteClient["call"] {
  const q = new URLSearchParams(location.search), threads = new Map<string, DeskItem[]>();
  let desk: Desk, failed = q.has("error"), awake = true, on: Reminder[] = ["ask", "done", "cut"], web = q.has("web");
  // 只有 case 摆得出来的那几段：全部的活不止四件，左边栏里只带前四件
  let crowd: DeskTalk["jobs"] | undefined;
  const partial = new Map<string, string>();
  const files = new Map<string, string>();
  /** 中转站里的两张图，现画的。 */
  function picture(id: string, w = 960) {
    const c = document.createElement("canvas"), g = c.getContext("2d")!;
    c.width = w; c.height = w * .625;
    if (id === "s2") {
      const box = document.createElement("div");
      drawDemoDesktop(box);
      g.drawImage(box.querySelector("canvas")!, 0, 0, c.width, c.height);
      return c.toDataURL("image/jpeg", .85);
    }
    g.scale(w / 320, w / 320);
    const sky = g.createLinearGradient(0, 0, 300, 200);
    sky.addColorStop(0, "#145e98");
    sky.addColorStop(1, "#65c3cc");
    g.fillStyle = sky;
    g.fillRect(0, 0, 320, 200);
    g.fillStyle = "#ffde87";
    g.beginPath();
    g.arc(250, 60, 30, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = "#fff";
    g.font = "48px system-ui";
    g.fillText("26°", 22, 78);
    for (let i = 0; i < 7; i++) {
      g.fillStyle = "#ffffff30";
      g.fillRect(16 + i * 42, 130, 36, 54);
      g.fillStyle = "#fff";
      g.font = "14px system-ui";
      g.fillText((24 + i % 4) + "°", 23 + i * 42, 162);
    }
    return c.toDataURL("image/jpeg", .85);
  }
  const start = Date.now();
  let shelf: TrayItem[] | undefined;
  // 演示用的语言建好以后才定，头一次要的时候再填
  const stored = () => shelf ??= q.get("shelf") === "empty" ? [] : ([
    ["s1", "text", t("首页太挤了，重新排一下，先看重点"), 3, "mac", 48],
    ["s2", "image", "desktop.jpg", 11, "mac", 1468006],
    ["s3", "image", "week-card.jpg", 42, "iPhone", 2411724],
    ["s4", "file", "forecast.zip", 190, "iPad", 38587597],
  ] as const).map(([id, kind, name, ago, from, size]): TrayItem => ({ id, kind, name, size, at: start - ago * 60000, from: from === "mac" ? { id: "mac", name: "MacBook Pro", kind: "mac" } : { id: from, name: from, kind: "phone" }, ...(kind === "text" ? { text: name } : {}) }));
  // 真电脑每次发来的都是新的一份，这里也不能让页面和它共用一个对象
  const update = (talk: DeskTalk) => push({ t: "talk", talk: structuredClone(talk) });
  /** ?lag 慢多少毫秒，?deny 头一次不成的是哪几样：好看清楚等着和没成的样子。 */
  const lag = Number(q.get("lag")), deny = new Set((q.get("deny") ?? "").split(",")), received = new Map<string, string>();
  /** 演示的分工表。存着 Ultra 的那格是电脑上定的，手机上原样摆着。 */
  const table = (): DeskLane[] => [
    { id: "code", name: t("实现功能"), hint: t("新功能，要自己跑通"), team: [{ who: "openai", model: "GPT-6.3 Astra", effort: "ultra" }, { who: "claude" }] },
    { id: "look", name: t("简单改动"), hint: t("改一两处，看得见对错"), team: [{ who: "antigravity", model: "Gemini 4 Neon", effort: "high" }] },
    { id: "find", name: t("调研搜索"), hint: t("查资料、比方案"), team: [{ who: "xai" }] },
  ];
  function own(now: DeskTalk, picks?: LanePick[] | null) {
    if (picks === undefined) return {};
    if (picks === null) return { lanes: table(), stock: true as const };
    return { lanes: (now.lanes ?? table()).map(l => ({ ...l, team: picks.find(p => p.id === l.id)?.team ?? l.team })), stock: undefined };
  }
  async function respond(m: CallMsg) {
    if (lag && !m.do.startsWith("desk.put")) await new Promise(ok => setTimeout(ok, lag));
    if (deny.delete(m.do)) throw Error(t("请求超时"));
    const at = Date.now();
    if (m.do === "member.check" && !q.has("old")) {
      await new Promise(resolve => setTimeout(resolve, 550));
      const member = desk.members.find(x => x.id === m.arg.id);
      if (!member) throw Error(t("刷新失败，请检查电脑连接"));
      if (member.id === "openai" && member.wins?.[1]) member.wins[1].left = 14;
      if (member.money) member.money.at = Date.now();
      else member.quota = { ...member.quota, at: Date.now() };
      push({ t: "desk", members: structuredClone(desk.members) });
      return {};
    }
    switch (m.do) {
      case "desk.open": {
        const list = weather(lang), project = list[0].project;
        const talks: DeskTalk[] = q.get("talks") === "0" ? [] : list.filter(x => x.message).map(x => {
          // 等额度的样子桌面演示里没有，单独点名才摆出来
          if(x.id==="load" && q.get("talk")==="load") x.state="hold";
          x.mode = "split";
          x.jobs.forEach(j => { Object.assign(j, { thread: j.id }); threads.set(j.id, [{ id: "a", at, t: "steps", list: [{ id: "1", at, verb: "read", what: x.files[0] ?? j.step, ok: true }, { id: "2", at, verb: j.step.startsWith("npm") ? "run" : "read", what: j.step, ok: true }] }, { id: "b", at, t: "say", text: j.result }]); });
          const items: DeskItem[] = [{ id: "1", at: x.since, t: "me", text: x.message }];
          if (x.reply) items.push({ id: "2", at: x.since, t: "say", text: x.reply });
          if (x.steps.length && q.has("steps"))
            items.push({ id: "3", at, t: "steps", list: x.steps.map((s, i) => ({ ...s, id: String(i), at, verb: i < 2 ? "edit" : i < 4 ? "read" : "run" })) });
          if (x.jobs.length) items.push({ id: "4", at, t: "team", jobs: x.jobs.map(j => j.id) });
          if (x.state === "hold")
            x.wait = { until: new Date().setHours(10, 47) };
          if (x.id === "week")
            while (items.length < Math.min(5000, Number(q.get("count"))))
              items.unshift({ id: "old" + items.length, at, t: "say", text: items.length + " · " + x.reply });
          threads.set(x.id, items);
          // ?old 是老版电脑：新加的那几样都不带
          if (!q.has("old")) {
            if (x.jobs.length) x.count = countJobs(x.jobs);
            if (x.state !== "done" && x.state !== "cut") x.from = x.since;
            if (x.state === "cut") x.why = "error";
          }
          return x;
        });
        const projects=[{id:project,name:project,boss:"claude",pinned:true},{id:t("GEO 内容"),name:t("GEO 内容"),boss:"openai"},{id:"books",name:t("读书笔记"),boss:"antigravity"}];
        desk={mac:{name:"MacBook Pro",os:"macOS",app:"Shoal"},lang,night:false,projects,talks,
          members:["Claude","Codex","Antigravity","Grok","OpenCode","MiniMax"].map((name,i)=>{
            const face=["claude","openai","antigravity","xai","opencode","minimax"][i];
            return {id:face,face,name,ready:true,lead:true,wins:[{name:i===1?"week":"5h",left:[38,71,92,13,21,55][i],reset:at+(i+1)*5400000}],
              models:[["Opus 5.5","GPT-6.3 Astra","Gemini 4 Neon","Grok 4.7","OpenCode","MiniMax"][i],"Sonnet 5.5","Haiku 5.5"].map(id=>({id,name:id,efforts:["low","medium","high","max"]}))};
          })};
        if (!q.has("old")) {
          Object.assign(desk, { quota: true });
          for (const member of desk.members) Object.assign(member, { kind: "sub", quota:{at}, wins:undefined });
          Object.assign(desk.members[0],{ plan:"Max",wins:[{name:"5h",left:76,reset:at+7200000},{name:"week",left:64,reset:at+259200000}] });
          Object.assign(desk.members[1],{ plan:"Pro",wins:[{name:"5h",left:58,reset:at+3600000},{name:"week",left:12,reset:at+86400000}],days:[31000,48000,23000,18000,64000,55000,13000] });
          Object.assign(desk.members[2],{ plan:"Ultra",wins:[{name:"day",left:0,reset:at+14400000,guess:true}] });
          Object.assign(desk.members[3],{ quota:{at,need:true} });
          Object.assign(desk.members[4],{ kind:"api",money:{left:18.42,unit:"USD",at} });
          desk.lanes = table();
          desk.sendId = true;
          // 这一家当不了总控
          delete desk.members.at(-1)!.lead;
          projects.forEach((p, i) => Object.assign(p, { at: at - i * 3600000 }));
          crowd = cases(q.get("case") ?? "", lang, desk, threads);
        }
        return structuredClone(desk);
      }
      case "desk.thread": {
        if (failed) {
          failed = false;
          throw Error(t("对话暂时打不开"));
        }
        const a = threads.get(m.arg.id) ?? [], end = m.arg.before ? a.findIndex(i => i.id === m.arg.before) : a.length;
        return { items: structuredClone(a.slice(Math.max(0, end - 40), end)), more: end > 40 };
      }
      case "file.look":
        // 老版电脑：有一个路径看不得，整批都不回
        if (q.has("old")) throw Error(t("网络错误"));
        return { list: m.arg.paths.map(path => onMac[path] ? { path, kind: "file", size: 1 } : null) };
      case "desk.file":
        if (onMac[m.arg.path] === "binary") throw Error(t("这种文件手机上看不了，可以存到手机"));
        if (m.arg.path === "photo.png" || onMac[m.arg.path] === "gone") throw Error(t("文件已经不在了"));
        return { text: changes[m.arg.path.endsWith("css") ? 1 : 0].join("\n") };
      case "talk.find": {
        const find = (talk: string, line: string, sub?: string) => (threads.get(line) ?? []).flatMap(i => "text" in i && i.text.toLowerCase().includes(m.arg.q.toLowerCase()) ? [{ talk, sub, item: i.id, at: i.at, who: "me", text: i.text }] : []);
        return { hits: desk.talks.flatMap(x => [...find(x.id, x.id), ...(x.id === "real" ? crowd ?? [] : []).flatMap(j => find(x.id, j.thread!, j.id))]) };
      }
      case "talk.send": {
        const a = m.arg, known = a.sid && received.get(a.sid);
        if (known) return { talk: known };
        const id = a.talk ?? String(at);
        if (a.sid) received.set(a.sid, id);
        let s = desk.talks.find(x => x.id === id);
        if (!s) {
          s = { ...weather(lang).at(-1)!, id, title: a.text.slice(0, 30) || a.files?.[0] || "", who: a.boss, face: a.boss, boss: desk.members.find(x => x.id === a.boss)!.name, project: a.project };
          desk.talks.unshift(s);
          threads.set(id, []);
        }
        const item: DeskItem = { id: String(at), at, t: "me", text: a.text, files: a.files, wait: s.state === "work", sid: a.sid };
        threads.get(id)!.push(item);
        push({ t: "item", thread: id, item });
        update(Object.assign(s, { state: "work", now: t("等待回复"), mode: a.mode, model: a.model, effort: a.effort, perm: a.perm, fast: a.fast || undefined, ...own(s, !s.lanes && a.lanes === undefined ? null : a.lanes), from: at, since: at }));
        return { talk: id };
      }
      case "talk.unsay": {
        const { talk, item } = m.arg, a = threads.get(talk)!;
        push({ t: "item-gone", thread: talk, id: item });
        return a.splice(a.findIndex(i => i.id === item), 1)[0];
      }
      case "talk.stop":
      case "talk.resume":
      case "talk.plan":
      case "job.stop": {
        const s = desk.talks.find(x => x.id === m.arg.talk)!;
        if (m.do === "talk.plan")
        {
          const { talk: _, jobs: __, lanes, fast, ...rest } = m.arg;
          Object.assign(s, rest, own(s, lanes), fast === undefined ? {} : { fast: fast || undefined });
        }
        else if (m.do === "job.stop")
          s.jobs.find(x => x.id === m.arg.job)!.state = "cut";
        else {
          s.state = m.do === "talk.stop" ? "cut" : "work";
          s.now = t(s.state === "work" ? "等待回复" : "已停止");
        }
        update(s);
        return {};
      }
      case "talk.move": {
        const s = desk.talks.find(x => x.id === m.arg.talk)!, j = s.jobs.find(x => x.id === m.arg.job)!;
        delete j.hold;
        Object.assign(j, { state: "cut", why: "lead", to: at });
        if (s.count) { s.count.held--; s.count.lost++; }
        update(s);
        return {};
      }
      case "talk.set":
        if (m.arg.title) {
          const talk=desk.talks.find(x=>x.id===m.arg.id);
          if(talk) update(Object.assign(talk,{title:m.arg.title}));
        }
        if (m.arg.gone)
          push({ t: "talk-gone", id: m.arg.id });
        return {};
      case "power.state": return { battery: { left: 86 }, ac: true, up: at - 23220000, vault: true, allowed: q.get("off") !== "ask", awake, nets: [] };
      case "power.awake":
        awake = m.arg.on;
        return {};
      case "power.do": {
        const { dark, locked } = mac(), what = m.arg.do;
        // 先回话，新样子稍后才推过来，和真电脑一样
        if (what !== "off") setTimeout(() => push({ t: "mac", dark: what === "dark" || what === "lock" && dark, locked: what === "lock" || locked }), 500);
        return {};
      }
      case "power.unlock":
        await new Promise(ok => setTimeout(ok, 700));
        if (m.arg.pass !== "demo") throw Error(t("密码不对"));
        push({ t: "mac", dark: false, locked: false });
        return {};
      case "notify.state": return { on, way: web ? "web" : undefined };
      case "notify.set":
        on = m.arg.on;
        return {};
      case "notify.web":
      case "notify.off":
        web = m.do === "notify.web";
        return {};
      case "tray.list": return { items: structuredClone(stored()) };
      case "tray.thumb": return { image: picture(m.arg.id, 320).split(",")[1] };
      case "tray.text": return { text: stored().find(x => x.id === m.arg.id)!.text };
      case "tray.add": {
        const a = m.arg, raw = "path" in a ? files.get(a.path) ?? "" : a.text, name = "path" in a ? a.path : a.text.split("\n")[0].slice(0, 80), id = "n" + at + stored().length;
        const item: TrayItem = { id, name, at, size: "path" in a ? raw.length : new Blob([raw]).size, kind: "text" in a ? "text" : /\.(png|jpe?g|webp|gif)$/i.test(name) ? "image" : "file", from: { name: "iPhone", kind: "web" }, ...("text" in a ? { text: a.text } : {}) };
        stored().unshift(item);
        push({ t: "tray", item });
        return { id };
      }
      case "tray.take": {
        const x = stored().find(x => x.id === m.arg.id)!;
        if (!files.has(x.name)) files.set(x.name, x.kind === "image" ? atob(picture(x.id).split(",")[1]) : "Shoal");
        return parcel(x.name);
      }
      case "tray.drop":
        stored().splice(stored().findIndex(x => x.id === m.arg.id), 1);
        push({ t: "tray-gone", id: m.arg.id });
        return {};
      case "desk.jobs": return { jobs: structuredClone((m.arg.talk === "real" ? crowd : undefined) ?? desk.talks.find(x => x.id === m.arg.talk)?.jobs ?? []) };
      case "desk.files": return { files: weather(lang).find(x => x.id === m.arg.talk)?.files.map(path => ({ path })) ?? [] };
      case "desk.put.at": return { at: partial.get(m.arg.id)?.length ?? 0 };
      case "desk.put.drop": partial.delete(m.arg.id); return {};
      case "desk.put": {
        const a = m.arg, raw = (partial.get(a.id) ?? "").slice(0, a.from) + atob(a.data);
        if (!a.last) {
          partial.set(a.id, raw);
          // ?crawl：传到一半就停住，好看清楚
          if (q.has("crawl") && raw.length > a.size * .4) await new Promise(() => {});
          return {};
        }
        partial.delete(a.id);
        files.set(a.name, raw);
        return { path: a.name, sum: sum(raw) };
      }
      case "file.pick": return parcel(m.arg.path);
      case "file.get": {
        const raw = files.get(m.arg.ref) ?? "Shoal", end = m.arg.from + 180 * 1024;
        return { data: btoa(raw.slice(m.arg.from, end)), ...(end >= raw.length ? { last: true, sum: sum(raw) } : {}) };
      }
      default: return {};
    }
  }
  function sum(raw: string) { return new Sha256().update(Uint8Array.from(raw, c => c.charCodeAt(0))).hex(); }
  function parcel(name: string) { return { name, ref: name, size: (files.get(name) ?? "Shoal").length }; }
  return ((op, arg) => respond({ do: op, arg } as CallMsg)) as RemoteClient["call"];
}
