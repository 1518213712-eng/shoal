import { afterEach, expect, it, vi } from "vitest";
import type { Desk, DeskItem, DeskTalk } from "../../../product/desk";
import { arrived, editDraft, moveDraft, pack, reclaim, request, restoreUnsent, track, type Draft, type Outgoing } from "./send-draft";
import { keep, kept } from "./kept";

const talk: DeskTalk = { id: "", project: "p", who: "c", face: "c", boss: "C", title: "", state: "done", perm: "ask", since: 1, jobs: [] };
const make = (): Draft => ({ text: "test", files: ["one"] });
const failed = (one: Outgoing): Outgoing => ({ ...one, stage: "failed" });
const me = (id: string, text: string, sid?: string): DeskItem => ({ t: "me", id, at: 1, text, ...(sid ? { sid } : {}) });
const full = { sendId: true as const, lanes: [] };
afterEach(() => vi.unstubAllGlobals());

it("点了发送草稿就空了；等回执时退出，重开后是没发出，重发还是那个编号", () => {
  let raw = "";
  vi.stubGlobal("window", {});
  vi.stubGlobal("localStorage", { setItem: (_: string, v: string) => { raw = v; }, getItem: () => raw });
  const draft = make(), one = pack(talk, draft);
  expect(draft).toEqual({ text: "", files: [] });
  expect(one.id).toMatch(/^[A-Za-z0-9_-]{16,64}$/);
  keep({ snap: {}, selected: "", page: 0, desk: { talks: [], sendId: true } as unknown as Desk,
    talks: [["new:p", { draft, outgoing: [one, { ...one, id: "x", stage: "sent" }], items: [], more: false, expanded: [] }]] }, true);
  const back = kept(true)!.talks[0][1].outgoing!;
  expect(back.map(o => [o.id, o.stage])).toEqual([[one.id, "failed"]]);
  expect(request(back[0], full).sid).toBe(one.id);
  expect(request(back[0], full)).toEqual(request(one, full));
});

it.each(["text", "files", "who", "talk", "project", "same", "mode"])("放回输入框再发，编号还是不是原来的：%s", change => {
  const draft = make(), to = { ...talk }, one = pack(to, draft);
  reclaim(draft, failed(one));
  expect(draft).toMatchObject({ text: "test", files: ["one"] });
  if (change === "text") editDraft(draft, "other");
  if (change === "files") editDraft(draft, draft.text, ["two"]);
  if (change === "who") to.who = "other";
  if (change === "talk") to.id = "a";
  if (change === "project") to.project = "q";
  if (change === "mode") to.mode = "split";
  // 换分工不算换了一句：电脑收过的话，只回原来那段
  expect(pack(to, draft).id === one.id).toBe(["same", "mode"].includes(change));
});

it("输入框里还有别的字，放回来的接在前面，算新的一句", () => {
  const draft = make(), one = pack(talk, draft);
  editDraft(draft, "more");
  reclaim(draft, one);
  expect(draft.text).toBe("test\nmore");
  expect(pack(talk, draft).id).not.toBe(one.id);
});

it("旧电脑不传编号字段，也不替它关快速", () => {
  const arg = request(pack(talk, make()), {});
  expect(arg).not.toHaveProperty("sid");
  expect(arg.fast).toBeUndefined();
});

it("撤回内容不沿用之前的编号", () => {
  const draft = make(), one = pack(talk, draft);
  reclaim(draft, one);
  restoreUnsent(draft, { text: "other" });
  expect(pack(talk, draft).id).not.toBe(one.id);
});

it("重发时分工和权限照那段现在的样子，只紧不松", () => {
  const there: DeskTalk = { ...talk, id: "a", mode: "split", perm: "edits", fast: true, ultracode: true };
  const one = pack(there, make(), [me("m", "test")]);
  expect(request(one, full, { ...there, mode: "solo", perm: "ask" })).toMatchObject({ to: "same", talk: "a", mode: "solo", perm: "ask", fast: true, ultracode: true, sid: one.id });
  expect(request(one, full, { ...there, perm: "bypass" }).perm).toBe("edits");
});

it("只凭编号认送到：电脑上另发的同一句、另一份附件都不算", () => {
  const items = [me("a", "test"), me("b", "x")], one = pack({ ...talk, id: "t" }, make(), items);
  expect(arrived(one, [...items, me("c", "test", one.id)])).toBe(true);
  // 起点那条不在手里也认得
  expect(arrived(failed(one), [me("c", "改过的字", one.id)])).toBe(true);
  for (const sid of [undefined, "someone-else-0001"]) for (const stage of ["going", "failed"] as const)
    expect(arrived({ ...one, stage }, [...items, me("c", "test", sid)])).toBe(false);
  const bare = failed(pack({ ...talk, id: "t" }, { text: "", files: ["mine.png"] }, items));
  expect(arrived(bare, [...items, { ...me("c", ""), files: ["other.png"] } as DeskItem])).toBe(false);
});

it("老版电脑不带编号：回话说收到的照旧收掉，没回话的留着，重发还是那个编号", () => {
  const items = [me("a", "x")], one = pack({ ...talk, id: "t" }, make(), items), sent: Outgoing = { ...one, stage: "sent" };
  expect(arrived(sent, items)).toBe(false);
  expect(arrived(sent, [...items, me("c", "test")])).toBe(true);
  expect(arrived(sent, [me("z", "test")])).toBe(true);
  // 新版电脑上别处发来的那句，不能当成这一句
  expect(arrived(sent, [...items, me("c", "test", "someone-else-0001")])).toBe(false);
  expect(arrived(failed(one), [...items, me("c", "test")])).toBe(false);
  expect(request(failed(one), full).sid).toBe(one.id);
});

it("老版电脑没给分工表：新对话调过分工的，也不带它不认的字段", () => {
  const one = pack({ ...talk, mode: "split" }, make(), [], [{ id: "code", team: [{ who: "c" }] }]);
  expect(request(one, full)).toMatchObject({ mode: "split", lanes: [{ id: "code" }] });
  // 0.3.3 以前的 talk.send 只认这几样，多一个整句都不收
  const known = "project to talk mode boss model effort perm text files fast ultracode aside".split(" ");
  expect(Object.keys(request(one, {})).filter(k => !known.includes(k))).toEqual([]);
});

it("选附件的工夫草稿搬走了，附件跟着去；后来再选的还放在原处", () => {
  const a = make(), b: Draft = { text: "", files: [] }, c: Draft = { text: "", files: [] };
  const early = track(a), other = track(b);
  editDraft(a, "", []);
  moveDraft(a, b);
  const late = track(a);
  expect([early(), other(), late()].map(x => [a, b, c].indexOf(x))).toEqual([1, 1, 0]);
  moveDraft(b, c);
  moveDraft(a, b);
  expect([early(), other(), late()].map(x => [a, b, c].indexOf(x))).toEqual([2, 2, 1]);
});

it("换地方接着写：带过去，原来那份清掉", () => {
  const a = make(), b: Draft = { text: "b", files: [] };
  moveDraft(a, b);
  expect([a, b]).toEqual([{ text: "", files: [] }, { text: "b\ntest", files: ["one"] }]);
  moveDraft(b, b);
  expect(b.text).toBe("b\ntest");
});
