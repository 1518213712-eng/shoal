// 短片用的那份录像：官网的故事派给三位，短片是四条鲨鱼、每拍一家，所以多派一件给 Grok。
// 只改拍摄时临时打包出来的数据，界面怎么画、怎么动，都还是软件自己的。
const WORDS = {
  zh: {
    title: "挑一挑卡片的排布", task: "看 src/home/week.css 的几种排布，挑一种今天最显眼的，说清理由。",
    done: "用第二种：今天那格放大，后面六天排成一行。", back: "四件都交回来了，我核对过：\n\n- **卡片**：首页能看七天，窄屏排成两行\n- **接口**：一次最多 16 天，不用密钥\n- **文案**：3 处「明日」改成了「明天」\n- **排布**：今天那格放大，一眼看到\n\n测试 9 个都过。",
    plan: "首页现在只有今天的天气。分四件同时做：\n\n1. **Codex** 写七天的卡片\n2. **Antigravity** 查接口一次能给几天\n3. **Claude** 把文案里的「明日」改成「明天」\n4. **Grok** 挑一挑卡片的排布",
    out: "四件都派出去了，交回来我再核对。",
  },
  en: {
    title: "Pick a layout for the card", task: "Compare the layouts in src/home/week.css and pick the one that makes today stand out. Say why.",
    done: "Go with the second one: a larger tile for today, the next six in a row.", back: "All four are back and checked:\n\n- **Card**: the home page shows seven days, two rows on narrow screens\n- **API**: up to 16 days at once, no key\n- **Wording**: 3 “Next day” labels now read “Tomorrow”\n- **Layout**: a larger tile for today\n\nAll 9 tests pass.",
    plan: "The home page only shows today. Four jobs, all at once:\n\n1. **Codex** builds the seven-day card\n2. **Antigravity** checks how many days the API returns\n3. **Claude** changes the wording from “Next day” to “Tomorrow”\n4. **Grok** picks a layout for the card",
    out: "All four are out. I'll check them when they come back.",
  },
};
const STEPS = { "open-meteo.com/en/docs": ["read", "src/home/week.css"], "src/api/forecast.ts": ["read", "src/home/Today.tsx"], "open-meteo.com/en/docs#forecast_days": ["search", "grid-template"] };
const copy = v => JSON.parse(JSON.stringify(v));

export function fourth(tape) {
  const w = WORDS[tape.lang];
  const talk = t => {
    const job = t.jobs?.find(j => j.ses === "x11"), ses = t.ses?.find(s => s.id === "x11"); if (!job || !ses) return t;
    const more = { ...copy(job), id: "g8", ses: "g10", who: "grok", lane: "art", title: w.title, task: w.task, route: { ...job.route, who: "grok" } };
    if (more.end) more.end = w.done; if (more.result) more.result = w.done; if (more.last) more.last = w.done;
    return { ...t, ses: [...t.ses, { ...copy(ses), id: "g10", who: "grok", model: "grok-4.7" }], jobs: [...t.jobs, more], ...(t.end ? { end: t.state === "done" ? w.back.split("\n")[0] : w.out } : {}) };
  };
  const step = s => { const v = STEPS[s.what]; return { ...s, id: `g${s.id}`, ...(v ? { verb: v[0], what: v[1] } : {}) }; };
  const item = i => ({ ...copy(i), id: `g${i.id}`, ...(i.t === "say" ? { text: i.by ? w.task : i.live ? w.done.slice(0, 4) : w.done } : {}), ...(i.list ? { list: i.list.map(step) } : {}) });
  /** 总控说的三段话重新一截一截吐出来，时刻不动。 */
  const say = { x5: w.plan, x16: w.out, x28: w.back };
  const turn = list => {
    const out = [];
    for (const [ms, p] of list) {
      if (p.t === "talk") { out.push([ms, { ...p, talk: talk(p.talk) }]); continue; }
      if (p.t === "add" && say[p.id]) continue;
      if (p.t === "item" && say[p.item.id]) {
        const full = say[p.item.id], end = list.find(([, q]) => q.t === "item" && q.item.id === p.item.id && !q.item.live)?.[0] ?? ms;
        if (!p.item.live) { out.push([ms, { ...p, item: { ...p.item, text: full } }]); continue; }
        const n = Math.max(1, Math.round((end - ms) / 50)), at = k => Math.round(full.length * k / n);
        out.push([ms, { ...p, item: { ...p.item, text: full.slice(0, at(1)) } }]);
        for (let k = 1; k < n - 1; k++) out.push([ms + 50 * k, { t: "add", thread: p.thread, id: p.item.id, from: at(k), text: full.slice(at(k), at(k + 1)) }]);
        continue;
      }
      if (p.t === "item" && p.item.t === "team") { out.push([ms, { ...p, item: { ...p.item, jobs: [...p.item.jobs, "g8"] } }]); continue; }
      if (p.t === "item" && p.item.t === "end" && p.item.jobs === 3) { out.push([ms, { ...p, item: { ...p.item, jobs: 4 } }]); continue; }
      out.push([ms, p]);
      if (p.thread === "x11") {
        // 晚一点点，不和 Antigravity 同一刻动
        if (p.t === "item") out.push([ms + 120, { ...p, thread: "g10", item: item(p.item) }]);
        if (p.t === "step") out.push([ms + 120, { ...p, thread: "g10", id: `g${p.id}`, step: step(p.step) }]);
      }
    }
    return out.sort((a, b) => a[0] - b[0]);
  };
  return { ...tape, pre: turn(tape.pre), once: turn(tape.once) };
}
