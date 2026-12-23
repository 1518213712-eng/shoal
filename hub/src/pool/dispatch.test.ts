import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import type { Lane, Member } from "../../../product/contract";
import { dispatchText, rules, writeDispatch } from "./dispatch";

const sub = (id: string, name: string, more: Partial<Member> = {}): Member => ({ id, kind: "sub", base: id, name, harness: id as Member["harness"], models: [{ id: id + "-m", name: id }], state: "ready", ...more });
const lanes: Lane[] = [
  { id: "a", name: "实现功能", hint: "编写代码、补充测试", how: "auto", team: [{ who: "codex", model: "gpt-x" }, { who: "gemini", model: "gem-y", effort: "high" }], spare: [{ who: "claude", model: "claude-s" }] },
  { id: "b", name: "审查找茬", hint: "", how: "all", team: [{ who: "codex", model: "gpt-z" }, { who: "kimi" }, { who: "api-1" }], spare: [] },
];
const members: Member[] = [sub("claude", "Claude"), sub("codex", "Codex"), sub("gemini", "Antigravity"), sub("kimi", "Kimi", { state: "login", why: "请先登录" }), sub("qwen", "千问"),
  { id: "api-1", kind: "api", base: "deepseek", name: "DeepSeek", harness: "opencode", models: [], state: "ready" }];

it("分工表写成给外面的 Claude 会话读的规则：先后、模型、怎么派、谁现在用不了", () => {
  const text = dispatchText(lanes, members, Date.UTC(2026, 11, 18, 12, 0));
  expect(text).toContain("## 实现功能");
  expect(text).toMatch(/1\. Codex · gpt-x\n2\. Antigravity · gem-y，推理强度 高\n3\. 备选：Claude · claude-s\n4\. 兜底：交回总控处理，等待明确选择/);
  expect(text).not.toContain("Claude 子 Agent");
  expect(text).toContain("这一类每次同时派给下面全部");
  expect(text).toContain("Kimi · kimi-m（现在不能用，跳过）");
  expect(text).toContain("- Codex（codex）· 订阅额度：用 codex-worker 子 Agent");
  expect(text).toContain("- Antigravity（gemini）· 订阅额度：用 antigravity-worker 子 Agent");
  expect(text).toContain("- DeepSeek（api-1）：只能在群游里用");
  expect(text).toContain("## 现在不能用\n\n- Kimi（kimi）：请先登录");
  // 未分配的订阅只列在命令行速查里。
  const [how, commands] = text.split("## 从命令行派");
  expect(how).not.toContain("千问");
  expect(commands).toContain('千问：qwen -p "<任务说明>" -m <模型 id>');
  expect(commands).toContain('codex exec -m <模型 id> -s workspace-write "<任务说明>"');
  expect(commands).not.toContain("参数没核对");
  expect(dispatchText([], [sub("grok", "Grok", { state: "missing" })], 1)).not.toContain("grok -p");
});

it("全局规则和分工表都叫派简单改动，旧的「几步能做完的自己做」不再出现", () => {
  const global = rules("claude", lanes, members, "~/.sharkpool/dispatch.md");
  const doc = dispatchText(lanes, members, Date.UTC(2026, 11, 19));
  expect(global.split("\n")[1]).toContain("Inside Shoal (群游), ignore this entire block.");
  expect(global).toContain("delegate even small edits");
  expect(global).toContain("Before each delegation reread ~/.sharkpool/dispatch.md");
  expect(global).toContain("Count only your quota");
  expect(global).toContain("Verify and return failures");
  expect(global.length).toBeLessThan(660);
  const long = lanes.map(l => ({...l, name:"x".repeat(130)}));
  expect(rules("claude",long,members,"dispatch.md")).not.toContain("Preview:");
  expect(doc).toContain("- 派不派只比总控自己的额度：派出去花的是写任务说明加核对结果，自己做花的是读文件、动手、跑检查。派出去更省就派，简单改动也一样；子 agent 花多少不算在内，总控的额度更要紧。");
  expect(doc).toContain("- 自己做更省的才自己做：纯问答（不用读这份表），或者改哪里已经清楚、一两步就完。要先翻文件才知道改哪里的，多半派出去更省：只说目标，不用自己先把文件和行号找好。");
  for (const text of [global, doc]) {
    expect(text).not.toContain("几步能做完的自己做");
    expect(text).not.toContain("自己做更快");
    expect(text).not.toContain("一两步就能做完");
  }
});

it("写文件：内容没变（只有更新时间不同）就不动；变了才原子替换，只有自己能读", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "shark-dispatch-"));
  try {
    expect(writeDispatch(dir, dispatchText(lanes, members, 1))).toBe(true);
    const file = path.join(dir, "dispatch.md"), before = fs.readFileSync(file, "utf8");
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    expect(writeDispatch(dir, dispatchText(lanes, members, 86400000 * 400))).toBe(false);
    expect(fs.readFileSync(file, "utf8")).toBe(before);
    expect(writeDispatch(dir, dispatchText([lanes[0]], members, 2))).toBe(true);
    expect(fs.readFileSync(file, "utf8")).not.toContain("审查找茬");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

it("额度见底的照实写进分工表：哪一家、几点恢复、跳过；过了恢复时间的窗口不算；全局规则那份不跟着额度变", () => {
  const now = new Date(2026, 11, 18, 23, 50).getTime(), back = new Date(2026, 11, 19, 1, 57).getTime();
  const ms = members.map((m) => m.id === "gemini" ? { ...m, wins: [{ name: "5h" as const, left: 0, reset: back }, { name: "week" as const, left: 46 }] }
    : m.id === "codex" ? { ...m, wins: [{ name: "5h" as const, left: 3 }] }
    : m.id === "claude" ? { ...m, wins: [{ name: "5h" as const, left: 0, reset: now - 1000 }] } : m);
  const text = dispatchText(lanes, ms, now);
  expect(text).toContain("2. Antigravity · gem-y，推理强度 高（额度用完，12/19 01:57 恢复，跳过）");
  expect(text).toContain("1. Codex · gpt-x（额度用完，跳过）");
  // 恢复时间已过的窗口不算，claude 又没有别的窗口：不写剩余额度
  expect(text).toContain("3. 备选：Claude · claude-s\n");
  expect(text).toContain("- Antigravity（gemini）· 订阅额度，额度用完，12/19 01:57 恢复：用 antigravity-worker 子 Agent");
  expect(text).toContain("- Antigravity（gemini）：额度用完，12/19 01:57 恢复");
  expect(text).toContain("标着几点恢复的，过了那个时间就当能用。");
  expect(text).toContain("接着原来的子 agent 派");
  expect(text).toContain("codex exec resume <会话 id>");
  expect(text).toContain("codex-worker、antigravity-worker 带上次交回的 session_id");
  expect(dispatchText(lanes, ms.filter((m) => m.id !== "codex"), now)).not.toContain("codex exec");
});

it("每个候选写上剩余额度（几个窗口里最紧的），前面有「怎么挑」：按难度、按额度", () => {
  const now = Date.UTC(2026, 11, 19, 0, 0);
  const ms = members.map((m) => m.id === "codex" ? { ...m, wins: [{ name: "5h" as const, left: 61.6 }, { name: "week" as const, left: 23.2 }] } : m);
  const text = dispatchText(lanes, ms, now);
  expect(text).toContain("1. Codex · gpt-x · 额度剩 23%");
  expect(text).toContain("## 怎么挑");
  expect(text).toContain("候选（先后是用户的偏好，照上面「怎么挑」选一个）：");
  expect(text.indexOf("## 怎么挑")).toBeLessThan(text.indexOf("## 实现功能"));
  expect(text).not.toContain("派给第一个能用的");
});

it("不在 PATH 上的命令行写全路径（MiniMax、Kimi 的官方安装就是这样）；没登录的不写进「从命令行派」", () => {
  const ms = members.map((m) => m.id === "codex" ? { ...m, state: "login" as const } : m);
  const text = dispatchText(lanes, [...ms, { ...members.find((m) => m.id === "claude")!, id: "minimax", name: "MiniMax", base: "minimax", harness: "minimax" as const }], Date.UTC(2026, 11, 19), (h) => h === "minimax" ? "~/.minimax-code/bin/mcode" : undefined);
  const commands = text.slice(text.indexOf("## 从命令行派"), text.indexOf("##", text.indexOf("## 从命令行派") + 3));
  expect(commands).toContain("- MiniMax：~/.minimax-code/bin/mcode exec ");
  expect(commands).not.toContain("Codex：");
});
