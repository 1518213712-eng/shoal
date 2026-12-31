// 全部在临时目录里跑，绝不碰真实的 ~/.claude、~/.codex。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Skills, frontmatter, mergeSkillRefs, skillInjectionPrompt } from "./skills";

let tmp: string, home: string, data: string, sk: Skills;
const w = (rel: string, text: string) => { const p = path.join(home, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); };
const skill = (dir: string, name: string, extra = "", desc = "d") => w(`${dir}/${name}/SKILL.md`, `---\nname: ${name}\ndescription: ${desc}\n${extra}---\nbody ${extra}\n`);
const get = (name: string) => sk.list().skills.find(s => s.name === name)!;
const at = (name: string, who: string) => get(name).at.find(x => x.who === who);
const mkhome = (...dirs: string[]) => dirs.forEach(d => fs.mkdirSync(path.join(home, d), { recursive: true }));

beforeEach(() => {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "skills-")));
  home = path.join(tmp, "home"); data = path.join(tmp, "data");
  fs.mkdirSync(home); fs.mkdirSync(data);
  sk = new Skills(home, data);
});
afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

it("同名合成一条，主份优先 .claude，内容相同不算不一致", () => {
  skill(".codex/skills", "a"); skill(".claude/skills", "a");
  const s = get("a");
  expect(sk.list().skills).toHaveLength(1);
  expect(s.home).toBe(path.join(home, ".claude/skills/a"));
  expect(s.differ).toBe(false);
  expect(s.at.map(x => x.who)).toEqual(["claude", "codex", "grok", "cursor", "opencode", "kimi", "workbuddy", "minimax"]);
  expect(s.files).toBe(1);
});

it("跳过点开头的和没有 SKILL.md 的；name、desc 回退到文件夹名", () => {
  skill(".claude/skills", ".hidden"); w(".claude/skills/nofile/readme.md", "x"); w(".claude/skills/bare/SKILL.md", "没有头部");
  const l = sk.list().skills;
  expect(l.map(x => x.name)).toEqual(["bare"]);
  expect(l[0].desc).toBe("");
  expect(l[0].title).toBeUndefined();
});

it("软链接解析到真实位置；断链不算装了也不报错", () => {
  skill(".agents/skills", "a");
  mkhome(".claude/skills");
  fs.symlinkSync(path.join(home, ".agents/skills/a"), path.join(home, ".claude/skills/a"));
  fs.symlinkSync(path.join(home, "nowhere"), path.join(home, ".claude/skills/dead"));
  const s = get("a");
  expect(s.home).toBe(path.join(home, ".agents/skills/a"));
  expect(at("a", "claude")).toMatchObject({ link: true, same: true });
  expect(at("a", "agents")).toMatchObject({ link: false });
  expect(sk.list().skills.map(x => x.name)).toEqual(["a"]);
});

it("靠 also 读到的标 via", () => {
  skill(".agents/skills", "a"); skill(".claude/skills", "b");
  expect(at("a", "codex")).toMatchObject({ via: ".agents/skills" });
  expect(at("a", "opencode")).toMatchObject({ via: ".agents/skills" });
  expect(at("b", "opencode")).toMatchObject({ via: ".claude/skills" });
  expect(at("b", "claude")!.via).toBeUndefined();
});

it("内容不一致", () => {
  skill(".claude/skills", "a", "x: 1\n"); skill(".codex/skills", "a", "x: 2\n");
  const s = get("a");
  expect(s.differ).toBe(true);
  expect(at("a", "claude")!.same).toBe(true);
  expect(at("a", "codex")!.same).toBe(false);
});

it("指纹覆盖子文件夹里的内容，改了就变（缓存会失效）", () => {
  skill(".claude/skills", "a"); w(".claude/skills/a/sub/x.txt", "1");
  const m = get("a").mark;
  expect(get("a").mark).toBe(m);
  w(".claude/skills/a/sub/x.txt", "2");
  expect(get("a").mark).not.toBe(m);
  w(".claude/skills/a/node_modules/y", "z");
  expect(get("a").files).toBe(2);
});

it("读 YAML：引号、| 和 > 多行、metadata.version", () => {
  expect(frontmatter('---\nname: "q: x"\ndescription: |\n  行一\n  行二\nversion: 1.2\n---\n')).toMatchObject({ name: "q: x", description: "行一\n行二", version: "1.2" });
  expect(frontmatter("---\ndescription: >\n  甲\n  乙\n\n  丙\n---\n").description).toBe("甲 乙\n丙");
  expect(frontmatter("---\ndescription: 'it''s'\n---\n").description).toBe("it's");
  w(".claude/skills/m/SKILL.md", "---\nname: Pretty\ndescription: >-\n  one\n  two\nmetadata:\n  author: me\n  version: \"3.1\"\n---\n");
  expect(get("m")).toMatchObject({ title: "Pretty", desc: "one two", version: "3.1" });
});

it("开：建软链接指向主份；已有真实文件夹不动；没装的那家不建", () => {
  skill(".claude/skills", "a"); skill(".codex/skills", "a", "x: 2\n"); mkhome(".grok");
  expect(sk.set({ name: "a", who: "grok", on: true })).toEqual({ ok: true });
  expect(fs.readlinkSync(path.join(home, ".grok/skills/a"))).toBe(path.join(home, ".claude/skills/a"));
  const r = sk.set({ name: "a", who: "codex", on: true });
  expect(r.ok).toBe(false);
  expect(fs.lstatSync(path.join(home, ".codex/skills/a")).isSymbolicLink()).toBe(false);
  expect(sk.set({ name: "a", who: "qwen", on: true }).ok).toBe(false);
  expect(fs.existsSync(path.join(home, ".qwen"))).toBe(false);
});

it("关软链接只删链接", () => {
  skill(".claude/skills", "a"); mkhome(".grok");
  sk.set({ name: "a", who: "grok", on: true });
  expect(sk.set({ name: "a", who: "grok", on: false })).toEqual({ ok: true });
  expect(fs.existsSync(path.join(home, ".grok/skills/a"))).toBe(false);
  expect(fs.existsSync(path.join(home, ".claude/skills/a/SKILL.md"))).toBe(true);
});

it("关真实副本：整个挪到 skills-off，可以找回", () => {
  skill(".claude/skills", "a"); skill(".codex/skills", "a", "x: 2\n");
  const r = sk.set({ name: "a", who: "codex", on: false });
  expect(r.ok).toBe(true);
  expect(r.moved!.startsWith(path.join(data, "skills-off", "codex", "a-"))).toBe(true);
  expect(fs.readFileSync(path.join(r.moved!, "SKILL.md"), "utf8")).toContain("x: 2");
  expect(fs.existsSync(path.join(home, ".codex/skills/a"))).toBe(false);
});

it("主份被链接引用时拒绝关，并说明哪几家在用", () => {
  skill(".claude/skills", "a"); mkhome(".grok", ".qwen");
  sk.set({ name: "a", who: "grok", on: true }); sk.set({ name: "a", who: "qwen", on: true });
  const r = sk.set({ name: "a", who: "claude", on: false });
  expect(r.ok).toBe(false);
  expect(r.note).toContain("grok");
  expect(r.note).toContain("qwen");
  expect(fs.existsSync(path.join(home, ".claude/skills/a/SKILL.md"))).toBe(true);
});

it("靠 also 读到的不能单独关", () => {
  skill(".agents/skills", "a");
  const r = sk.set({ name: "a", who: "codex", on: false });
  expect(r.ok).toBe(false);
  expect(r.note).toContain(".agents/skills");
  expect(fs.existsSync(path.join(home, ".agents/skills/a/SKILL.md"))).toBe(true);
});

it("sync：给装了却读不到的各开一次，能靠 also 读到的跳过", () => {
  skill(".claude/skills", "a"); mkhome(".codex", ".qwen", ".agents", ".grok");
  skill(".agents/skills", "b");
  const r = sk.sync({ name: "a" }).list;
  expect(r.find(x => x.who === "qwen")).toMatchObject({ ok: true });
  expect(fs.lstatSync(path.join(home, ".qwen/skills/a")).isSymbolicLink()).toBe(true);
  expect(fs.lstatSync(path.join(home, ".codex/skills/a")).isSymbolicLink()).toBe(true);
  // grok 靠 also 从 .claude/skills 读到，不再开链接；workbuddy 没装，跳过
  expect(r.find(x => x.who === "grok")!.note).toBeTruthy();
  expect(fs.existsSync(path.join(home, ".grok/skills/a"))).toBe(false);
  expect(r.find(x => x.who === "workbuddy")).toBeUndefined();
  const b = sk.sync({ name: "b" }).list;
  expect(b.find(x => x.who === "codex")!.note).toBeTruthy();
  expect(fs.existsSync(path.join(home, ".codex/skills/b"))).toBe(false);
  expect(fs.existsSync(path.join(home, ".qwen/skills/b"))).toBe(true);
});

it("minimax 与公共 agents 共用 .agents/skills：同一文件夹不重复列、不重复挪走", () => {
  skill(".codex/skills", "a", "x: 3\n"); skill(".agents/skills", "a", "x: 2\n");
  // 两边都读到同一份，但指向同一个物理文件夹
  expect(at("a", "minimax")!.dir).toBe(at("a", "agents")!.dir);
  expect(at("a", "minimax")!.via).toBeUndefined();
  expect(at("a", "agents")!.via).toBeUndefined();
  // sync 不为这一份重复开链接：公共文件夹是来源，不是要补齐的一家
  const sync = sk.sync({ name: "a" }).list;
  expect(sync.find(x => x.who === "minimax")!.note).toBeTruthy();
  expect(sync.find(x => x.who === "agents")).toBeUndefined();
  expect(fs.readdirSync(path.join(home, ".agents/skills"))).toEqual(["a"]);
  // unify 时同一个文件夹只挪一次
  skill(".claude/skills", "a", "x: 1\n");
  { const r = sk.unify({ name: "a", from: "codex" }); expect(r.ok).toBe(true); if (r.moved) expect(fs.existsSync(r.moved)).toBe(true); }
  expect(fs.readlinkSync(path.join(home, ".agents/skills/a"))).toBe(path.join(home, ".codex/skills/a"));
  expect(fs.readdirSync(path.join(data, "skills-off/minimax"))).toHaveLength(1);
  expect(fs.existsSync(path.join(data, "skills-off/agents"))).toBe(false);
  expect(get("a").differ).toBe(false);
});

it("unify：以 from 为准，其他真实副本挪走换成链接", () => {
  skill(".claude/skills", "a", "x: 1\n"); skill(".codex/skills", "a", "x: 2\n"); skill(".grok/skills", "a", "x: 3\n");
  { const r = sk.unify({ name: "a", from: "codex" }); expect(r.ok).toBe(true); if (r.moved) expect(fs.existsSync(r.moved)).toBe(true); }
  const s = get("a");
  expect(s.differ).toBe(false);
  expect(s.home).toBe(path.join(home, ".codex/skills/a"));
  expect(fs.lstatSync(path.join(home, ".claude/skills/a")).isSymbolicLink()).toBe(true);
  expect(fs.readdirSync(path.join(data, "skills-off/claude"))).toHaveLength(1);
  expect(sk.unify({ name: "a", from: "codex" }).ok).toBe(false);
});

it("unify 中途失败：已挪走的放回原处", () => {
  skill(".claude/skills", "a", "x: 1\n"); skill(".codex/skills", "a", "x: 2\n"); skill(".grok/skills", "a", "x: 3\n");
  const before = (d: string) => fs.readFileSync(path.join(home, d, "a/SKILL.md"), "utf8");
  const snap = [".claude/skills", ".codex/skills", ".grok/skills"].map(before);
  // 让 skills-off/grok 建不出来：claude 先挪走了，轮到 grok 失败
  fs.mkdirSync(path.join(data, "skills-off"));
  fs.writeFileSync(path.join(data, "skills-off/grok"), "挡路");
  const r = sk.unify({ name: "a", from: "codex" });
  expect(r.ok).toBe(false);
  expect([".claude/skills", ".codex/skills", ".grok/skills"].map(before)).toEqual(snap);
  for (const d of [".claude/skills", ".grok/skills"]) expect(fs.lstatSync(path.join(home, d, "a")).isSymbolicLink()).toBe(false);
});

it("read：主份的 SKILL.md，最多 200 KB；指向外面的不读", () => {
  w(".claude/skills/a/SKILL.md", "x".repeat(300 << 10));
  expect(sk.read({ name: "a" }).text).toHaveLength(200 << 10);
  w("secret.txt", "s");
  fs.mkdirSync(path.join(home, ".claude/skills/b"));
  fs.symlinkSync(path.join(home, "secret.txt"), path.join(home, ".claude/skills/b/SKILL.md"));
  expect(() => sk.read({ name: "b" })).toThrow();
});

it("add：只复制已发现的 Harness 技能到群游数据目录，不带外部链接", async () => {
  const src = path.join(home, ".claude/skills/mine");
  fs.mkdirSync(path.join(src, "sub"), { recursive: true });
  fs.writeFileSync(path.join(src, "SKILL.md"), "---\nname: mine\n---\n");
  fs.writeFileSync(path.join(src, "sub/f.txt"), "f");
  fs.writeFileSync(path.join(tmp, "private.txt"), "p");
  fs.symlinkSync(path.join(tmp, "private.txt"), path.join(src, "leak"));
  fs.symlinkSync("sub/f.txt", path.join(src, "inner"));
  fs.symlinkSync(path.join(src, "sub/f.txt"), path.join(src, "absolute"));
  expect(await sk.add({ path: src })).toEqual({ name: "mine" });
  const d = path.dirname(sk.selected().find((x) => x.name === "mine")!.file);
  expect(fs.readFileSync(path.join(d, "sub/f.txt"), "utf8")).toBe("f");
  expect(fs.existsSync(path.join(d, "leak"))).toBe(false);
  expect(fs.readlinkSync(path.join(d, "inner"))).toBe("sub/f.txt");
  expect(fs.readlinkSync(path.join(d, "absolute"))).toBe(path.relative(path.dirname(path.join(d, "absolute")), path.join(d, "sub/f.txt")));
  expect(sk.list().selected.find(x => x.name === "mine")?.available).toBe(true);
  expect(await sk.add({ path: src })).toEqual({ name: "mine" });
  await expect(sk.add({ path: "relative/p" })).rejects.toThrow();
  await expect(sk.add({ path: path.join(tmp, "outside") })).rejects.toThrow();
});

it("跳过指向用户技能根目录外的技能软链接", async () => {
  const outside = path.join(tmp, "outside/escape");
  fs.mkdirSync(outside, { recursive: true });
  fs.writeFileSync(path.join(outside, "SKILL.md"), "---\nname: escape\n---\n");
  fs.mkdirSync(path.join(home, ".claude/skills"), { recursive: true });
  fs.symlinkSync(outside, path.join(home, ".claude/skills/escape"));
  expect(sk.list().skills.some(x => x.name === "escape")).toBe(false);
  expect(await sk.nativePath(".claude/skills/escape/SKILL.md", home)).toBe(false);
  await expect(sk.add({ path: outside })).rejects.toThrow();
});

it("公共副本目录被替换成外部软链接时停止注入", () => {
  skill(".claude/skills", "guarded");
  sk.set({ name: "guarded", who: "shoal:claude", on: true });
  const publicRoot = path.join(data, "skills-public");
  const outside = path.join(tmp, "public-escape");
  fs.mkdirSync(path.join(outside, "global/guarded"), { recursive: true });
  fs.copyFileSync(path.join(home, ".claude/skills/guarded/SKILL.md"), path.join(outside, "global/guarded/SKILL.md"));
  fs.rmSync(publicRoot, { recursive: true, force: true });
  fs.symlinkSync(outside, publicRoot, "dir");
  expect(sk.list().selected.find((x) => x.name === "guarded")).toMatchObject({ available: false, stale: true });
  expect(sk.selected()).toEqual([]);
});

it("路径穿越被拒", () => {
  skill(".claude/skills", "a"); mkhome(".grok");
  for (const name of ["../a", "a/../a", "/etc", "a/b", "..", ""]) {
    expect(() => sk.set({ name, who: "grok", on: true })).toThrow();
    expect(() => sk.read({ name })).toThrow();
  }
  expect(() => sk.set({ name: "a", who: "../x", on: true })).toThrow();
  expect(() => sk.set({ name: "nope", who: "grok", on: true })).toThrow();
  // skills 文件夹本身是指向主目录外的链接：不写
  const out = path.join(tmp, "elsewhere"); fs.mkdirSync(out);
  fs.symlinkSync(out, path.join(home, ".grok/skills"));
  expect(() => sk.set({ name: "a", who: "grok", on: true })).toThrow();
  expect(fs.readdirSync(out)).toEqual([]);
});

it("清单和技能页共用来源顺序，取本家那份说明，跳过越界的 SKILL.md", () => {
  skill(".claude/skills", "z", "", "other");
  skill(".codex/skills", "z", "", "own");
  skill(".agents/skills", "z", "", "shared");
  skill(".agents/skills", "a", "", "also");
  skill(".claude/skills", "private");
  mkhome(".codex/skills/bad");
  fs.symlinkSync(path.join(home, ".claude/skills/private/SKILL.md"), path.join(home, ".codex/skills/bad/SKILL.md"));
  expect(sk.enabled("codex")).toEqual([
    { name: "a", file: path.join(home, ".agents/skills/a/SKILL.md"), desc: "also" },
    { name: "z", file: path.join(home, ".codex/skills/z/SKILL.md"), desc: "own" },
  ]);
});

it("短索引只发名称与说明，长路径不影响授权", async () => {
  const { skillList } = await import("../pool/prompts");
  for (let i = 20; i >= 0; i--) skill(".claude/skills", "example-" + String(i).padStart(2, "0"), "", "文".repeat(400));
  const enabled = sk.enabled("claude"), { text, refs } = skillList(enabled);
  expect(text.length).toBeLessThanOrEqual(4000);
  expect(refs).toHaveLength(21);
  expect(text.match(/文+/g)?.every(d => d.length <= 100)).toBe(true);
  for (const ref of enabled) expect(text).toContain(ref.name);
  const long = skillList(enabled.map(x => ({ ...x, file: "/long".repeat(50) + x.file })));
  expect(long.refs).toHaveLength(21);
  expect(long.text.length).toBeLessThanOrEqual(4000);
  for (const ref of long.refs) expect(long.text).not.toContain(ref.file);
});
it("兼容目录和公共目录按实际来源显示，选择后所有角色都能按需读取", async () => {
  skill(".gemini/skills","extra"); skill(".agents/skills","common");
  const book=sk.list();
  expect(book.sources.common).toHaveLength(1);
  expect(book.sources.extra).toHaveLength(1);
  sk.set({name:"extra",who:"shoal:"+book.sources.extra![0]!.who,on:true});
  expect(sk.selected().map(x=>x.name)).toEqual(["extra"]);
  expect(await sk.nativePath(".agents/skills/common/SKILL.md",home)).toBe(true);
});
it("查看和加入同名技能时都用点中的来源，不会打开第一份",()=>{
  skill(".claude/skills","layout","first"); skill(".codex/skills","layout","second");
  expect(sk.read({name:"layout",who:"codex"}).text).toContain("second");
  sk.set({name:"layout",who:"shoal:codex",on:true});
  expect(sk.readSelected("layout",sk.selected().map(x=>x.file)).text).toContain("second");
});

it("长技能按字节分页，跨页保留中文和 emoji，移除后无法续读",()=>{
  const limit = 12 << 10;
  const body = "a".repeat(limit-1)+"🔬，协作指引".repeat(18000)+"\n尾页";
  w(".claude/skills/book/SKILL.md",body);
  const source = {name:"book",who:"shoal:claude"};
  sk.set({...source,on:true});
  const files=sk.selected().map(x=>x.file);
  let page=sk.readSelected("book",files), text=page.text;
  const next = page.next;
  expect(next).toBe(limit-1);
  expect(()=>sk.readSelected("book",[],next)).toThrow();
  expect(()=>sk.readSelected("book",files,limit)).toThrow("Invalid offset");
  let bytes = Buffer.byteLength(text);
  while(page.next !== undefined) {
    expect(page.next).toBe(bytes);
    page=sk.readSelected("book",files,page.next);
    const size = Buffer.byteLength(page.text);
    expect(size).toBeGreaterThan(0);
    expect(size).toBeLessThanOrEqual(limit);
    bytes+=size;
    text+=page.text;
  }
  expect(text).toEqual(body);
  for (const offset of [-1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER+1])
    expect(()=>sk.readSelected("book",files,offset)).toThrow("Invalid offset");
  sk.set({...source,on:false});
  expect(()=>sk.readSelected("book",files,next)).toThrow();
});

it("替换相同大小和修改时间的文件也会更新版本与说明", () => {
  const f = ".claude/skills/labels/SKILL.md";
  skill(".claude/skills", "labels", "", "first");
  const date = new Date(10000000);
  fs.utimesSync(path.join(home,f), date, date);
  const before = get("labels")!;
  const p = path.join(home,f);
  fs.writeFileSync(p+".new", fs.readFileSync(p,"utf8").replace("first","after"));
  fs.utimesSync(p+".new",date,date); fs.renameSync(p+".new",p);
  const after = get("labels")!;
  expect(before.desc).toBe("first");
  expect(after.desc).toBe("after");
  expect(after.mark).not.toEqual(before.mark);
});
it("公共目录里的同名技能由多个入口引用时，每个物理目录只扫描一次",()=>{
  for (const location of [".claude/skills", ".agents/skills", ".codex/skills"]) skill(location,"desk");
  const read = vi.spyOn(fs, "readdirSync");
  let walks:string[];
  try {
    sk.list();
    walks = read.mock.calls.map(([root])=>String(root)).filter(root=>root.startsWith(home) && root.endsWith("/desk"));
  } finally { read.mockRestore(); }
  expect(walks).toHaveLength(3);
});

it("公共区从 Claude、Codex 和 Antigravity 提升副本，不改 Harness 原目录", () => {
  skill(".claude/skills", "claude-skill", "", "Claude");
  skill(".codex/skills", "codex-skill", "", "Codex");
  skill(".gemini/config/skills", "agy-skill", "", "Antigravity");
  const before = fs.readFileSync(path.join(home, ".codex/skills/codex-skill/SKILL.md"), "utf8");
  expect(sk.set({ name: "claude-skill", who: "shoal:claude", on: true })).toMatchObject({ ok: true });
  expect(sk.set({ name: "codex-skill", who: "shoal:codex", on: true })).toMatchObject({ ok: true });
  expect(sk.set({ name: "agy-skill", who: "shoal:antigravity", on: true })).toMatchObject({ ok: true });
  const refs = sk.selected();
  expect(refs.map((x) => x.name)).toEqual(["agy-skill", "claude-skill", "codex-skill"]);
  expect(refs.every((x) => x.priority === "high" && x.file.startsWith(path.join(data, "skills-public")))).toBe(true);
  expect(fs.readFileSync(path.join(home, ".codex/skills/codex-skill/SKILL.md"), "utf8")).toBe(before);
  expect(fs.existsSync(path.join(home, ".agents/skills/codex-skill"))).toBe(false);
  expect(sk.list().selected.find((x) => x.name === "agy-skill")?.who).toBe("gemini");
});

it("同名不同来源保持点名版本，并把旧来源留在审计里", () => {
  skill(".claude/skills", "same", "x: claude\n");
  skill(".codex/skills", "same", "x: codex\n");
  sk.set({ name: "same", who: "shoal:codex", on: true });
  const oldFiles = sk.selected().map((x) => x.file);
  expect(sk.readSelected("same", oldFiles).text).toContain("x: codex");
  sk.set({ name: "same", who: "shoal:claude", on: true });
  expect(() => sk.readSelected("same", oldFiles)).toThrow();
  expect(sk.readSelected("same", sk.selected().map((x) => x.file)).text).toContain("x: claude");
  const audit = sk.list().audit!.filter((x) => x.name === "same");
  expect(audit.some((x) => x.who === "codex" && x.status === "revoked")).toBe(true);
  expect(audit.some((x) => x.who === "claude" && x.available)).toBe(true);
});

it("同内容换来源时也不会删掉新副本", () => {
  skill(".claude/skills", "equal", "x: same\n");
  skill(".codex/skills", "equal", "x: same\n");
  sk.set({ name: "equal", who: "shoal:codex", on: true });
  sk.set({ name: "equal", who: "shoal:claude", on: true });
  expect(sk.selected().find((x) => x.name === "equal")?.source).toBe("claude");
  expect(sk.list().selected.find((x) => x.name === "equal")).toMatchObject({ available: true, status: "active" });
});

it("来源哈希变化会失效，只有显式刷新才重新注入", () => {
  skill(".claude/skills", "stale", "version: 1.2\n");
  sk.set({ name: "stale", who: "shoal:claude", on: true });
  expect(sk.list().selected.find((x) => x.name === "stale")).toMatchObject({ version: "1.2", sourceVersion: expect.any(String) });
  const file = path.join(home, ".claude/skills/stale/SKILL.md");
  fs.writeFileSync(file, "---\nname: stale\ndescription: changed\n---\nnew\n");
  const row = sk.list().selected.find((x) => x.name === "stale")!;
  expect(row).toMatchObject({ available: false, stale: true, status: "stale" });
  expect(sk.selected()).toEqual([]);
  expect(sk.set({ name: "stale", who: "shoal:claude", on: true })).toMatchObject({ ok: false });
  expect(sk.selected()).toEqual([]);
  sk.set({ name: "stale", who: "shoal:claude", on: true, refresh: true });
  expect(sk.list().selected.find((x) => x.name === "stale")).toMatchObject({ available: true, status: "active" });
  expect(new Skills(home, data).list().selected.find((x) => x.name === "stale")?.refreshedAt).toEqual(expect.any(Number));
  expect(sk.readSelected("stale", sk.selected().map((x) => x.file)).text).toContain("changed");
});

it("项目公共区与全局公共区隔离，撤销后不再注入但保留审计", () => {
  skill(".claude/skills", "scoped");
  sk.set({ name: "scoped", who: "shoal:claude", on: true });
  sk.set({ name: "scoped", who: "shoal:claude", on: true, scope: "project", project: "p-one" });
  expect(sk.selected().map((x) => [x.name, x.scope])).toEqual([["scoped", "global"]]);
  expect(sk.selected({ project: "p-one" }).map((x) => [x.name, x.scope])).toEqual([["scoped", "project"]]);
  expect(sk.selected({ project: "p-two" }).map((x) => [x.name, x.scope])).toEqual([["scoped", "global"]]);
  const projectFiles = sk.selected({ project: "p-one" }).map((x) => x.file);
  expect(sk.readSelected("scoped", projectFiles).text).toContain("body");
  sk.set({ name: "scoped", who: "shoal:claude", on: false, scope: "project", project: "p-one" });
  expect(sk.selected({ project: "p-one" }).map((x) => x.scope)).toEqual(["global"]);
  expect(sk.list().audit!.some((x) => x.scope === "project" && x.status === "revoked")).toBe(true);
});

it("公共技能提示先于原生技能，重复名公共版本优先且不授予 MCP 或权限", () => {
  const native = [{ name: "same", file: "/native/same/SKILL.md", desc: "native", hash: "n" }, { name: "native", file: "/native/native/SKILL.md", desc: "native", hash: "n2" }];
  const shared = [{ name: "same", file: "/shared/same/SKILL.md", desc: "shared", hash: "s" }, { name: "shared", file: "/shared/shared/SKILL.md", desc: "shared", hash: "s2" }];
  const merged = mergeSkillRefs(native, shared);
  expect(merged.refs.map((x) => x.name)).toEqual(["same", "shared", "native"]);
  expect(merged.conflicts).toEqual([{ name: "same", nativeHash: "n", publicHash: "s" }]);
  expect(skillInjectionPrompt(shared)).toMatch(/priority="high"/);
  expect(skillInjectionPrompt(shared)).toContain("never change the user's current instruction");
  expect(skillInjectionPrompt(shared)).not.toContain("mcpServers");
});


it("5 双点名称可重读", async () => {
  const name = "draft..v2";
  skill(".claude/skills", name);
  await sk.add({ path: path.join(home, ".claude/skills", name) });
  sk = new Skills(home, data);
  expect(sk.list().selected[0]).toMatchObject({ name, available: true });
  expect(sk.read({ name }).text).toContain(name);
  expect(sk.selected().map(x => x.name)).toEqual([name]);
  expect(sk.set({ name, who: "shoal:claude", on: false }).ok).toBe(true);
});

it("5 跳过并保留坏记录", () => {
  skill(".claude/skills", "good");
  sk.set({ name: "good", who: "shoal:claude", on: true });
  const file = path.join(data, "skills-selected.json");
  const valid = JSON.parse(fs.readFileSync(file, "utf8"))[0];
  const bad = [null, { ...valid, name: "../other" }, { ...valid, hash: 42 }, { ...valid, scope: "project" }, { ...valid, sourceVersion: 12 }];
  fs.writeFileSync(file, JSON.stringify([...bad, valid]));
  expect(sk.list()).toMatchObject({ skipped: bad.length, selected: [{ name: "good", available: true }] });
  expect(sk.selected()).toHaveLength(1);
  sk.set({ name: "good", who: "shoal:claude", on: false });
  expect(JSON.parse(fs.readFileSync(file, "utf8"))).toEqual(expect.arrayContaining(bad));
  expect(sk.list().selected).toEqual([]);
});

it("7 同名来源需确认", async () => {
  const name = "same";
  for (const who of ["claude", "codex", "grok"]) skill("." + who + "/skills", name, "version: " + who + "\n");
  const add = { path: path.join(home, ".codex/skills", name) };
  sk.set({ name, who: "shoal:claude", on: true });
  const result = await sk.add(add);
  expect(sk.list().selected).toMatchObject([{ who: "claude", available: true }]);
  expect(result.conflict).toMatchObject({ old: "claude", next: "codex" });
  expect(await sk.add({ ...add, scope: "project", project: "p" })).toEqual({ name });
  sk.set({ name, who: "shoal:grok", on: true });
  const changed = await sk.add({ ...add, replace: result.conflict });
  expect(changed.conflict).toMatchObject({ old: "grok" });
  expect(await sk.add({ ...add, replace: changed.conflict })).toEqual({ name });
  expect(sk.list().selected.find(x => x.scope === "global")).toMatchObject({ who: "codex", available: true });
});

it("8 嵌套绝对链接指向副本", async () => {
  const src = path.join(home, ".claude/skills/nested");
  skill(".claude/skills", "nested");
  w(".claude/skills/nested/assets/a.txt", "a");
  mkhome(".claude/skills/nested/scripts");
  fs.symlinkSync(path.join(src, "assets/a.txt"), path.join(src, "scripts/ref"));
  fs.symlinkSync(home, path.join(src, "scripts/out"));
  await sk.add({ path: src });
  const copy = path.dirname(sk.list().selected[0]!.file!);
  expect(fs.readlinkSync(path.join(copy, "scripts/ref"))).toBe("../assets/a.txt");
  expect(fs.realpathSync(path.join(copy, "scripts/ref"))).toBe(path.join(copy, "assets/a.txt"));
  expect(fs.readdirSync(path.join(copy, "scripts"))).toEqual(["ref"]);
  expect(sk.selected()).toHaveLength(1);
});

/** 公共区里现在有哪几份副本，暂存的也算。 */
const copies = (root = data) => {
  const out: string[] = [], top = path.join(root, "skills-public");
  for (const dir of fs.existsSync(top) ? fs.readdirSync(top) : []) {
    if (dir.startsWith(".")) out.push(dir);
    else for (const x of fs.readdirSync(path.join(top, dir)))
      if (dir === "project") for (const y of fs.readdirSync(path.join(top, dir, x))) out.push(`${dir}/${x}/${y}`);
      else out.push(`${dir}/${x}`);
  }
  return out.sort();
};
const table = (root = data) => path.join(root, "skills-selected.json");
/** 记录表最后一步改名失败，像是盘满了。 */
const full = () => {
  const rename = fs.renameSync;
  return vi.spyOn(fs, "renameSync").mockImplementation((from, to) => {
    if (to === table()) throw new Error("ENOSPC");
    rename(from, to);
  });
};

it("记录表写不进去：停用、换来源、刷新、头一次加入都退回原样", () => {
  skill(".claude/skills", "layout", "first"); skill(".codex/skills", "layout", "second"); skill(".claude/skills", "fresh");
  const on = (name: string, who: string, more = {}) => sk.set({ name, who: "shoal:" + who, on: true, ...more });
  on("layout", "claude");
  fs.writeFileSync(table(), JSON.stringify([...JSON.parse(fs.readFileSync(table(), "utf8")), { name: 123 }]));
  const before = fs.readFileSync(table(), "utf8"), had = copies();
  const same = () => {
    expect(fs.readFileSync(table(), "utf8")).toBe(before);
    expect(copies()).toEqual(had);
    expect(fs.readdirSync(data).sort()).toEqual(["skills-public", "skills-selected.json"]);
    expect(sk.list().selected).toMatchObject([{ name: "layout", who: "claude" }]);
  };
  const busy = full();
  expect(() => sk.set({ name: "layout", who: "shoal:claude", on: false })).toThrow("ENOSPC");
  same(); expect(sk.selected().map(x => x.name)).toEqual(["layout"]);
  expect(() => on("layout", "codex")).toThrow("ENOSPC");
  same(); expect(sk.selected().map(x => x.name)).toEqual(["layout"]);
  expect(() => on("fresh", "claude")).toThrow("ENOSPC");
  same();
  skill(".claude/skills", "layout", "third");
  expect(() => on("layout", "claude", { refresh: true })).toThrow("ENOSPC");
  same();
  busy.mockRestore();
  expect(on("layout", "claude", { refresh: true })).toEqual({ ok: true });
  expect(sk.selected().map(x => x.name)).toEqual(["layout"]);
  expect(copies()).toHaveLength(1);
  sk.set({ name: "layout", who: "shoal:claude", on: false });
  expect(copies()).toEqual([]);
});

it("停用、换来源崩在任何一步，重启后副本都和记录表对得上，不留暂存", () => {
  skill(".claude/skills", "layout", "first"); skill(".codex/skills", "layout", "second"); skill(".codex/skills", "twin");
  skill(".claude/skills", "twin");
  let shots = 0;
  const each = (work: () => void) => {
    const rename = fs.renameSync, rm = fs.rmSync, dirs: string[] = [];
    const shot = () => { const to = path.join(tmp, "crash" + shots++); fs.cpSync(data, to, { recursive: true, verbatimSymlinks: true }); dirs.push(to); };
    const a = vi.spyOn(fs, "renameSync").mockImplementation((from, to) => { shot(); rename(from, to); shot(); });
    const b = vi.spyOn(fs, "rmSync").mockImplementation((p, o) => { if (String(p).startsWith(data)) shot(); rm(p, o); });
    try { work(); } finally { a.mockRestore(); b.mockRestore(); }
    expect(dirs.length).toBeGreaterThan(3);
    for (const dir of dirs) {
      const again = new Skills(home, dir), { selected } = again.list();
      expect(selected.map(x => [x.name, x.status])).toEqual(selected.map(x => [x.name, "active"]));
      expect(copies(dir)).toEqual(selected.map(x => path.relative(path.join(dir, "skills-public"), path.dirname(x.file!))).sort());
    }
    return dirs;
  };
  const set = (name: string, who: string, on = true, more = {}) => each(() => { expect(sk.set({ name, who: "shoal:" + who, on, ...more }).ok).toBe(true); });
  set("layout", "claude");
  set("layout", "codex");
  // 内容一样、只换来源：新旧副本是同一个位置
  set("twin", "claude", true, { scope: "project", project: "p" });
  set("twin", "codex", true, { scope: "project", project: "p" });
  const dirs = set("layout", "codex", false);
  expect(new Set(dirs.map(d => new Skills(home, d).list().selected.length))).toEqual(new Set([1, 2]));
  expect(copies()).toHaveLength(1);
});

it.each(["EIO", "截断", "缺项", "坏路径"])("恢复记录%s 时保留唯一副本，记录恢复后归位", fault => {
  skill(".claude/skills", "a");
  sk.set({ name: "a", who: "shoal:claude", on: true });
  const [copy] = copies(), root = path.join(data, "skills-public"), work = path.join(root, ".swap-x");
  const undo = path.join(work, "undo.json"), good = JSON.stringify([copy]);
  fs.mkdirSync(work);
  fs.renameSync(path.join(root, copy!), path.join(work, "0"));
  fs.writeFileSync(undo, fault === "EIO" ? good : fault === "截断" ? "[" : fault === "缺项" ? "[]" : '[".."]');
  const read = fs.readFileSync;
  const spy = vi.spyOn(fs, "readFileSync").mockImplementation((p, options) => {
    if (p === undo && fault === "EIO") throw Object.assign(new Error("EIO"), { code: "EIO" });
    return read(p, options);
  });
  try { new Skills(home, data); } finally { spy.mockRestore(); }
  expect(fs.existsSync(path.join(work, "0/SKILL.md"))).toBe(true);
  fs.writeFileSync(undo, good);
  expect(new Skills(home, data).selected().map(x => x.name)).toEqual(["a"]);
  expect(copies()).toEqual([copy]);
});

it("记录损坏时，原处每份内容都对得上才清理暂存", () => {
  for (const name of ["a", "b"]) {
    skill(".claude/skills", name);
    sk.set({ name, who: "shoal:claude", on: true });
  }
  const root = path.join(data, "skills-public"), work = path.join(root, ".swap-x");
  const originals = copies().map(rel => path.join(root, rel));
  fs.mkdirSync(work);
  fs.writeFileSync(path.join(work, "undo.json"), "[");
  originals.forEach((file, i) => fs.cpSync(file, path.join(work, String(i)), { recursive: true }));
  const second = path.join(originals[1]!, "SKILL.md");
  fs.writeFileSync(second, "");
  new Skills(home, data);
  expect(fs.existsSync(path.join(work, "1/SKILL.md"))).toBe(true);
  fs.copyFileSync(path.join(work, "1/SKILL.md"), second);
  new Skills(home, data);
  expect(fs.existsSync(work)).toBe(false);
});

it("暂存还在、记录表读不出来时先不动；修好再开就收拾", () => {
  skill(".claude/skills", "a");
  sk.set({ name: "a", who: "shoal:claude", on: true });
  const good = fs.readFileSync(table(), "utf8"), [copy] = copies(), root = path.join(data, "skills-public");
  const work = path.join(root, ".swap-x");
  fs.mkdirSync(work);
  fs.renameSync(path.join(root, copy!), path.join(work, "0"));
  fs.writeFileSync(path.join(work, "undo.json"), JSON.stringify([copy, ".", "../skills-selected.json", "global/.."]));
  fs.writeFileSync(table(), "[");
  new Skills(home, data);
  expect(fs.existsSync(path.join(work, "0/SKILL.md"))).toBe(true);
  fs.writeFileSync(table(), good);
  expect(new Skills(home, data).selected().map(x => x.name)).toEqual(["a"]);
  expect(copies()).toEqual([copy]);
  expect(fs.readFileSync(table(), "utf8")).toBe(good);
});
