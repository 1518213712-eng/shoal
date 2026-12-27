import { beforeEach, expect, it, vi } from "vitest";
import { MENUS, setGone } from "./parts/menus";
import type { Talk } from "./data";
import type { Opt } from "./pick";

const ui = vi.hoisted(() => ({
  S: { project: "p", talk: "a", sub: "s", draft: {} },
  call: vi.fn(), clear: vi.fn(), toast: vi.fn(), say: vi.fn(), go: vi.fn(),
}));
vi.mock("./state", () => ({ S: ui.S, project: () => ({ id: ui.S.project, name: "p", talks: [], quiet: true }) }));
vi.mock("./live", () => ({ call: ui.call, shell: null }));
vi.mock("./data", () => ({ say: ui.say, ai: () => ({ name: "" }) }));
vi.mock("./parts/draft", () => ({ forgetConversationDrafts: ui.clear, forgetProjectDrafts: ui.clear, forgetDraft: ui.clear, draftId: "p/a" }));
vi.mock("./parts/notice", () => ({ toast: ui.toast }));
vi.mock("./parts/loop", () => ({ go: ui.go }));
vi.mock("./parts/panels", () => ({ openPop: (_: unknown, list: Opt[]) => list[0].do() }));
vi.mock("./parts/composer", () => ({}));
vi.mock("./parts/header", () => ({}));
vi.mock("./connect", () => ({ computerMenu: vi.fn() }));
vi.mock("./pair", () => ({ lanMenu: vi.fn() }));
vi.mock("./tray", () => ({ trayMenu: vi.fn() }));
vi.mock("./table", () => ({ tableMenus: {} }));
vi.mock("./bits", () => ({}));
vi.mock("./pick", () => ({}));
vi.mock("./pop", () => ({}));
vi.mock("./act", () => ({}));

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(ui.S, { project: "p", talk: "a", sub: "s", draft: {} });
});
function remove(kind: string) {
  if (kind === "对话") setGone({ id: "a", project: "p", title: "a" } as Talk, "deleted");
  else MENUS.proj({ matches: () => false } as unknown as HTMLElement).at(-1)!.do();
}
it.each(["对话", "项目"])("%s删除失败保留草稿", async kind => {
  ui.call.mockRejectedValueOnce(Error("offline"));
  remove(kind);
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(ui.call).toHaveBeenCalledOnce();
  expect(ui.clear).not.toHaveBeenCalled();
  expect(ui.S).toEqual({ project: "p", talk: "a", sub: "s", draft: {} });
  expect(ui.toast).toHaveBeenCalledWith(expect.stringMatching(/删除|移除/));
});
it.each(["对话", "项目"])("%s确认后只清原处", async kind => {
  ui.call.mockResolvedValueOnce({});
  remove(kind);
  expect(ui.clear).not.toHaveBeenCalled();
  Object.assign(ui.S, { project: "q", talk: "b" });
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(ui.clear.mock.calls).toEqual([kind === "对话" ? ["p", "a"] : ["p"]]);
  expect(ui.S.talk).toBe("b");
});
