import { afterEach, expect, it, vi } from "vitest";
import type { Desk, DeskTalk, RemoteCalls } from "../../../product/desk";
import { editDraft, restoreUnsent, sendDraft, type Draft } from "./send-draft";
import { keep, kept } from "./kept";

const talk: DeskTalk = { id: "", project: "p", who: "c", face: "c", boss: "C", title: "", state: "done", perm: "ask", since: 1, jobs: [] };
const make = (): Draft => ({ text: "test", files: ["one"] });
type Args = RemoteCalls["talk.send"][0];
const fail = async (_: Args) => { throw Error("offline"); };
const ok = async (_: Args) => ({ talk: "a" });
afterEach(() => vi.unstubAllGlobals());

it("等待回执时退出，重开后沿用编号，收到回执清掉编号", async () => {
  let raw = "";
  vi.stubGlobal("window", {});
  vi.stubGlobal("localStorage", { setItem: (_: string, v: string) => { raw = v; }, getItem: () => raw });
  const draft = make();
  draft.sending = true;
  const failed = sendDraft(talk, draft, true, fail);
  const sid = draft.retry?.sid;
  expect(sid).toMatch(/^[A-Za-z0-9_-]{16,64}$/);
  keep({ snap: {}, selected: "", page: 0, desk: { talks: [], sendId: true } as unknown as Desk,
    talks: [["new:p", { draft, items: [], more: false, expanded: [] }]] }, true);
  await expect(failed).rejects.toThrow("offline");
  const restored = kept(true)!.talks[0][1].draft;
  expect(restored.sending).toBe(false);
  const send = vi.fn(ok);
  await sendDraft(talk, restored, true, send);
  expect(send.mock.calls[0][0].sid).toBe(sid);
  expect(restored.retry).toBeUndefined();
  editDraft(restored, "test", ["one"]);
  await sendDraft(talk, restored, true, send);
  expect(send.mock.calls[1][0].sid).not.toBe(sid);
});

it.each(["text", "files", "who", "talk", "project", "same"])("重试时核对 %s", async change => {
  const draft = make(), to = { ...talk };
  await expect(sendDraft(to, draft, true, fail)).rejects.toThrow("offline");
  const sid = draft.retry!.sid;
  if (change === "text") editDraft(draft, "other");
  if (change === "files") editDraft(draft, draft.text, ["two"]);
  if (change === "who") to.who = "other";
  if (change === "talk") to.id = "a";
  if (change === "project") to.project = "q";
  const send = vi.fn(ok);
  await sendDraft(to, draft, true, send);
  expect(send.mock.calls[0][0].sid === sid).toBe(change === "same");
});

it("旧电脑不传编号字段", async () => {
  const draft = make(), send = vi.fn(ok);
  await expect(sendDraft(talk, draft, true, fail)).rejects.toThrow("offline");
  await sendDraft(talk, draft, false, send);
  expect(send.mock.calls[0][0]).not.toHaveProperty("sid");
});

it("撤回内容不沿用之前的编号", async () => {
  const draft = make(), send = vi.fn(ok);
  await expect(sendDraft(talk, draft, true, fail)).rejects.toThrow("offline");
  const sid = draft.retry!.sid;
  restoreUnsent(draft, { text: "other" });
  await sendDraft(talk, draft, true, send);
  expect(send.mock.calls[0][0].sid).not.toBe(sid);
});
