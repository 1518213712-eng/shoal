import { beforeEach, expect, it, vi } from "vitest";

const now = vi.hoisted(() => ({ live: true, calls: [] as string[], panels: [] as { isConnected: boolean }[] }));
vi.mock("./base", () => {
  const node = () => ({ isConnected: true, hidden: false, textContent: "", append() {} });
  const close = () => { for (const p of now.panels) p.isConnected = false; document.dispatchEvent(new Event("cover")); };
  return { el: node, row: node, small: node, button: node, menu: node, option: node, close, t: (s: string) => s, toast() {}, panel: () => { const p = node(); now.panels.push(p); return p; } };
});
vi.mock("./api", () => ({
  can: () => true, offline: () => !now.live, client: { snapshot: () => ({ phase: now.live ? "live" : "lost", held: true }) },
  call: async (op: string) => { if (!now.live) throw Error("断了"); now.calls.push(op); return { at: 0 }; },
}));
import { continueTransfer, dropTransfer, fileDrop } from "./transfer";

const added: string[] = [];
function drop() {
  const target = { classList: { add() {}, remove() {} } } as unknown as HTMLElement;
  fileDrop(target, () => ({ used: () => 0, add: path => added.push(path) }));
  target.ondrop!({ dataTransfer: { files: [new File(["x"], "a.txt")] }, preventDefault() {}, stopPropagation() {} } as unknown as DragEvent);
}
const settle = () => new Promise(r => setTimeout(r, 20));
beforeEach(() => {
  Object.assign(now, { live: false, calls: [], panels: [] });
  added.length = 0;
  dropTransfer();
  vi.stubGlobal("document", new EventTarget());
});

it("断了的附件接上再传；换了电脑就不传了", async () => {
  drop();
  await settle();
  now.live = true;
  continueTransfer();
  await settle();
  expect(now.calls).toContain("desk.put");

  Object.assign(now, { live: false, calls: [] });
  drop();
  await settle();
  expect(dropTransfer()).toBe(true);
  now.live = true;
  continueTransfer();
  await settle();
  expect([now.calls, added]).toEqual([[], []]);
});
