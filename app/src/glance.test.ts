import { expect, it, vi } from "vitest";
import type { Ask, Project, Talk } from "../../product/contract";
import type { GlanceAction } from "../../product/shell";
import { bindGlance } from "./glance";

it("加载与重连只注册一次，拿到快照后才按当前项目和问题回跳，不代答", () => {
  let online = false, action: GlanceAction | null = "pending", notice!: () => void;
  const shell = {
    onGlance: vi.fn((fn: () => void) => { notice = fn; }),
    takeGlance: vi.fn(() => { const result = action; action = null; return result; }),
  };
  const state = {
    projects: [{ id: "p" }, { id: "q", quiet: true }] as Project[],
    talks: [{ id: "a", project: "p" }, { id: "b", project: "p", gone: "archived" }, { id: "c", project: "q" }] as Talk[],
    asks: [{ id: "old", talk: "a" }] as Ask[],
  };
  const fresh = vi.fn(), pending = vi.fn();
  const ready = bindGlance(shell, () => online, state, fresh, pending);
  notice();
  expect(shell.takeGlance).not.toHaveBeenCalled();
  state.asks = [{ id: "hidden", talk: "c" }, { id: "archived", talk: "b" }, { id: "now", talk: "a", job: "j" }] as Ask[];
  online = true;
  ready();
  notice();
  expect(pending).toHaveBeenCalledOnce();
  expect(pending).toHaveBeenCalledWith([state.asks[2]]);
  action = "pending";
  state.asks.pop();
  notice();
  action = "open";
  notice();
  expect(pending).toHaveBeenCalledOnce();
  expect(fresh).not.toHaveBeenCalled();
  online = false;
  action = "new";
  notice();
  online = true;
  ready();
  ready();
  expect(shell.onGlance).toHaveBeenCalledOnce();
  expect(fresh).toHaveBeenCalledOnce();
  expect(fresh).toHaveBeenCalledWith();
});
