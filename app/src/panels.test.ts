import { beforeEach, expect, it, vi } from "vitest";
import { np, resetPlanDraft, savePlan } from "./parts/panels";

const ui = vi.hoisted(() => {
  const events = new Map<string, (event: unknown) => void>();
  vi.stubGlobal("document", { addEventListener: (type: string, fn: (event: unknown) => void) => events.set(type, fn) });
  return {
    events, form: { id: "np" }, open: true, S: { project: "p", talk: null, page: "" },
    projects: [{ id: "new" }], close: vi.fn(), select: vi.fn(), focus: vi.fn(), refresh: vi.fn(), go: vi.fn(),
  };
});
vi.mock("./bits", () => ({ $: (s: string) => s === "#np" ? ui.form : { value: "name", focus: ui.focus } }));
vi.mock("./state", () => ({ S: ui.S, project: () => ({ id: ui.S.project }) }));
vi.mock("./live", () => ({ A: { projects: ui.projects }, call: async () => ({ id: "new" }) }));
vi.mock("./data", () => ({ refresh: ui.refresh, say: vi.fn() }));
vi.mock("./pop", () => ({ popOpen: () => ui.open, closePop: ui.close }));
vi.mock("./plan", () => ({ startPlan: () => ({}), applyPlan: async () => true }));
vi.mock("./parts/pages", () => ({ selectProject: ui.select }));
vi.mock("./parts/loop", () => ({ go: ui.go }));
vi.mock("./parts/notice", () => ({}));
vi.mock("./parts/send", () => ({}));
vi.mock("./parts/composer", () => ({}));
vi.mock("./pick", () => ({}));
vi.mock("./charts", () => ({}));
vi.mock("./water", () => ({}));

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(np, { path: "folder", boss: "boss" });
  ui.S.project = "p";
  ui.open = true;
});
const create = () => ui.events.get("submit")!({ preventDefault() {}, target: ui.form });
it.each(["关窗", "切项目", "换面板"])("迟到创建不抢焦点 %s", async action => {
  create();
  if (action === "关窗") ui.open = false;
  if (action === "切项目") ui.S.project = "q";
  if (action === "换面板") ui.form = { id: "np" };
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(ui.refresh).toHaveBeenCalled();
  expect(ui.close).not.toHaveBeenCalled();
  expect(ui.select).not.toHaveBeenCalled();
  expect(ui.focus).not.toHaveBeenCalled();
});
it("项目推送等待期间关闭面板", async () => {
  ui.projects.length = 0;
  create();
  await Promise.resolve();
  ui.open = false;
  ui.projects.push({ id: "new" });
  await new Promise(resolve => setTimeout(resolve, 40));
  expect(ui.select).not.toHaveBeenCalled();
  expect(ui.close).not.toHaveBeenCalled();
});
it("留在原处时选中新项目", async () => {
  create();
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(ui.select).toHaveBeenCalledWith("new");
  expect(ui.focus).toHaveBeenCalledOnce();
});
it("切项目后保存分工不关闭浮层", async () => {
  resetPlanDraft();
  const pending = savePlan(false);
  ui.S.project = "q";
  await pending;
  expect(ui.close).not.toHaveBeenCalled();
  expect(ui.go).not.toHaveBeenCalled();
});
