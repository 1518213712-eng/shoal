// 界面上按下去以后发生的事，和后台推来的变化怎么变成池子里的动静。
import { missingResult, returned } from "./flow/metrics";
import { askJobs } from "../../product/asks";
import { EFFORTS, type Ask, type Item, type Reply, type Step, type Talk as RawTalk } from "../../product/contract";
import { t } from "../../product/i18n";
import { A, call, link, listen, shell, threads } from "./live";
import { ai, rawLanes, refresh, say, type Talk } from "./data";
import { beat, board, chief, coming, going, keep, linger, pickOf, project, S, talk } from "./state";
import { pendingPlan } from "./parts/plan-writes";
import { modeOf, switching } from "./mode";
import { felt } from "./tracks";
import { loadTray, trayPush } from "./tray";
import { calmly, colorOf, ensure, ping, pool, pulses } from "./water";

/** 画面要重画到什么程度：live 只是有人做了一步、写了几个字。 */
export const ui = { dirty: "" as "" | "live" | "all", speak: (_: string) => {} };
export const redraw = (how: "live" | "all" = "all") => { if (ui.dirty !== "all") ui.dirty = how; };

/** 这句话会落到哪儿。只有明确选了新对话或在项目里直接说才另开。 */
export function target(): { kind: "same" | "new" | "solo"; of?: Talk } {
  const k = talk(), solo = S.who === "solo";
  if (!k || S.to === "new") return { kind: solo ? "solo" : "new" };
  return { kind: "same", of: k };
}
/** 后台回了话，等那段对话推过来再切过去，免得闪一下空白。 */
const seen = async (id: string) => { for (let i = 0; i < 60 && !A.talks.some((k) => k.id === id); i++) await new Promise((r) => setTimeout(r, 25)); };
/** aside：有题在等你答，这句不是回答。 */
export async function send(text: string, files: string[], aside: boolean, sid: string): Promise<boolean> {
  const from = project().id, at = S.talk, to = target(), boss = to.of?.boss ?? (S.who === "solo" ? S.solo : S.draft?.boss ?? chief()), p = pickOf(boss);
  const route = S.who, destination = S.to, draft=S.draft, permission=S.mode, viewed=S.sub;
  try {
    const pending = to.of && switching(to.of.id);
    const mode = pending ? await pending : to.of ? modeOf(to.of) : route;
    if (!mode) return false;
    const saving = to.of && pendingPlan(to.of.id);
    if (saving) await saving;
    else if (!to.of?.lanes && !draft?.lanes) await pendingPlan();
    const r = await call("talk.send", { sid, project: from, to: to.kind === "solo" ? "new" : to.kind, ...(to.of ? { talk: to.of.id } : {}), mode, boss, model: p.model, effort: p.effort, fast: !!p.fast, ultracode: !!p.ultracode, perm: permission, text, ...(to.kind !== "same" && draft?.lanes ? { lanes: rawLanes(draft.lanes) } : {}), ...(files.length ? { files } : {}), ...(aside ? { aside } : {}) });
    await seen(r.talk); refresh();
    if (project().id !== from || S.talk !== at || S.sub !== viewed || S.who !== route || S.to !== destination || S.draft !== draft || permission!==S.mode || (route === "solo" && S.solo !== boss)) return true;
    const now=pickOf(boss);
    if (p.model!==now.model || p.effort!==now.effort || !!p.fast!==!!now.fast || !!p.ultracode!==!!now.ultracode) return true;
    if (!A.talks.some(k => k.id === r.talk)) return true;
    if (to.kind !== "same") { S.own = { talk: r.talk, who: boss, pick:p }; S.next = null; }
    Object.assign(S, { draft: null, talk: r.talk, sub: null, to: "same" }); keep(); redraw();
    return true;
  } catch (e) { say(e); return false; }
}
export const stop = () => { const k = talk(); if (k) void call("talk.stop", { talk: k.id }).catch(say); };
export async function resume() {
  const k = talk();
  if (!k) return;
  const edit = S.own?.talk === k.id && target().kind === "same" ? S.own.pick : null;
  try {
    if (edit && (edit.model !== k.model || edit.effort !== k.effort || !!edit.fast !== !!k.fast || !!edit.ultracode !== !!k.ultracode))
      await call("talk.plan", { talk:k.id, ...edit, fast:!!edit.fast, ultracode:!!edit.ultracode });
    await call("talk.resume", { talk:k.id });
  } catch (e) { say(e); }
}
/** 停着等额度的活，改派给分工表里的下一位。 */
/** 只停这一件，别的照做。 */
export const halt = (talk: string, job: string) => { void call("job.stop", { talk, job }).catch(say); };
export const move = (talk: string, job: string) => { void call("talk.move", { talk, job }).catch(say); };
export const answer = (r: Reply) => call("answer", r);
export const unsay = async (item: string) => {
  const k = talk(); if (!k) return;
  try { return await call("talk.unsay", { talk: k.id, item }); } catch (e) { say(e); return; }
};
/** 正看着的这段里还没送过去的话。 */
export const queue = (): Extract<Item, { t: "me" }>[] => (S.talk && target().kind === "same" ? (threads.get(S.talk) ?? []) : []).filter((i): i is Extract<Item, { t: "me" }> => i.t === "me" && !!i.wait);
/** 轮到你拿主意的：先是正看着的这段，再是这个项目里别的。 */
let viewed = "";
export function selectAsk(id: string) { viewed = id; }
export function pendingHere() {
  return A.asks.filter(a => a.project === project().id && a.talk === S.talk && (!S.sub || askJobs(a).includes(S.sub)));
}
export function pageAsk(d: number) {
  const l = pendingHere();
  viewed = l[(l.indexOf(asking()!) + d + l.length) % l.length]?.id ?? "";
}
export const asking = (): Ask | undefined => {
  // 正在看旧对话时也能另开一段。上一段的提问不能截走要发给另一个人的草稿。
  if (S.talk && !S.sub && target().kind !== "same") return;
  const l = A.asks.filter((a) => a.project === project().id);
  if (!S.talk) return l[0];
  const here = pendingHere();
  return here.find(a => a.id === viewed) ?? here[0];
};

// ---------- 后台推来的 → 池子里的动静 ----------

const lit = () => !S.page && S.pool && !document.hidden && !calmly.matches;
const later = (ms: number, fn: () => void) => setTimeout(() => { fn(); beat.n++; redraw("live"); }, ms);
/** 两处一起看的：那段对话是不是正好在池子里。 */
const shown = (id: string) => lit() && board()?.id === id;
const keyOf = (sid: string): string | undefined => { const k = board(); return !k ? undefined : k.id === sid ? k.boss : k.subs.find((u) => u.sid === sid && u.state !== "done")?.who; };
export function completionTitle(k: RawTalk) {
  if (k.marks.at(-1)?.kind === "cut") return t("任务已中断");
  const from = k.rounds.at(-1)?.from ?? k.at;
  const n = k.jobs.filter(j => j.from >= from && missingResult(j)).length;
  return n ? t("{n} 未收到结果", { n }) : t("已完成");
}
function moved(now: RawTalk, was?: RawTalk) {
  const on = was?.state !== "done" && now.state === "done" && !!was;
  if (on) { Object.assign(linger, { id: now.id, until: performance.now() + 3600 }); later(3700, () => {}); if (!document.hasFocus()) ring(completionTitle(now), now); }
  if (!was || !refresh() || !shown(now.id)) return;
  const k = board()!;
  if (on) ping(k.boss, colorOf(k.boss), 620); // 全部做完：总控那儿散开一圈
  let i = 0;
  for (const j of now.jobs) {
    const old = was.jobs.find((x) => x.id === j.id), u = k.subs.find((x) => x.id === j.id);
    if (!u) continue;
    if (!old && j.state !== "done") {
      ensure(u.who); coming.add(j.id);
      const arrive = () => { if (coming.delete(j.id)) { beat.n++; redraw(); } };
      setTimeout(() => (coming.has(j.id) && shown(now.id) ? pool.send(k.boss, u.who, j.title, arrive) : arrive()), 300 + i++ * 700);
      setTimeout(arrive, 6000); // 窗口藏起来时小鱼不游，兜底
    } else if (old && old.state !== "done" && returned(j)) {
      going.add(j.id);
      const home = () => { if (going.delete(j.id)) { beat.n++; redraw(); } };
      setTimeout(() => (going.has(j.id) && shown(now.id) ? pool.send(u.who, k.boss, j.title, home) : home()), 1300);
      setTimeout(home, 6000);
    }
  }
}
function stepped(sid: string, s: Step) {
  if (s.ok === undefined || !lit() || pool.bait.length > 10) return;
  const id = keyOf(sid); if (id && pool.get(id)) pool.feed(id, colorOf(id), () => pulses.set(id, 0));
}
// 正文已由 live 写进缓存。只为眼前的主线、子线和总览池子安排重画，切回来时 go 会读最新内容。
function stream(thread: string) {
  if (ui.dirty) return;
  const k = S.talk ? talk() : board();
  if (thread === S.talk || thread === k?.id || k?.subs.some(u => u.sid === thread)) redraw("live");
}
/** 人不在这个窗口的时候，系统通知喊一声。 */
const ring = (title: string, k: RawTalk) => shell?.notify(title, k.title, k.id);

let reconnecting = false;
listen({
  hello: () => redraw(),
  set: (p, before) => {
    if (p.asks) { const was = new Set((before as { asks: Ask[] }).asks.map((a) => a.id)), one = p.asks.find((a) => !was.has(a.id)); if (one && !document.hasFocus()) shell?.notify(t("{name} 等待确认", { name: ai(one.who).name }), one.title, one.talk); }
    redraw();
  },
  project: () => redraw(), "project-gone": () => redraw(), "talk-gone": () => redraw(),
  talk: (p, before) => { moved(p.talk, before as RawTalk | undefined); redraw(); },
  item: (p) => { felt(p.thread); stream(p.thread); }, "item-gone": (p) => stream(p.thread), add: (p) => { felt(p.thread); stream(p.thread); },
  step: (p) => { felt(p.thread, true); stepped(p.thread, p.step); stream(p.thread); },
  tray: trayPush, "tray-gone": trayPush,
  thread: () => redraw(),
  link: () => {
    if (link.on) {
      void loadTray();
      if (reconnecting) ui.speak(t("已重新连接后台服务"));
    }
    reconnecting = !link.on && link.ever;
    redraw();
  },
  oops: (p) => { ui.speak(p.text); redraw(); },
});
export { EFFORTS };
