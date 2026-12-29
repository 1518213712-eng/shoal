import { newSendId, validSendId, type Effort, type Mode } from "../../../product/contract";
import type { Desk, DeskItem, DeskTalk, LanePick, RemoteCalls } from "../../../product/desk";

export type Draft = {
  text: string;
  files: string[];
  /** 没发出又放回来的那句：原样再发还是这个编号，电脑只收一遍。 */
  retry?: { sid: string; recipient: string };
};
/** 点了发送、对话里还没看见的一句。 */
export interface Outgoing {
  /** 也是交给电脑的 sid，重发还是它。 */ id: string;
  stage: "going" | "failed" | "sent"; /** 没发出是为什么。 */ why?: string;
  project: string; talk?: string; boss: string; model: string; effort: Effort; perm: Mode; mode: "split" | "solo";
  text: string; files: string[]; lanes?: LanePick[] | null; fast?: boolean; ultracode?: boolean;
  /** 点发送那一刻对话里最后一条。它后面新来的才可能是这一句。 */ after?: string;
}

export function editDraft(draft: Draft, text: string, files = draft.files) {
  if (draft.text !== text || files.length !== draft.files.length || files.some((file, i) => file !== draft.files[i]))
    delete draft.retry;
  draft.text = text;
  draft.files = files;
}

const join = (...text: string[]) => text.filter(Boolean).join("\n");
export function restoreUnsent(draft: Draft, original: RemoteCalls["talk.unsay"][1]) {
  editDraft(draft, join(draft.text, original.text), [...draft.files, ...original.files ?? []]);
  delete draft.retry;
}
let clock = 0;
const moves = new WeakMap<Draft, { at: number; to: Draft }[]>();
/** 从这会儿起盯着这份草稿：选文件、上传的工夫它搬去了别处，也找得到现在是哪份。 */
export function track(draft: Draft): () => Draft {
  const start = clock;
  return () => {
    let now = draft;
    for (let at = start, m; (m = moves.get(now)?.find(x => x.at > at)); now = m.to) at = m.at;
    return now;
  };
}
/** 换个地方接着写：字和附件带过去，原来那份清掉。还没传完的附件也跟着走。 */
export function moveDraft(from: Draft, to: Draft) {
  if (from === to) return;
  moves.set(from, [...moves.get(from) ?? [], { at: ++clock, to }]);
  if (!from.text && !from.files.length) return;
  editDraft(to, join(to.text, from.text), [...to.files, ...from.files]);
  editDraft(from, "", []);
}

const recipient = (project: string, talk = "", boss: string) => JSON.stringify([project, talk, boss]);
/** 把草稿收成要发的一句，草稿随即清空。 */
export function pack(s: DeskTalk, draft: Draft, items: DeskItem[] = [], lanes?: LanePick[] | null): Outgoing {
  const to = recipient(s.project, s.id, s.who), again = draft.retry?.recipient === to && validSendId(draft.retry.sid);
  const one: Outgoing = {
    id: again ? draft.retry!.sid : newSendId(), stage: "going",
    project: s.project, boss: s.who, model: s.model ?? "", effort: s.effort ?? "medium", perm: s.perm === "bypass" ? "ask" : s.perm, mode: s.mode ?? "solo",
    text: draft.text.trim(), files: [...draft.files],
    ...(s.id ? { talk: s.id, after: items.at(-1)?.id } : {}), ...(lanes === undefined ? {} : { lanes }),
    ...(s.fast === undefined ? {} : { fast: s.fast }), ...(s.ultracode === undefined ? {} : { ultracode: s.ultracode }),
  };
  editDraft(draft, "", []);
  return one;
}
const RANK: Mode[] = ["plan", "ask", "edits", "bypass"];
/** now 是那段对话现在的样子：隔了一会儿再重发的，分工和权限照现在的来，不把它们拨回去。老版电脑没报的，它不认的字段一个都不带。 */
export function request(one: Outgoing, mac: Pick<Desk, "sendId" | "lanes">, now?: DeskTalk): RemoteCalls["talk.send"][0] {
  const perm = now && RANK.indexOf(now.perm) < RANK.indexOf(one.perm) ? now.perm : one.perm;
  return {
    project: one.project, to: one.talk ? "same" : "new", talk: one.talk, mode: now?.mode ?? one.mode, boss: one.boss, model: one.model, effort: one.effort,
    perm, text: one.text, files: [...one.files], fast: one.fast, ultracode: one.ultracode,
    ...(one.lanes === undefined || !mac.lanes ? {} : { lanes: one.lanes }), ...(mac.sendId ? { sid: one.id } : {}),
  };
}
/** 放回输入框。输入框里还有别的字就不算原样了。 */
export function reclaim(draft: Draft, one: Outgoing) {
  const clean = !draft.text && !draft.files.length;
  editDraft(draft, join(one.text, draft.text), [...one.files, ...draft.files]);
  if (clean) draft.retry = { sid: one.id, recipient: recipient(one.project, one.talk, one.boss) };
}
/** 对话里已经有它了。只认编号，字一样的可能是别处发的另一句。老版电脑不带编号：它回话说收到的，后面新来的那句就是；没回话的分不清，留着。 */
export function arrived(one: Outgoing, items: DeskItem[]) {
  if (items.some(i => i.t === "me" && i.sid === one.id)) return true;
  if (one.stage !== "sent") return false;
  const from = one.after === undefined ? 0 : items.findIndex(i => i.id === one.after) + 1;
  return items.slice(from).some(i => i.t === "me" && !i.sid);
}
