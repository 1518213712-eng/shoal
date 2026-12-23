import { describe, expect, it, vi } from "vitest";
import type { PhoneTalk } from "../../shared/remote";
import type { ClientSnapshot } from "./client";
import { statusOf } from "./status";
import { TEXT } from "./text";

// theme.ts 一加载就要看手机的深浅，测试里没有网页
vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {} }));
vi.stubGlobal("document", { addEventListener() {} });
vi.stubGlobal("addEventListener", () => {});

const t = TEXT.zh;
const snap = (over: Partial<ClientSnapshot>): ClientSnapshot => ({ phase: "live", usingDevice: false, mac: "", lang: "zh", displays: [], display: "", screenW: 0, screenH: 0, link: null, rttMs: null, perms: { screen: true, input: true }, asks: [], talks: [], detail: null, quality: "sharp", ...over });

describe("没在用的那一屏", () => {
  it("每种情况都有话说、有下一步；画面出来了就不用这一屏", () => {
    const phases: ClientSnapshot["phase"][] = ["reconnecting", "away", "no-secret", "invalid-qr", "bad-secret", "forgotten", "denied", "used", "expired", "busy", "closed", "disconnected"];
    for (const usingDevice of [false, true]) for (const phase of phases) for (const lang of ["zh", "en"] as const) {
      const s = statusOf(snap({ phase, usingDevice }), false, false, TEXT[lang])!;
      expect(s.title && s.desc && s.action, `${phase}/${usingDevice}/${lang}`).toBeTruthy();
    }
    expect(statusOf(snap({}), true, false, t)).toBeNull();
    expect(statusOf(snap({ phase: "connecting" }), false, false, t)).toMatchObject({ step: 1, busy: true });
    expect(statusOf(snap({ phase: "wait" }), false, false, t)).toMatchObject({ step: 2, busy: true });
    expect(statusOf(snap({}), false, false, t)).toMatchObject({ step: 3, busy: true });
  });
  it("口令没用了的不给重连，只说怎么重新扫；记住的手机随时能重连", () => {
    for (const phase of ["denied", "used", "expired", "forgotten", "bad-secret"] as const) expect(statusOf(snap({ phase }), false, false, t)).toMatchObject({ rescan: true, busy: false });
    expect(statusOf(snap({ phase: "disconnected", usingDevice: true }), false, false, t)).toMatchObject({ action: t.retry });
    expect(statusOf(snap({ phase: "forgotten" }), false, true, t)).toMatchObject({ pairing: true });
  });
});

const talk = (id: string, state: PhoneTalk["state"], jobs: PhoneTalk["jobs"] = []): PhoneTalk => ({ id, project: "p", title: id, face: "claude", boss: "Claude", state, since: 0, jobs });
const job = (who: string, state: PhoneTalk["jobs"][number]["state"]) => ({ who, face: who, name: who, title: who, state });

describe("进度", () => {
  it("等你的最前，再是在做的，别的按原来先后；派出去的活在等人也算等你", async () => {
    const { inOrder, stateOf } = await import("./progress");
    const list = [talk("a", "done"), talk("b", "work"), talk("c", "cut"), talk("d", "ask"), talk("e", "work", [job("codex", "ask")])];
    expect(inOrder(list).map((x) => x.id)).toEqual(["d", "e", "b", "a", "c"]);
    expect(stateOf(list[4]!)).toBe("ask");
  });
  it("水里的鲨鱼是正在做事的那几个，最多九条", async () => {
    const { busyFaces } = await import("./water");
    expect(busyFaces([talk("a", "work", [job("codex", "work"), job("grok", "done")]), talk("b", "done"), talk("c", "ask")]).map((x) => x.face)).toEqual(["claude", "codex"]);
    expect(busyFaces(Array.from({ length: 20 }, (_, i) => talk(String(i), "work")))).toHaveLength(9);
  });
});
