import { afterEach, expect, it, vi } from "vitest";
import { wireDeck } from "./deck";

const { call, nodes, input } = vi.hoisted(() => {
  let listener: (event: unknown) => void;
  const nodes = {
    "#fq": { addEventListener: (_: string, fn: typeof listener) => { listener = fn; }, value: "", removeAttribute() {} },
    "#fl": { innerHTML: "" }, "#fp": {}, "#ff small": {},
    "#find": { addEventListener() {}, classList: { toggle() {} } },
  };
  return { call: vi.fn(), nodes, input(value: string) {
    nodes["#fq"].value = value;
    listener({ target: nodes["#fq"] });
  } };
});
vi.mock("./bits", () => ({ $: (s: keyof typeof nodes) => nodes[s], $$: () => [], esc: String, ic: String, logo: String }));
vi.mock("./live", () => ({ A: { settings: {}, asks: [] }, call, shell: null }));
vi.mock("./data", () => ({ PROJECTS: [{ name: "", path: "", talks: [{ id: "t", title: "", end: "", subs: [] }] }] }));
vi.mock("./state", () => ({ S: {}, project: () => ({}), talk: () => null }));
vi.mock("./person", () => ({ person: () => "hit-icon" }));
vi.mock("./settings", () => ({ waterChip: String }));
vi.mock("./water", () => ({}));
vi.mock("./thread", () => ({}));
vi.mock("./trace", () => ({}));
vi.mock("./tracks", () => ({}));

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
it.each(["退格", "搜索失败"])("%s清除正文", async reason => {
  vi.useFakeTimers();
  vi.stubGlobal("window", globalThis);
  vi.stubGlobal("innerWidth", 500);
  vi.stubGlobal("document", { getElementById: () => null });
  wireDeck({ act() {}, see() {}, newProject() {} });
  call.mockResolvedValueOnce({ hits: [{ who: "me", talk: "t", text: "abc" }], talks: 1 });
  input("ab");
  await vi.advanceTimersByTimeAsync(150);
  expect(nodes["#fl"].innerHTML).toContain("hit-icon");
  if (reason === "搜索失败") call.mockRejectedValueOnce(Error());
  input(reason === "退格" ? "a" : "abc");
  await vi.advanceTimersByTimeAsync(150);
  expect(nodes["#fl"].innerHTML).not.toContain("hit-icon");
});

vi.hoisted(() => { vi.stubGlobal("document", { addEventListener() {} }); });
