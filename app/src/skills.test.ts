import { afterEach, describe, expect, it, vi } from "vitest";
import type { SkillBook } from "../../shared/contract";
import {
  applyOptimisticSet,
  cellState,
  countSyncWrites,
  distinctCopies,
  filterSkills,
  formatBytes,
  localSkills,
  type LocalFilter,
  orderAgents,
  mergeSkillRefs,
  selectionState,
  shortenHome,
  skillPriorityPrompt,
} from "./skills-logic";

const sampleBook = (): SkillBook => ({
  agents: [
    { who: "claude", dir: ".claude/skills", here: true },
    { who: "codex", dir: ".codex/skills", here: true },
    { who: "qwen", dir: ".qwen/skills", here: false },
    { who: "minimax", dir: ".agents/skills", here: true },
    { who: "zcode", dir: ".zcode/skills", here: false },
    { who: "agents", dir: ".agents/skills", here: true },
  ],
  skills: [
    {
      name: "oil-ui-pro",
      desc: "UI design workflow",
      version: "0.36.0",
      home: "/Users/demo/.claude/skills/oil-ui-pro",
      files: 12,
      size: 20480,
      mark: "aaa",
      differ: true,
      at: [
        { who: "claude", dir: "/Users/demo/.claude/skills/oil-ui-pro", link: false, same: true },
        { who: "codex", dir: "/Users/demo/.codex/skills/oil-ui-pro", link: false, same: false },
        { who: "minimax", dir: "/Users/demo/.agents/skills/oil-ui-pro", link: false, same: true },
        { who: "agents", dir: "/Users/demo/.agents/skills/oil-ui-pro", link: false, same: true },
      ],
    },
    {
      name: "oil-ux",
      desc: "UX flow design",
      version: "0.36.0",
      home: "/Users/demo/.agents/skills/oil-ux",
      files: 6,
      size: 9120,
      mark: "bbb",
      differ: false,
      at: [
        { who: "codex", dir: "/Users/demo/.agents/skills/oil-ux", link: false, same: true, via: ".agents/skills" },
        { who: "minimax", dir: "/Users/demo/.agents/skills/oil-ux", link: false, same: true },
        { who: "agents", dir: "/Users/demo/.agents/skills/oil-ux", link: false, same: true },
      ],
    },
  ],
});

describe("skills-logic", () => {
  it("已安装 agent 排左侧，公共目录分隔，未安装统一收在最右侧", () => {
    const ordered = orderAgents(sampleBook().agents);
    expect(ordered.map((a) => a.who)).toEqual(["claude", "codex", "minimax", "agents", "qwen", "zcode"]);
    expect(ordered.slice(-2).every((a) => !a.here)).toBe(true);
  });

  it("统计全部同步将写入的条数：跳过未安装与公共目录", () => {
    // oil-ui-pro 在已安装的 claude/codex/minimax 里都有；oil-ux 缺 claude（1 项）
    expect(countSyncWrites(sampleBook())).toEqual({ skills: 1, writes: 1 });
  });

  it("筛选支持关键词、未同步与内容不一致", () => {
    const b = sampleBook();
    expect(filterSkills(b, "", "unsynced").map((s) => s.name)).toEqual(["oil-ux"]);
    expect(filterSkills(b, "", "differ").map((s) => s.name)).toEqual(["oil-ui-pro"]);
    expect(filterSkills(b, "ux", "all").map((s) => s.name)).toEqual(["oil-ux"]);
    expect(filterSkills(b, "0.36.0", "all")).toHaveLength(2);
    expect(filterSkills(b, "none-match", "all")).toEqual([]);
  });

  it("单元格状态区分自有、经由目录、差异、空与未安装", () => {
    const [ui, ux] = sampleBook().skills;
    expect(cellState(ui!, "claude", true).kind).toBe("own");
    expect(cellState(ui!, "codex", true).kind).toBe("diff-own");
    expect(cellState(ui!, "qwen", false).kind).toBe("absent");
    expect(cellState(ux!, "codex", true).kind).toBe("via");
    expect(cellState(ux!, "claude", true).kind).toBe("empty");
  });

  it("差异版本列表按物理路径合并 minimax 与公共目录，并保留具体 agent 作为 from", () => {
    const copies = distinctCopies(sampleBook().skills[0]!);
    expect(copies).toHaveLength(3);
    const shared = copies.find((c) => c.dir.endsWith("/.agents/skills/oil-ui-pro"))!;
    expect(shared.who).toBe("minimax");
    expect(shared.whos).toEqual(["minimax", "agents"]);
    expect(copies[0]!.isMain).toBe(true);
  });

  it("乐观更新不会修改原快照，便于失败时回滚", () => {
    const before = sampleBook();
    const afterOn = applyOptimisticSet(before, "oil-ux", "claude", true);
    expect(cellState(before.skills[1]!, "claude", true).kind).toBe("empty");
    expect(cellState(afterOn.skills[1]!, "claude", true).kind).toBe("own");

    const afterOff = applyOptimisticSet(afterOn, "oil-ux", "claude", false);
    expect(cellState(afterOff.skills[1]!, "claude", true).kind).toBe("empty");
  });

  it("文件大小与路径格式化", () => {
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(2048)).toBe("2.0 KB");
    expect(formatBytes(20480)).toBe("20 KB");
    expect(formatBytes(2 * 1024 * 1024)).toBe("2.0 MB");
    expect(shortenHome("/Users/demo/.claude/skills/oil-ux")).toBe("~/.claude/skills/oil-ux");
  });
});

describe("本机技能来源", () => {
  const all: LocalFilter = { source: "", status: "all", differ: false };
  const sample = () => {
    const book = sampleBook();
    const [ui, ux] = book.skills;
    ui.title = "Studio";
    return {
      ...book,
      selected: [{ name: ui.name, who: "claude", available: true }],
      sources: {
        [ui.name]: [
          { who: "claude", root: ui.home },
          { who: "codex", root: ui.at[1].dir },
          { who: "agents", root: ui.at[2].dir },
        ],
        [ux.name]: [{ who: "agents", root: ux.home }],
      },
    };
  };

  it("按可选来源计数，不重复计算借用目录的 agent，也不随筛选缩减来源选项", () => {
    const book = sample();
    const before = structuredClone(book);
    const result = localSkills(book, "  oIL   UI  ", { source: "agents", status: "missing", differ: true });
    expect(result.total).toBe(4);
    expect(result.sources).toEqual(["claude", "codex", "agents"]);
    expect(result.rows).toMatchObject([{ name: "oil-ui-pro", who: "agents", added: false, pick: book.selected[0] }]);
    expect(book).toEqual(before);
  });

  it("已加入只匹配可用的确切来源，同名其他来源仍可选择", () => {
    const book = sample();
    const added = { ...all, status: "added" } as const;
    expect(localSkills(book, "", added).rows.map(x => x.who)).toEqual(["claude"]);
    expect(localSkills(book, "", { ...added, source: "codex" }).rows).toEqual([]);
    expect(localSkills(book, "", { ...all, status: "missing" }).rows).toHaveLength(3);
    book.selected[0].available = false;
    expect(localSkills(book, "", added).rows).toEqual([]);
    expect(localSkills(book, "", { ...all, status: "missing" }).rows).toHaveLength(4);
  });

  it("不把主份标题、说明和版本套到不同内容的副本", () => {
    const book = sample();
    expect(localSkills(book, "Studio design 0.36", all).rows.map(x => x.who)).toEqual(["claude", "agents"]);
    const copy = localSkills(book, "~/.codex", all).rows;
    expect(copy).toMatchObject([{ who: "codex", desc: "", version: undefined, differ: true }]);
    expect(localSkills(book, "ux flow", { ...all, differ: true }).rows).toEqual([]);
  });

  it("保留完整来源标识，区分同一家不同目录，缺少来源时不回退到管理矩阵", () => {
    const book = sample();
    const who = "gemini:.gemini/skills";
    book.sources["oil-ui-pro"].push({ who, root: "/home/demo/.gemini/skills/oil-ui-pro" });
    book.selected[0].who = who;
    expect(localSkills(book, "", { ...all, source: "gemini" }).rows).toEqual([]);
    expect(localSkills(book, "", { ...all, source: who }).rows).toMatchObject([{ who, added: true }]);
    expect(localSkills(sampleBook(), "", all)).toEqual({ rows: [], total: 0, sources: [] });
  });
});

describe("公共区优先级与范围", () => {
  it("失效状态不会被当成可注入的已加入", () => {
    expect(selectionState(undefined)).toEqual({ selected: false, stale: false, status: "missing" });
    expect(selectionState({ name: "x", who: "claude", available: false, status: "stale" })).toEqual({ selected: false, stale: true, status: "stale" });
  });

  it("公共副本先于 Harness 原生技能并记录同名冲突", () => {
    const native = [{ name: "same", file: "/native/SKILL.md", desc: "", hash: "n" }, { name: "native", file: "/native2/SKILL.md", desc: "", hash: "n2" }];
    const shared = [{ name: "same", file: "/shared/SKILL.md", desc: "", hash: "s" }, { name: "shared", file: "/shared2/SKILL.md", desc: "", hash: "s2" }];
    const merged = mergeSkillRefs(native, shared);
    expect(merged.refs.map((x) => x.name)).toEqual(["same", "shared", "native"]);
    expect(merged.conflicts).toEqual(["same"]);
    expect(skillPriorityPrompt(shared)).toContain('<shoal-public-skills priority="high">');
  });
});

describe("技能页操作", () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });

  async function mount() {
    const state = { project: "p1" };
    const conflict = { old: "claude", next: "codex", key: "key" };
    const call = vi.fn(async (op: string, args: { replace?: unknown }) => {
      if (op === "skills.list") return { agents: [], skills: [], selected: [], sources: {} };
      if (op === "skills.add") return args.replace ? { name: "same" } : { name: "same", conflict };
      return { ok: true };
    });
    vi.doMock("./live", () => ({ call, shell: { pickFolder: async () => ({ path: "/mock/same" }) } }));
    vi.doMock("./state", () => ({ S: state }));
    vi.doMock("./data", () => ({ ai: (name: string) => ({ name }) }));
    vi.doMock("./water", () => ({ colorOf: () => "" }));
    vi.doMock("./md", () => ({ md: () => "" }));
    vi.doMock("./bits", () => ({ esc: String, pageHeadRow: () => "", ic: () => "", logo: () => "", fold: () => "" }));
    vi.stubGlobal("document", { activeElement: null });
    vi.stubGlobal("CSS", { escape: String });
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    const { openSkills, closeSkills } = await import("./skills");
    let listener!: EventListener;
    const slots = new Map<string, HTMLElement>();
    function querySelector(key: string): HTMLElement {
      if (!slots.has(key)) slots.set(key, {
        parentElement: { scrollIntoView() {} }, querySelector, setAttribute() {}, focus() {}, scrollIntoView() {},
      } as unknown as HTMLElement);
      return slots.get(key)!;
    }
    const host = {
      dataset: {}, classList: { remove() {} }, setAttribute() {}, removeAttribute() {}, querySelector, querySelectorAll: () => [],
      addEventListener(k: string, fn: EventListener) { if (k === "click") listener = fn; }, removeEventListener() {},
    };
    const toast = vi.fn();
    openSkills(host as unknown as HTMLElement, toast);
    await vi.waitFor(() => expect(querySelector(".sk-shelf").innerHTML).toContain("公共区"));
    const click = (sk: string, v = "") => {
      const target = { dataset: { sk, name: "same", who: "codex", choice: "scope", v }, classList: { contains: () => false }, closest: () => target };
      listener({ target } as unknown as Event);
    };
    return { click, state, call, closeSkills, toast, conflict, bars: () => querySelector('[data-sk-slot="bars"]').innerHTML };
  }

  it.each(["global", "project"])("6 撤销锁定原范围 %s", async scope => {
    const { click, call, state, closeSkills } = await mount();
    if (scope === "project") click("choiceOption", scope);
    click("choose");
    await vi.waitFor(() => expect(call.mock.calls.filter(([op]) => op === "skills.list")).toHaveLength(2));
    state.project = "p2";
    click("choiceOption", "project");
    click("undoPick");
    expect(call).toHaveBeenCalledWith("skills.set", { name: "same", who: "shoal:codex", on: false, scope, ...(scope === "project" ? { project: "p1" } : {}) });
    closeSkills();
  });

  it("7 管理页确认后替换", async () => {
    const { click, call, closeSkills, bars, toast, conflict } = await mount();
    click("manage");
    click("add");
    await vi.waitFor(() => expect(bars()).toContain("更换来源"));
    expect(bars()).toContain("claude");
    expect(bars()).toContain("codex");
    expect(toast).not.toHaveBeenCalled();
    click("keep");
    expect(bars()).not.toContain("更换来源");
    click("add");
    await vi.waitFor(() => expect(bars()).toContain("更换来源"));
    click("replace");
    expect(call).toHaveBeenCalledWith("skills.add", { path: "/mock/same", public: true, scope: "global", replace: conflict });
    closeSkills();
  });
});
