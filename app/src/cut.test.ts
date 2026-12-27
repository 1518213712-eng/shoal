import { expect, it, vi } from "vitest";
import { pausePiece } from "./cut";
import type { Talk } from "./data";

vi.mock("./bits", () => ({ esc: String }));
vi.mock("./md", () => ({}));
vi.mock("./live", () => ({ A: { members: [] }, rev: {} }));

it("断网后另一子任务掉登录，同一根节点保留两条提示，登录操作在前", () => {
  const pause = { job: "first", who: "claude", why: "net", since: Date.now(), tries: 1 };
  const login = { ...pause, job: "second", who: "codex", why: "login", ask: true };
  const jobs = [{ id: "first", title: "Network" }, { id: "second", title: "Login" }];
  const k = { id: "talk", raw: { jobs, pause: { ...pause, more: [login] } } } as Talk;
  const html = pausePiece(k)!.h;
  const [root, first, second] = html.split('<div class="cut open">');
  expect(root).toBe('<div class="pauses">');
  expect(first).toContain("Login");
  expect(first).toContain('data-act="relogin" data-id="codex"');
  expect(first).toContain('data-act="recheck" data-id="talk"');
  expect(second).toContain("Network");
  expect(second).toMatch(/<\/div><\/div>$/);
  expect(k.raw.pause?.job).toBe("first");
});
