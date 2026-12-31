import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Ask, Project, Push, Talk } from "../../product/contract";
import type { GlanceRequest } from "../../product/shell";
import { glanceMenu } from "../../shell/src/glance";
import { counts, glance, launch } from "./glance";
import { hire, killTree } from "./own";
import { language } from "./language";

vi.mock("./own", () => ({ hire: vi.fn(), killTree: vi.fn() }));
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

const talk = (id: string, extra: Partial<Talk> = {}) =>
  ({ id, project: "p", title: "private", state: "work", ...extra } as Talk);
const ask = (talk: string) => ({ talk, title: "private" } as Ask);
function source() {
  const projects = [{ id: "p" }, { id: "q", quiet: true }] as Project[];
  const talks = new Map<string, { talk: Talk }>();
  for (const k of [talk("a"), talk("b"), talk("c", { gone: "archived" }), talk("d", { gone: "deleted" }),
    talk("e", { project: "q" }), talk("f", { quotaWait: {} }), talk("g", { project: "missing" }), talk("h", { state: "done" })])
    talks.set(k.id, { talk: k });
  return { store: { base: { projects }, talks }, asks: [ask("b"), ask("b"), ask("c"), ask("e"), ask("g")] };
}
function fake() {
  const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough() });
  const frames: string[] = [];
  child.stdin.on("data", data => frames.push(String(data)));
  return { child, frames, kill: vi.fn() };
}
const on: GlanceRequest = { t: "glance", seq: 1, enabled: true, lang: "zh", dark: true };
const ready = '{"ready":true}\n';
function setup() {
  const watchers = new Set<(p: Push) => void>(), data = source(), tell = vi.fn();
  const all: ReturnType<typeof fake>[] = [];
  const start = vi.fn(() => {
    const proc = fake();
    all.push(proc);
    return proc as unknown as ReturnType<typeof launch>;
  });
  const widget = glance(data, watchers, start, tell);
  return { ...widget, data, start, all, tell, watchers, push: (p: Push) => watchers.forEach(fn => fn(p)) };
}

it("启动参数与环境仅含助手位置所需的目录，停止通过原进程管理器", () => {
  const child = fake().child;
  vi.spyOn(fs, "accessSync").mockImplementation(() => {});
  vi.mocked(hire).mockReturnValueOnce(child as unknown as ReturnType<typeof hire>);
  launch("/fixture", "/sandbox").kill();
  expect(hire).toHaveBeenCalledWith("/fixture/native/glance/dist/sp-glance", [],
    { env: { SHARK_HOME: "/sandbox" }, stdio: ["pipe", "pipe", "ignore"] });
  expect(killTree).toHaveBeenCalledWith(child);
});

it("只计可见对话，按编号去重，确认优先于等待额度，删除与收起后重算", () => {
  const data = source(), stats = counts(data);
  expect(stats.get()).toEqual({ work: 1, ask: 1 });
  data.asks = [ask("f"), ask("f")];
  stats.change({ t: "set", asks: data.asks });
  expect(stats.get()).toEqual({ work: 2, ask: 1 });
  data.store.talks.delete("a");
  stats.change({ t: "talk-gone", id: "a" });
  expect(stats.get()).toEqual({ work: 1, ask: 1 });
  const project = data.store.base.projects[0]!;
  project.quiet = true;
  stats.change({ t: "project", project });
  expect(stats.get()).toEqual({ work: 0, ask: 0 });
  project.quiet = false;
  stats.change({ t: "project", project });
  expect(stats.get()).toEqual({ work: 1, ask: 1 });
});

it("只在变化时发固定字段，逐字输出、步骤、空闲不扫描，不受手机语言影响", () => {
  const w = setup();
  expect(w.watchers.size).toBe(0);
  w.request(on);
  const { child, frames } = w.all[0]!;
  language.run("en", () => child.emit("spawn"));
  expect(JSON.parse(frames[0]!)).toEqual({ work: 1, ask: 1, lang: "zh", dark: true,
    labels: { brand: "群游", work: "正在做", ask: "等你处理", idle: "空闲", pending: "查看待确认", new: "新对话", open: "打开群游", remove: "移除小组件" } });
  child.stdout.write(ready);
  const map = w.data.store.talks, keys = vi.spyOn(map, "keys"), get = vi.spyOn(map, "get");
  for (let i = 0; i < 1000; i++) w.push({ t: "add", thread: "a", id: "x", from: i, text: "private" });
  w.push({ t: "step", thread: "a", id: "x", step: { id: "s", at: 1, verb: "read", what: "private" } });
  vi.advanceTimersByTime(600000);
  expect(get).not.toHaveBeenCalled();
  const k = map.get("a")!.talk;
  w.push({ t: "talk", talk: k });
  w.request(on);
  expect(frames).toHaveLength(1);
  k.quotaWait = {};
  w.push({ t: "talk", talk: k });
  expect(keys).not.toHaveBeenCalled();
  w.request({ ...on, lang: "en", dark: false });
  expect(frames).toHaveLength(3);
  expect(JSON.parse(frames[2]!)).toMatchObject({ work: 0, ask: 1, dark: false, lang: "en", labels: { brand: "Shoal", new: "New chat", idle: "Idle", ask: "Needs you" } });
  expect(frames.join("")).not.toContain("private");
  w.disconnect();
  child.emit("close");
});

it("启动与存活都不算就绪，等待中照常更新，分片回执只认一次，之后才接收点击", () => {
  const w = setup();
  w.request(on);
  const { child, frames } = w.all[0]!;
  child.stdout.write(ready);
  child.emit("spawn");
  vi.advanceTimersByTime(3000);
  w.request({ ...on, dark: false });
  w.data.asks = [];
  w.push({ t: "set", asks: [] });
  expect(frames).toHaveLength(3);
  expect(JSON.parse(frames[2]!)).toMatchObject({ dark: false, work: 2, ask: 0 });
  for (const line of [
    'not json', 'true', 'null', '[{"ready":true}]', '{"ready":false}', '{"ready":"true"}', '{"ready":1}',
    '{"ready":true,"action":"open"}', '{"ready":false,"ready":true}', '{"ready":true,"x":0}',
    " ".repeat(200) + '{"ready":true}', '{"action":"open"}', '{"action":"pending"}', '{"action":"remove"}',
  ]) child.stdout.write(line + "\n");
  child.stdout.write('{"action":"new"}\n{"rea');
  child.stdout.write('dy":true}');
  expect(w.tell).not.toHaveBeenCalled();
  child.stdout.write('\r\n' + ready + '{"action":"open"}\n' + ready);
  vi.advanceTimersByTime(60000);
  expect(w.tell.mock.calls.map(([m]) => m)).toEqual([
    { t: "glance", seq: 1, enabled: true },
    { t: "glance", seq: 1, enabled: true, action: "open" },
  ]);
  expect(vi.getTimerCount()).toBe(0);
  w.disconnect();
  child.emit("close");
});

it("分块命令严格校验，移除即注销，过时的回调和请求无效", () => {
  const w = setup();
  w.request(on);
  const { child, kill } = w.all[0]!;
  child.emit("spawn");
  child.stdout.write(ready);
  expect(w.tell).toHaveBeenCalledOnce();
  w.tell.mockClear();
  child.stdout.write('{"action":"approve"}\n{"action":"new","text":"private"}\n' + " ".repeat(256) + '{"action":"open"}\n{"act');
  expect(w.tell).not.toHaveBeenCalled();
  child.stdout.write('ion":"new"}\n{"action":"pending"}\n{"action":"open"}\n{"action":"remove"}\n{"action":"new"}\n');
  expect(w.tell.mock.calls.map(([m]) => m.action)).toEqual(["new", "pending", "open", "remove"]);
  expect(kill).toHaveBeenCalledOnce();
  expect(w.watchers.size).toBe(0);
  child.emit("close");
  w.request(on);
  vi.advanceTimersByTime(20000);
  expect(w.start).toHaveBeenCalledOnce();
  expect(w.tell).toHaveBeenCalledTimes(4);
});

it("关闭、重开、断线后接管都等旧助手释放，每次只有一个订阅", () => {
  const w = setup();
  w.request(on);
  const first = w.all[0]!;
  w.request({ ...on, seq: 2, enabled: false });
  w.request({ ...on, seq: 3 });
  w.request({ ...on, seq: 2 });
  first.child.emit("spawn");
  first.child.stdout.write(ready);
  expect(first.frames).toHaveLength(0);
  expect(w.all).toHaveLength(1);
  first.child.emit("close");
  expect(w.watchers.size).toBe(1);
  w.all[1]!.child.emit("spawn");
  w.all[1]!.child.stdout.write('{"ready":');
  w.disconnect();
  w.request(on);
  w.all[1]!.child.stdout.write('true}\n{"action":"remove"}\n');
  w.all[1]!.child.emit("close");
  const last = w.all[2]!;
  last.child.emit("spawn");
  vi.advanceTimersByTime(500);
  first.child.stdout.write(ready + '{"action":"open"}\n');
  expect(w.tell).not.toHaveBeenCalled();
  last.child.stdout.write(ready);
  expect(w.tell).toHaveBeenCalledOnce(); expect(w.tell).toHaveBeenCalledWith({ t: "glance", enabled: true, seq: 1 });
  w.disconnect();
  last.child.emit("close");
  expect(w.watchers.size).toBe(0);
  for (const proc of w.all) {
    expect(proc.kill).toHaveBeenCalledOnce();
    expect(proc.child.stdout.listenerCount("data")).toBe(0);
  }
});

it.each(["throw", "error", "close", "timeout", "pipe", "stdout", "exit", "hang", "end", "write"])("启动或通信失败 %s 不假报开启也不自动重试", kind => {
  const w = setup();
  if (kind === "throw") w.start.mockImplementationOnce(() => { throw Error("missing"); });
  w.request(on);
  const child = w.all[0]?.child;
  if (kind === "pipe") { child!.emit("spawn"); child!.stdin.emit("error", Error("EPIPE")); }
  if (kind === "error") child!.emit("error", Error("ENOENT"));
  if (kind === "timeout") vi.advanceTimersByTime(6000);
  if (kind === "write") {
    vi.spyOn(child!.stdin, "write").mockImplementation(() => { throw Error("EPIPE"); });
    child!.emit("spawn");
  }
  if (kind === "hang") {
    child!.emit("spawn");
    for (let i = 0; i < 6; i++) {
      w.request({ ...on, dark: i % 2 === 0 });
      vi.advanceTimersByTime(1000);
    }
  }
  if (kind === "exit" || kind === "stdout" || kind === "end") {
    child!.emit("spawn");
    if (kind === "exit") child!.emit("exit", 0);
    if (kind === "stdout") child!.stdout.emit("error", Error("EIO"));
    if (kind === "end") child!.stdout.emit("end");
  }
  if (kind !== "close") expect(w.watchers.size).toBe(0);
  child?.stdout.write(ready + '{"action":"new"}\n');
  child?.emit("close");
  if (child) expect(w.all[0]!.kill).toHaveBeenCalledOnce();
  vi.advanceTimersByTime(60000);
  w.request(on);
  expect(w.tell).toHaveBeenCalledOnce(); expect(w.tell).toHaveBeenCalledWith({ t: "glance", enabled: false, seq: 1 });
  expect(w.start).toHaveBeenCalledOnce();
  expect(w.watchers.size).toBe(0);
});

it("写管道拥堵只补最后的状态，运行中退出撤销勾选且不重启", () => {
  const w = setup();
  w.request(on);
  const { child, frames } = w.all[0]!;
  vi.spyOn(child.stdin, "write").mockReturnValueOnce(false);
  child.emit("spawn");
  child.stdout.write(ready);
  vi.advanceTimersByTime(500);
  expect(w.tell).toHaveBeenLastCalledWith({ t: "glance", seq: 1, enabled: true });
  const k = w.data.store.talks.get("a")!.talk;
  for (let i = 0; i <= 100; i++) {
    k.state = i % 2 ? "work" : "done";
    w.push({ t: "talk", talk: k });
  }
  w.request({ ...on, lang: "en" });
  expect(frames).toHaveLength(0);
  child.stdin.emit("drain");
  expect(frames).toHaveLength(1);
  expect(JSON.parse(frames[0]!)).toMatchObject({ work: 0, ask: 1, lang: "en" });
  child.emit("exit");
  child.emit("close");
  vi.advanceTimersByTime(60000);
  expect(w.tell).toHaveBeenLastCalledWith({ t: "glance", seq: 1, enabled: false });
  expect(w.watchers.size).toBe(0);
  expect(w.start).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});

it("假 IPC 串联菜单与助手：接管重新等回执，超时清除选择，主动开关和原生移除都能收尾", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "glance-reconnect-"));
  const w = setup(), focus = vi.fn(), warn = vi.fn();
  const menu = glanceMenu(dir, vi.fn(), focus, warn);
  const saved = () => fs.existsSync(path.join(dir, "glance-enabled"));
  const attach = () => menu.attach(w.request, { dark: true, lang: "zh" });
  w.tell.mockImplementation(m => menu.receive(m));
  try {
    attach();
    menu.toggle();
    const first = w.all[0]!.child;
    first.emit("spawn");
    first.stdout.write('{"action":"new"}\n');
    expect(focus).not.toHaveBeenCalled();
    expect(saved()).toBe(false);
    first.stdout.write(ready);
    expect(menu.checked && saved()).toBe(true);
    menu.detach();
    w.disconnect();
    attach();
    expect(saved()).toBe(true);
    expect(menu.checked).toBe(false);
    first.emit("close");
    const second = w.all[1]!.child;
    second.emit("spawn");
    first.stdout.write(ready + '{"action":"remove"}\n');
    expect(saved()).toBe(true);
    expect(menu.checked).toBe(false);
    vi.advanceTimersByTime(5001);
    second.stdout.write(ready);
    second.emit("close");
    expect(saved()).toBe(false);
    expect(menu.checked).toBe(false);
    expect(w.watchers.size).toBe(0);
    expect(w.start).toHaveBeenCalledTimes(2);
    menu.toggle();
    const third = w.all[2]!;
    third.child.emit("spawn");
    third.child.stdout.write(ready);
    expect(menu.checked && saved()).toBe(true);
    third.kill.mockImplementationOnce(() => third.child.emit("close"));
    menu.toggle();
    expect(saved()).toBe(false);
    expect(w.start).toHaveBeenCalledTimes(3);
    menu.toggle();
    const last = w.all[3]!;
    last.child.emit("spawn");
    last.kill.mockImplementationOnce(() => last.child.emit("close"));
    last.child.stdout.write(ready + '{"action":"open"}\n{"action":"remove"}\n');
    expect(focus).toHaveBeenCalledOnce();
    expect(menu.take()).toBeUndefined();
    expect(menu.checked).toBe(false);
    expect(saved()).toBe(false);
    expect(w.start).toHaveBeenCalledTimes(4);
    expect(w.watchers.size).toBe(0);
    expect(warn).not.toHaveBeenCalled();
    for (const proc of w.all) expect(proc.kill).toHaveBeenCalledOnce();
  } finally {
    w.disconnect();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
