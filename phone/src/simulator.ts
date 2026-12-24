import type { CallMsg, Desk, DeskPush, DeskItem, DeskTalk } from "../../product/desk";
import type { RemoteClient } from "./client";
import type { Reminder } from "../../product/extras";
import { digest } from "./digest";
import { weather, changes } from "./demo";
import { lang, t } from "./ui/base";
import { cases, onMac } from "./cases";
import { countJobs } from "./ui/facts";
export function simulator(push: (p: DeskPush) => void): RemoteClient["call"] {
  const q = new URLSearchParams(location.search), threads = new Map<string, DeskItem[]>();
  let desk: Desk, failed = q.has("error"), awake = true, night = false, on: Reminder[] = ["ask", "done", "cut"], web = false, clip = "Shoal", plan: {
    at: number | null;
    do: string;
  } | undefined;
  // 只有 case 摆得出来的那几段：全部的活不止四件，左边栏里只带前四件
  let crowd: DeskTalk["jobs"] | undefined;
  const partial = new Map<string, string>();
  const files = new Map<string, string>();
  const thumbnails = new Map<number, HTMLCanvasElement>();
  function thumbnail(id: number) {
    if (!thumbnails.size) {
      const wall = document.querySelector<HTMLCanvasElement>("[data-wall]")!;
      for (const n of [1, 2, 3]) {
        const c = document.createElement("canvas");
        c.width = 320;
        c.height = 200;
        const g = c.getContext("2d")!;
        if (n === 1)
          g.drawImage(wall, 0, 0, 320, 200);
        else if (n === 2) {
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
          g.font = "17px system-ui";
          g.fillText(t("天气应用"), 22, 37);
          g.font = "48px system-ui";
          g.fillText("26°", 22, 98);
          for (let i = 0; i < 7; i++) {
            g.fillStyle = "#ffffff30";
            g.fillRect(16 + i * 42, 130, 36, 54);
            g.fillStyle = "#fff";
            g.font = "14px system-ui";
            g.fillText((24 + i % 4) + "°", 23 + i * 42, 162);
          }
        }
        else {
          g.fillStyle = "#17202a";
          g.fillRect(0, 0, 320, 200);
          g.font = "14px ui-monospace, monospace";
          ["$ npm test", "✓ WeekCard", "✓ weather", "✓ offline", "$ npm run check", "$ ▍"].forEach((line, i) => { g.fillStyle = line.startsWith("$") ? "#fff" : "#79edbf"; g.fillText(line, 15, 26 + i * 29); });
        }
        thumbnails.set(n, c);
      }
    }
    return thumbnails.get(id)!;
  }
  const update = (talk: DeskTalk) => push({ t: "talk", talk });
  async function respond(m: CallMsg) {
    const at = Date.now();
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
            return {id:face,face,name,ready:true,lead:true,wins:[{name:"5h",left:[38,71,92,13,21,55][i]}],
              models:[["Opus 5.5","GPT-6.3 Astra","Gemini 4 Neon","Grok 4.7","OpenCode","MiniMax"][i],"Sonnet 5.5","Haiku 5.5"].map(id=>({id,name:id,efforts:["low","medium","high","max"]}))};
          })};
        if (!q.has("old")) {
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
        const a = m.arg, id = a.talk ?? String(at);
        let s = desk.talks.find(x => x.id === id);
        if (!s) {
          s = { ...weather(lang).at(-1)!, id, title: a.text.slice(0, 30) || a.files?.[0] || "", who: a.boss, face: a.boss, boss: desk.members.find(x => x.id === a.boss)!.name, project: a.project };
          desk.talks.unshift(s);
          threads.set(id, []);
        }
        const item: DeskItem = { id: String(at), at, t: "me", text: a.text, files: a.files, wait: s.state === "work" };
        threads.get(id)!.push(item);
        push({ t: "item", thread: id, item });
        update(Object.assign(s, { state: "work", now: t("等待回复"), model: a.model, effort: a.effort, perm: a.perm }));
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
          Object.assign(s, m.arg);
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
      case "windows.list": return { list: ["Shoal", "Safari", "Terminal"].map((app, i) => ({ app, title: i === 1 ? t("天气应用") : "", id: i + 1 })) };
      case "windows.thumb": return { image: thumbnail(m.arg.id).toDataURL("image/jpeg", .9).split(",")[1] };
      case "windows.focus":
      case "windows.fit":
      case "windows.back": {
        const c = document.querySelector<HTMLCanvasElement>("[data-wall]")!;
        c.getContext("2d")?.drawImage(thumbnail(m.do === "windows.back" ? 1 : m.arg.id), 0, 0, c.width, c.height);
        push({ t: "view", window: m.do === "windows.back" ? undefined : { id: m.arg.id, app: ["Shoal", "Safari", "Terminal"][m.arg.id - 1], title: "" } });
        return m.arg;
      }
      case "power.state": return { battery: { left: 86 }, ac: true, up: at - 23220000, vault: true, timer: true, allowed: true, awake, plan, nets: [] };
      case "power.awake":
        awake = m.arg.on;
        return {};
      case "power.plan":
        plan = m.arg.at ? m.arg : undefined;
        return {};
      case "power.night":
        night = m.arg.on ?? night;
        return { on: night };
      case "notify.state": return { on, way: web ? "web" : undefined };
      case "notify.set":
        on = m.arg.on;
        return {};
      case "notify.web":
      case "notify.off":
        web = m.do === "notify.web";
        return {};
      case "clip.get": return files.has(clip) ? { files: [parcel(clip)] } : { text: clip };
      case "clip.set":
        clip = "text" in m.arg ? m.arg.text : m.arg.path;
        return {};
      case "desk.jobs": return { jobs: (m.arg.talk === "real" ? crowd : undefined) ?? desk.talks.find(x => x.id === m.arg.talk)?.jobs ?? [] };
      case "desk.files": return { files: weather(lang).find(x => x.id === m.arg.talk)?.files.map(path => ({ path })) ?? [] };
      case "desk.put.at": return { at: partial.get(m.arg.id)?.length ?? 0 };
      case "desk.put.drop": partial.delete(m.arg.id); return {};
      case "desk.put": {
        const a = m.arg, raw = (partial.get(a.id) ?? "").slice(0, a.from) + atob(a.data);
        if (!a.last) { partial.set(a.id, raw); return {}; }
        partial.delete(a.id);
        files.set(a.name, raw);
        return { path: a.name, sum: await digest(Uint8Array.from(raw, c => c.charCodeAt(0)).buffer) };
      }
      case "file.pick": return parcel(m.arg.path);
      case "file.get": {
        const raw = files.get(m.arg.ref) ?? "Shoal", buf = Uint8Array.from(raw, c => c.charCodeAt(0));
        return { data: btoa(raw.slice(m.arg.from)), last: true, sum: await digest(buf.buffer) };
      }
      default: return {};
    }
  }
  function parcel(name: string) { return { name, ref: name, size: (files.get(name) ?? "Shoal").length }; }
  return ((op, arg) => respond({ do: op, arg } as CallMsg)) as RemoteClient["call"];
}
