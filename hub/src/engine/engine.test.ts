// 确认框上写的要和真会发生的一样；拿不准、出错、没答的都不能当成同意。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { projectFiles } from "./boundary";
import { acpCard } from "./acp";
import { Bridge } from "./bridge";
import { approveClaude, claudeArgs, claudePrompt } from "./claude";
import { codexArgs, codexAsk, codexPolicy, unwrap } from "./codex";
import { broke, inside, reason } from "./text";

const cwd = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "shark-engine-"))), out = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "shark-out-")));
fs.mkdirSync(path.join(cwd, "src")); fs.symlinkSync(out, path.join(cwd, "link"));
afterAll(() => { for (const d of [cwd, out]) fs.rmSync(d, { recursive: true, force: true }); });

describe("什么算改项目里的文件", () => {
  it("外面的、绕出去的、软链出去的、点开头的都不算", async () => {
    expect(await Promise.all(["src/a.ts", path.join(cwd, "new/b.ts")].map((f) => inside(f, cwd)))).toEqual([true, true]);
    for (const f of ["../x", "/etc/hosts", "src/../../x", "link/x", ".git/hooks/pre-commit", ".claude/settings.json", "src/.env", "", undefined, 3, cwd]) expect(await inside(f, cwd), String(f)).toBe(false);
  });
});

describe("Codex", () => {
  it("订阅账号保留 Codex 自己的 MCP，隔离模式清空用户配置", () => {
    const plug = { server: "pool_test", command: "node", args: [], env: { SP_URL: "http://127.0.0.1", SP_KEY: "key" }, close() {} };
    const base = { lean: false, tools: [], launch: { args: [], env: {} } };
    expect(codexArgs({ ...base, userMcp: true } as never, plug)).not.toContain("mcp_servers={}");
    expect(codexArgs({ ...base, userMcp: false } as never, plug)).toContain("mcp_servers={}");
  });
  it("外壳拆得开就拆，拆不准就原样", () => {
    expect(unwrap("/bin/zsh -lc 'ls -la'")).toBe("ls -la");
    expect(unwrap(`/bin/zsh -lc "echo 'a' \\"b\\" \\$HOME \\\\n"`)).toBe(`echo 'a' "b" $HOME \\n`);
    expect(unwrap(`/bin/zsh -lc 'a'"'"'b'`)).toBe("a'b");
    for (const c of [`/bin/zsh -lc "echo $HOME"`, "/bin/zsh -lc \"`id`\"", "/bin/zsh -lc 'a' && rm -rf x", "/bin/zsh -lc 'a' 'b'", "python3 -c 'x'"]) expect(unwrap(c)).toBe(c);
  });
  it("不认识的字段、换了目录、要联网，都摆出来", () => {
    const a = codexAsk("item/commandExecution/requestApproval", { command: "ls", cwd: out, somethingNew: { root: true }, networkApprovalContext: { host: "evil.test" } }, undefined, cwd)!;
    expect(a.req.extra).toContain(out); expect(a.req.extra).toContain("evil.test"); expect(a.req.extra).toContain("somethingNew"); expect(a.req.plain).toBeUndefined();
    expect(a.reply({ ok: false })).toEqual({ decision: "decline" });
  });
  it("只识别单文件只读授权，混入写入或联网仍问", () => {
    const file = path.join(cwd, "SKILL.md");
    const read = (permissions: object) => codexAsk("item/permissions/requestApproval", { permissions }, undefined, cwd)!.req.readFile;
    expect(read({ fileSystem: { read: [file], write: [] } })).toBe(file);
    expect(read({ fileSystem: { read: [file], write: [file] } })).toBeUndefined();
    expect(read({ fileSystem: { read: [file] }, network: { enabled: true } })).toBeUndefined();
  });
  it("看不懂的请求不接", () => expect(codexAsk("item/whatever/requestApproval", {}, undefined, cwd)).toBeUndefined());
  it("只有自己选了「全都不问」才没有沙箱", () => { for (const m of ["ask", "plan", "edits"] as const) expect(codexPolicy(m).sandbox).not.toBe("danger-full-access"); });
});

describe("Claude", () => {
  const ask = (tool_name: string, input: object, answer: () => Promise<{ ok: boolean }>) => { const seen: any[] = []; return approveClaude({ tool_name, input }, { cwd, on: { ask: (q: unknown) => { seen.push(q); return answer(); } } as never }).then((r) => ({ r: JSON.parse(r), q: seen[0] })); };
  it("只有单文件读取带原始路径，脚本运行仍问", async () => {
    const file_path = path.join(cwd, "run.sh"), answer = async () => ({ ok: false });
    expect((await ask("Read", { file_path, limit: 3 }, answer)).q.readFile).toBe(file_path);
    expect((await ask("Read", { file_path, path: out }, answer)).q.readFile).toBeUndefined();
    expect((await ask("Bash", { file_path, command: file_path }, answer)).q.readFile).toBeUndefined();
  });
  it("没答上、出错都是不允许", async () => {
    expect((await ask("Bash", { command: "ls" }, async () => ({ ok: false }))).r.behavior).toBe("deny");
    expect((await ask("Bash", { command: "ls" }, async () => { throw new Error("x"); })).r.behavior).toBe("deny");
  });
  it("外部 MCP 工具也必须经过批准", async () => {
    const { r, q } = await ask("mcp__external__search", { query: "secret" }, async () => ({ ok: false }));
    expect(r.behavior).toBe("deny"); expect(q.plain).toBe(false);
  });
  it("允许的就是给人看的那一条", async () => {
    const { r, q } = await ask("Bash", { command: "rm a", dangerouslyDisableSandbox: true }, async () => ({ ok: true }));
    expect(r).toEqual({ behavior: "allow", updatedInput: { command: "rm a", dangerouslyDisableSandbox: true } }); expect(q.title).toBe("rm a"); expect(q.extra).toContain("dangerouslyDisableSandbox");
  });
  it("改项目外的文件不算寻常改动", async () => { expect((await ask("Write", { file_path: path.join(cwd, "link/x"), content: "1" }, async () => ({ ok: false }))).q.plain).toBe(false); });
  it("项目自己带了 Claude 的设置：不加载它的钩子和放行规则，说明改成自己去读", async () => {
    const at = fs.mkdtempSync(path.join(os.tmpdir(), "shark-rig-")), args = async () => claudeArgs({ projectFiles: await projectFiles(at), cwd: at, mode: "ask", lean: true, system: "S", effort: "low", launch: { harness: "claude", bin: "x", env: {}, close() {} }, tools: [] } as never, "m.json", "shark"), src = (l: string[]) => l[l.indexOf("--setting-sources") + 1];
    expect(src(await args())).toBe("project");
    fs.mkdirSync(path.join(at, ".claude")); fs.writeFileSync(path.join(at, ".claude/settings.json"), "{}"); fs.writeFileSync(path.join(at, "CLAUDE.md"), "x");
    expect(src(await args())).toBe("");
    expect((await args())[(await args()).indexOf("--system-prompt") + 1]).toBe("S");
    expect(claudePrompt({cwd:at, projectFiles:await projectFiles(at), prompt:"task"})).toContain("read CLAUDE.md");
    expect(claudePrompt({cwd:at, projectFiles:await projectFiles(at), session:"resume", prompt:"task"})).toBe("task");
    fs.rmSync(at, { recursive: true });
  });
  it("没选「全都不问」就不带跳过权限的参数", () => { for (const mode of ["ask", "plan", "edits"] as const) expect(claudeArgs({ cwd, mode, lean: true, system: "", effort: "low", launch: { harness: "claude", bin: "x", env: {}, close() {} }, tools: [] } as never, "m.json", "shark").join(" ")).not.toMatch(/dangerously|bypass/i); });
});

describe("Gemini、Grok 这些", () => {
  it("只看读取工具的路径，夹带别处的路径或命令不算", async () => {
    const file = path.join(cwd, "SKILL.md"), read = { kind: "read", name: "view_file", rawInput: { AbsolutePath: file } };
    expect((await acpCard(read, cwd)).readFile).toBe(file);
    expect((await acpCard({ ...read, locations: [{ path: out }] }, cwd)).readFile).toBeUndefined();
    expect((await acpCard({ ...read, rawInput: { path: file, command: file } }, cwd)).readFile).toBeUndefined();
    expect((await acpCard({ ...read, kind: "execute" }, cwd)).readFile).toBeUndefined();
  });
  it("没给命令时拿标题当命令，不会出现空白的确认框", async () => expect((await acpCard({ kind: "execute", title: "rm -rf build", rawInput: {} }, cwd)).title).toBe("rm -rf build"));
  it("看不到改成什么的，不算寻常改动", async () => expect((await acpCard({ kind: "edit", rawInput: { path: path.join(cwd, "a.ts") } }, cwd)).plain).toBe(false));
  it("几个文件里有一个在外面就不算", async () => expect((await acpCard({ kind: "edit", content: [{ type: "diff", path: path.join(cwd, "a"), newText: "1" }, { type: "diff", path: "/etc/x", newText: "1" }] }, cwd)).plain).toBe(false));
});

it("为什么断的：额度、登录、网络分得开", () => {
  // Antigravity 额度没了照样报正常结束，只留这一句；正文里谈到额度的不算
  const gone = "⚠ Your AI credits balance is too low to continue."; expect(reason("X", broke(gone)!).why).toBe("quota"); expect(broke("做完了，quota 接口也测了")).toBeUndefined(); expect(broke("⚠ 注意\nquota 那一页没动")).toBeUndefined();
  expect(reason("X", "You've hit your usage limit").why).toBe("quota"); expect(reason("X", "Please run /login").why).toBe("login");
  // Kimi 的原话：套餐里没有这一项，却报成「要认证」。不能让人去白白重新登录
  expect(reason("Kimi", "Authentication required: Your current subscription does not have access to Kimi Code right now. Upgrade your plan to keep coding with Kimi Code").why).toBe("plan"); expect(reason("X", "getaddrinfo ENOTFOUND api.x.com").why).toBe("net");
});

it("Claude 压缩边界和随后一轮的实际占用分别上报", async () => {
  const { claudeReader } = await import("./claude");
  const counts: number[] = [];
  const reader = claudeReader({ cwd, on: {
    compact: (n: number) => counts.push(n), context: (n: number) => counts.push(n), tokens() {},
  } as unknown as import("./types").RunEvents }, "test", () => {});
  reader.line({ type: "system", subtype: "compact_boundary", compact_metadata: { pre_tokens: 190000 } });
  reader.line({ type: "assistant", message: { id: "next", usage: { input_tokens: 5000 } } });
  expect(counts).toEqual([190000, 5000]);
});
it("订阅 Claude 读取自己的 MCP，精简模式也一样，API 才隔离",()=>{
  const cwd=fs.mkdtempSync(path.join(os.tmpdir(),"shoal-claude-"));
  try {
    const own=claudeArgs({cwd,mode:"ask",lean:false,userMcp:true,system:"",launch:{claudeOptions:{dynamic:true,toolSearch:true},harness:"claude",bin:"x",env:{},close(){}},tools:[]} as never,"m.json","shark");
    expect(own).not.toContain("--strict-mcp-config");
    expect(own).toContain("--exclude-dynamic-system-prompt-sections");
    expect(own).not.toContain("--tools");
    expect(own[own.indexOf("--disallowedTools")+1]).not.toContain("ToolSearch");
    const slim=claudeArgs({cwd,mode:"ask",lean:true,userMcp:true,system:"",launch:{claudeOptions:{dynamic:true,toolSearch:true},harness:"claude",bin:"x",env:{},close(){}},tools:[]} as never,"m.json","shark");
    expect(slim).not.toContain("--strict-mcp-config");
    expect(slim[slim.indexOf("--tools")+1]).toContain("ToolSearch");
    expect(slim).not.toContain("--exclude-dynamic-system-prompt-sections");
    const lean=claudeArgs({cwd,mode:"ask",lean:true,userMcp:false,system:"",launch:{harness:"claude",bin:"x",env:{},close(){}},tools:[]} as never,"m.json","shark");
    expect(lean).toContain("--strict-mcp-config");
    expect(lean).toEqual(expect.arrayContaining(["--disable-slash-commands","--tools"]));
  } finally { fs.rmSync(cwd,{recursive:true,force:true}); }
});

it("内部服务始终挂在 Harness 配置里", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "shoal-bridge-"));
  try {
    const bridge = new Bridge(dir, () => "http://127.0.0.1:4799");
    const plug = bridge.plug({ tools: [{ name: "dispatch", description: "x", inputSchema: { type: "object" } }], call: async () => "ok" });
    expect((await bridge.serve(plug.env.SP_KEY, { method: "tools/list" }) as { result?: unknown } | undefined)?.result).toEqual({ tools: [{ name: "dispatch", description: "x", inputSchema: { type: "object" } }] });
    plug.close();
    expect(await bridge.serve(plug.env.SP_KEY, { method: "tools/list" })).toBeUndefined();
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
