import { afterAll, beforeAll, expect, it, vi } from "vitest";
import type { Ask } from "../../../product/contract";
import { decisions } from "../decisions";

const area = { id: "p", name: "甲", path: "/work/a" };
const sample = (id: string): Ask => ({ id, area, talk:"t", project:"p", who:"codex", at:1, kind:"run", title:"pwd" });
const A = { asks: [] as Ask[], talks:[{ id:"t" }], settings:{ lang:"zh" } };
const answer = vi.fn(), toast = vi.fn();
const drafts = new Map<string,{text:string}>();
const redraw = vi.fn();
vi.mock("../live", () => ({ A, link:{ on:true } }));
vi.mock("../act", () => ({ asking: () => A.asks[0], pendingHere: () => A.asks, answer, redraw }));
vi.mock("../state", () => ({ S:{talk:"t"}, project: () => A, runs: () => [] }));
vi.mock("../water", () => ({ geo:{ finX:[] }, layout:vi.fn(), colorOf:String }));
vi.mock("../bits", () => ({ $:(s:string) => s === "#ask" ? card : s === "#text" ? text : s === "#ask .ask" ? card : new Control(), esc:String, logo:()=>"" }));
vi.mock("../trace", () => ({ callName:String }));
vi.mock("../data", async importOriginal => ({ ...await importOriginal<object>(), ai:() => ({name:"Codex"}), say:vi.fn() }));
vi.mock("../pop", () => ({ popOpen:() => false }));
vi.mock("./draft", () => ({ drafts, draftId:"p/t", forgetDraft:(key:string) => drafts.delete(key) }));
vi.mock("./composer", () => ({ drawBox:vi.fn() }));
vi.mock("./chat", () => ({ chatView:{} }));
vi.mock("./pages", () => ({}));
vi.mock("./notice", () => ({ toast }));
vi.mock("./chrome", () => ({
  calm:{matches:true},
  put(el: typeof card, html: string) {
    if (el.dataset.h === html) return false;
    el.dataset.h = html;
    for (const b of el.buttons) b.isConnected = false;
    el.buttons = [...html.matchAll(/<button [^>]*data-act="([^"]+)"(?: data-id="([^"]*)")?/g)]
      .map(([,act,id]) => new Control({act,id}));
    return true;
  },
}));

class Control {
  isConnected = true;
  disabled = false;
  classList = { toggle:vi.fn() };
  constructor(public dataset:Record<string,string|undefined> = {}) {}
  focus() { doc.activeElement = this; }
}
const text = new Control();
const doc = { activeElement:text, addEventListener:vi.fn(), documentElement:{ style:{ setProperty:vi.fn() } } };
const savingNote = { hidden:true, textContent:"" };
const card = Object.assign(new Control(), {
  buttons:[] as Control[], contains:(b:Control) => card.buttons.includes(b),
  querySelector:(selector:string) => selector === ".ask-saving" ? savingNote : null, querySelectorAll:() => card.buttons,
});
let now = 0;
let questions: typeof import("./questions"), ask: typeof import("../ask");
beforeAll(async () => {
  vi.stubGlobal("document",doc);
  vi.stubGlobal("window",{dispatchEvent:vi.fn()});
  vi.stubGlobal("CustomEvent",class {});
  vi.stubGlobal("HTMLElement",Control);
  vi.stubGlobal("performance",{ now:() => now });
  questions = await import("./questions");
  ask = await import("../ask");
});
afterAll(() => vi.unstubAllGlobals());
function draw(...asks:Ask[]) { A.asks = asks; questions.drawAsk(); }
const button = (act:string, id?:string) => card.buttons.find(b=>b.dataset.act === act && (!id || b.dataset.id === id))!;

it("分页消失时焦点回输入框，增减分页均重新保护 400 毫秒", () => {
  const a = sample("page"), b = sample("other");
  draw(a); now += 401;
  button("always").focus();
  draw(a,b);
  expect.soft(doc.activeElement.dataset.act).toBe("always");
  expect.soft(ask.tooSoon()).toBe(true);
  now += 401;
  button("prevAsk").focus();
  draw(a);
  expect.soft(doc.activeElement === text).toBe(true);
  now += 399;
  expect(ask.tooSoon()).toBe(true);
  now++;
  expect(ask.tooSoon()).toBe(false);
});

it("同号请求改范围时刷新按钮和保护，换号时不把焦点交给新请求", () => {
  const a = sample("scope");
  draw(a); now += 401;
  button("always").focus();
  draw({...a, area:undefined});
  expect(doc.activeElement === text).toBe(true);
  expect(ask.tooSoon()).toBe(true);
  expect(card.dataset.h).not.toContain("allowTalk");
  button("yes").focus();
  draw(sample("rebound"));
  expect(doc.activeElement === text).toBe(true);
});

it("合并选择卡按选项恢复焦点，标题、选项和任务集合各自触发重绘", () => {
  const a:Ask = {...sample("batch"), kind:"choice", jobs:["1","2"], options:[{title:"甲"},{title:"乙"},{title:"丙"}]};
  draw(a); now += 401;
  button("choose","丙").focus();
  draw(a,sample("second"));
  expect.soft(doc.activeElement.dataset.id).toBe("丙");
  for (const patch of [{title:"三件"}, {options:[{title:"丙"}]}, {jobs:["1","2","3"]}]) {
    const prev = button("choose","丙");
    now += 401;
    Object.assign(a,patch);
    draw(a,sample("second"));
    expect.soft(prev.isConnected).toBe(false);
    expect.soft(ask.tooSoon()).toBe(true);
  }
  expect(card.dataset.h).toContain("三件");
  expect(card.dataset.h).not.toContain('data-id="乙"');
});

it("截断命令标出未显示字数，禁止两种免问，仍可单次处理", () => {
  const a = {...sample("cut"), title:"x".repeat(120)};
  draw(a);
  draw({...a, cut:37});
  expect.soft(card.dataset.h).toContain("后面还有 37 字没显示");
  expect.soft(card.dataset.h).not.toContain("查看完整命令");
  expect.soft(card.buttons.map(b => b.dataset.act)).toEqual(["yes","no"]);
  now += 401;
  answer.mockRejectedValue(new Error("不可授权"));
  expect.soft(questions.reply({do:"always"})).toBe(false);
  expect.soft(questions.reply({do:"talk"})).toBe(false);
  expect(answer).not.toHaveBeenCalled();
});

it("授权没存上时原卡显示原因，可重试且不写批准记录", async () => {
  const a = sample("disk");
  draw(a); now += 401;
  answer.mockRejectedValue(new Error("授权未保存，请检查磁盘空间后重试"));
  expect(questions.reply({do:"talk"})).toBe(true);
  await vi.waitFor(() => expect(questions.answering.has(a.id)).toBe(false));
  expect(decisions.page("t",0,Infinity)).toEqual([]);
  expect(toast).not.toHaveBeenCalled();
  expect(card.dataset.h).toContain("授权未保存，请检查磁盘空间后重试");
  draw(sample("next"),a);
  expect(card.dataset.h).not.toContain("授权未保存，请检查磁盘空间后重试");
  draw(a); now += 401;
  expect(questions.reply({do:"always"})).toBe(true);
  await vi.waitFor(() => expect(questions.answering.has(a.id)).toBe(false));
});

for (const saving of ["always","talk"] as const) {
  it(`别处正在保存 ${saving} 时停用操作，保留输入焦点，解除后只接受手动重选`, async () => {
    const a = {...sample(saving), title:"x".repeat(130)};
    draw(a, sample("other")); now += 401;
    text.focus();
    answer.mockClear();
    draw({...a,saving}, sample("other"));
    const label = saving === "always" ? "正在保存：本项目始终允许" : "正在保存：这段对话里都允许";
    expect.soft(savingNote.hidden).toBe(false);
    expect.soft(savingNote.textContent).toBe(label);
    expect.soft(card.buttons.every(b => b.disabled)).toBe(true);
    expect.soft(card.dataset.h).toContain("<summary>");
    expect.soft(doc.activeElement === text).toBe(true);
    now += 800;
    questions.submitAnswer();
    for (const action of ["yes","no","talk","always"] as const) expect.soft(questions.reply({do:action})).toBe(false);
    await vi.waitFor(() => expect(questions.answering.size).toBe(0));
    draw(a,sample("other"));
    expect.soft(savingNote.hidden).toBe(true);
    expect.soft(card.buttons.every(b => !b.disabled)).toBe(true);
    expect.soft(ask.tooSoon()).toBe(true);
    now += 401;
    expect(answer).not.toHaveBeenCalled();
    expect(ask.tooSoon()).toBe(false);
  });

  for (const action of ["yes","no","talk","always"] as const) {
    if (saving === action) continue;
    it(`抢答被退回 ${saving} → ${action}，卡内显示原因，保留原稿且不记收据`, async () => {
      const a = sample(saving + action), key = "p/t/" + a.id;
      draw(a); now += 401;
      const reason = "正在保存先前的选择，请稍候";
      const original = "  拒绝原因\n  第二行  ";
      if (action === "no") drafts.set(key, {text:original});
      let reject!: (e:Error) => void;
      const result = new Promise<object>((_, fail) => { reject = fail; });
      answer.mockReturnValueOnce(result);
      expect(questions.reply({do:action})).toBe(true);
      expect(decisions.page("t",0,Infinity)).toEqual([]);
      draw({...a,saving});
      reject(new Error(reason));
      await vi.waitFor(() => expect(questions.answering.has(a.id)).toBe(false));
      expect.soft(savingNote.textContent).toBe(saving === "always" ? "正在保存：本项目始终允许" : "正在保存：这段对话里都允许");
      expect.soft(card.dataset.h).toContain(reason);
      expect.soft(decisions.page("t",0,Infinity)).toEqual([]);
      expect.soft(redraw).not.toHaveBeenCalled();
      if (action === "no") expect.soft(drafts.get(key)?.text).toBe(original);
      drafts.delete(key);
    });
  }
}

it("保存失败与解除标记同时到达，原卡保留后台退回的原因", async () => {
  const a = sample("same-frame");
  draw(a); now += 401;
  const reason = "授权未保存，请检查磁盘空间后重试";
  answer.mockRejectedValueOnce(new Error(reason));
  expect(questions.reply({do:"always"})).toBe(true);
  draw({...a,saving:"always"});
  expect.soft(card.buttons.every(b => b.disabled)).toBe(true);
  A.asks = [a];
  await vi.waitFor(() => expect(questions.answering.has(a.id)).toBe(false));
  expect(card.dataset.h).toContain(reason);
});

it("甲的授权回执只记录已确认动作，不删除乙没送出的拒绝草稿", async () => {
  const a = sample("two-windows"), key = "p/t/" + a.id;
  draw(a); now += 401;
  const other = {text:"  另一窗口的理由\n  "};
  drafts.set(key, other);
  answer.mockResolvedValueOnce({});
  expect(questions.reply({do:"always"})).toBe(true);
  expect(decisions.page("t",0,Infinity)).toEqual([]);
  await vi.waitFor(() => expect(questions.answering.has(a.id)).toBe(false));
  expect(decisions.page("t",0,Infinity).map(d=>d.action)).toEqual(["always"]);
  expect(drafts.get(key)).toBe(other);
  drafts.delete(key);
  decisions.delete("t");
});
