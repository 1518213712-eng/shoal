import { beforeEach, expect, it, vi } from "vitest";
import type { Desk, DeskTalk, RemoteCalls } from "../../../product/desk";
import type { ClientLike } from "../demo";
import type { Around, Conversation } from "./chat";
import type { Doors } from "./sidebar";
import { editDraft, pack } from "./send-draft";

/** 只换掉画面，留着真的：哪段对话记着什么、发到哪儿、发完去哪儿。 */
const page = vi.hoisted(() => ({ now: undefined as unknown, doors: undefined as unknown, said: [] as string[], dropped: 0 }));
type Page = { s: DeskTalk; c: Conversation; around: Around; home: boolean };
const now = () => page.now as Page, doors = () => page.doors as Doors;
vi.mock("./base", () => {
  const node = (): unknown => ({ hidden: false, offsetHeight: 0, dataset: {}, style: { setProperty() {} }, classList: { add() {}, toggle() {} }, append() {}, prepend() {}, remove() {}, focus() {}, replaceChildren() {}, setAttribute() {}, querySelector: () => null, querySelectorAll: () => [] });
  return { by: node, layer: node, tool: node, button: node, lang: "zh", t: (s: string) => s, close() {}, toast: (s: string) => { page.said.push(s); } };
});
vi.mock("./chat", () => ({ chat: (s: DeskTalk, c: Conversation, around: Around, _: unknown, home: boolean) => {
  page.now = { s, c, around, home };
  return { dispose() {}, mark() {}, leaving() {}, refresh() {}, push() {}, resync() {}, reload() {} };
} }));
vi.mock("./sidebar", () => ({ sidebar: (_: unknown, __: unknown, ___: unknown, d: Doors) => { page.doors = d; } }));
vi.mock("./pages", () => ({ pages: () => ({ go() {}, hide() {}, labels() {} }) }));
vi.mock("./job", () => ({ findJob() {}, updateJobs() {}, reconnectJobs() {}, job() {}, jobPush() {}, talkMenu() {} }));
vi.mock("./model", () => ({ begin: () => "medium" }));
vi.mock("./computer", () => ({ computer() {} }));
vi.mock("./shortcuts", () => ({ shortcuts() {} }));
vi.mock("./transfer", () => ({ continueTransfer() {}, dropTransfer: () => { page.dropped++; return true; } }));
vi.mock("./clip", () => ({ clipPush() {}, clipSync() {} }));
vi.mock("./shelf", () => ({ shelf() {}, shelfDrop() {}, shelfLeave: () => false, shelfPush() {}, shelfSync() {} }));
vi.mock("./notify", () => ({ notifications() {} }));
vi.mock("./power", () => ({ unlock() {} }));
vi.mock("./settings", () => ({ font() {} }));
vi.mock("../look/scene", () => ({ activity() {} }));
vi.mock("../demo", () => ({ DemoClient: class {} }));

type Send = { arg: RemoteCalls["talk.send"][0]; ok(talk: string): void; no(why: string): void };
let sends: Send[], plans: unknown[], client: ClientLike, mac: Desk, up: { refresh(): void }, phase: string;
const talk = (id: string, project = "p"): DeskTalk => ({ id, project, title: id, boss: "Claude", who: "claude", face: "claude", model: "m-" + id, effort: "high", mode: "split", perm: "ask", state: "done", since: 1, jobs: [] });
beforeEach(async () => {
  vi.useFakeTimers();
  vi.stubGlobal("window", globalThis);
  vi.stubGlobal("location", { search: "" });
  vi.stubGlobal("document", { addEventListener() {}, dispatchEvent() {}, querySelectorAll: () => [] });
  vi.stubGlobal("ResizeObserver", class { observe() {} });
  vi.stubGlobal("MutationObserver", class { observe() {} });
  sends = []; plans = []; page.said = []; page.dropped = 0; phase = "live";
  mac = {
    mac: { name: "Mac", app: "", os: "" }, lang: "zh", night: false, sendId: true, talks: [talk("a"), talk("b"), talk("c", "q")],
    members: [{ id: "claude", name: "Claude", face: "claude", ready: true, lead: true, models: [{ id: "m1", name: "M1", efforts: ["low", "medium", "high"] }] }],
    projects: [{ id: "p", name: "P", boss: "claude" }, { id: "q", name: "Q", boss: "claude" }],
  } as unknown as Desk;
  client = { snapshot: () => ({ phase, can: ["desk"] }), call: (op: string, arg: never) => {
    if (op === "desk.open") return Promise.resolve(structuredClone(mac));
    if (op === "talk.plan") { plans.push(arg); return new Promise(() => {}); }
    if (op !== "talk.send") return Promise.resolve({});
    return new Promise((ok, no) => sends.push({ arg, ok: t => ok({ talk: t }), no: why => no(Error(why)) }));
  } } as unknown as ClientLike;
  const { bind } = await import("./api"), { pocket } = await import("./pocket");
  bind(client);
  up = pocket(client, () => {}, () => {});
  up.refresh();
  await settle();
});
const settle = () => vi.advanceTimersByTimeAsync(0);
/** 和输入框点发送走的同一条路。 */
function send(text: string) {
  const { s, c, around } = now();
  editDraft(c.draft, text);
  const one = pack(s, c.draft, c.items);
  (c.outgoing ??= []).push(one);
  around.deliver(c, one);
  return one;
}

it("换对话时，没发完的字、附件、挑好的模型都留在原来那段", () => {
  doors().open("a");
  editDraft(now().c.draft, "写给甲的", ["x.png"]);
  now().c.options = { model: "picked", effort: "max" };
  doors().open("b");
  expect(now().s).toMatchObject({ id: "b", model: "m-b", effort: "high" });
  expect(now().c.draft).toEqual({ text: "", files: [] });
  editDraft(now().c.draft, "写给乙的");
  doors().open("a");
  expect(now().s).toMatchObject({ id: "a", model: "picked", effort: "max" });
  expect(now().c.draft).toMatchObject({ text: "写给甲的", files: ["x.png"] });
});

it("发到一半换走，没发出也只留在原来那段；重发还是同一个编号", async () => {
  doors().open("a");
  const one = send("甲的话");
  doors().open("b");
  sends[0]!.no("断了");
  await settle();
  expect(page.said).toEqual(["没发出"]);
  expect(now().c.outgoing ?? []).toEqual([]);
  expect(now().c.draft.text).toBe("");
  doors().open("a");
  expect(now().c.outgoing).toEqual([one]);
  expect(one).toMatchObject({ stage: "failed", why: "断了", text: "甲的话" });
  now().around.deliver(now().c, one);
  expect(sends.map(x => [x.arg.sid, x.arg.talk, x.arg.text])).toEqual([[one.id, "a", "甲的话"], [one.id, "a", "甲的话"]]);
});

it("新对话留在当前项目，每个项目各记各的，换项目时写好的和挑好的都带着", () => {
  doors().open("c");
  doors().create();
  expect(now()).toMatchObject({ home: false, s: { id: "", project: "q" } });
  editDraft(now().c.draft, "新的");
  now().c.options = { effort: "low" };
  doors().overview("p");
  expect(now()).toMatchObject({ home: true, s: { project: "p" }, c: { draft: { text: "" } } });
  doors().open("c");
  doors().create();
  expect(now().c.draft.text).toBe("新的");
  now().around.move("p");
  expect(now()).toMatchObject({ s: { project: "p", effort: "low" }, c: { draft: { text: "新的" } } });
  doors().overview("q");
  expect(now().c.draft.text).toBe("");
  expect(now().s.effort).toBe("medium");
});

it("新对话发出去的时候去了别处，不拽回来；回头再开一段是干净的", async () => {
  doors().overview("p");
  now().c.options = { effort: "low" };
  doors().overview("p");
  const one = send("开一段");
  // 从总览发的，跟到新对话那一页看着它出去
  expect(now()).toMatchObject({ home: false, s: { id: "" } });
  doors().open("b");
  sends[0]!.ok("new-1");
  await settle();
  expect(sends[0]!.arg).toMatchObject({ to: "new", project: "p", effort: "low", sid: one.id });
  expect(now().s.id).toBe("b");
  doors().overview("p");
  expect(now().s.effort).toBe("medium");
  expect(now().c.outgoing ?? []).toEqual([]);
});

it("刚切到单独就发，电脑还没回话，发出去的也是单独", async () => {
  doors().open("a");
  // 分工面板点「单独」走的就是这一句
  const { save } = await import("./pending");
  now().s.mode = "solo";
  save("a", { mode: "solo" });
  send("自己做");
  expect(plans).toEqual([{ talk: "a", mode: "solo" }]);
  expect(sends[0]!.arg).toMatchObject({ talk: "a", mode: "solo" });
});

/** 断开，再接上。换了电脑的话 next 是那一台。 */
async function again(next?: Partial<Desk>) {
  phase = "pair"; up.refresh();
  Object.assign(mac, next);
  phase = "live"; up.refresh();
  await settle();
}
it("用配对码换了一台电脑：没写完的不带过去，没传完的不接着传；换回来还在", async () => {
  const first = structuredClone(mac);
  doors().open("a");
  editDraft(now().c.draft, "写给第一台的", ["/first/x.png"]);
  await again();
  expect(now().c.draft.files).toEqual(["/first/x.png"]);
  expect(page.dropped).toBe(0);
  doors().create();
  editDraft(now().c.draft, "也是第一台的", ["/first/y.png"]);
  await again({ mac: { ...mac.mac, name: "Other" }, talks: [talk("z", "r")], projects: [{ id: "r", name: "R", boss: "claude" }] as Desk["projects"] });
  expect(page.dropped).toBe(1);
  expect(now()).toMatchObject({ s: { id: "z" }, c: { draft: { text: "", files: [] } } });
  doors().create();
  expect(now()).toMatchObject({ s: { project: "r" }, c: { draft: { text: "", files: [] } } });
  await again({ mac: first.mac, talks: first.talks, projects: first.projects });
  doors().open("a");
  expect(now().c.draft).toMatchObject({ text: "写给第一台的", files: ["/first/x.png"] });
});
