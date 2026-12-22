import { describe, expect, it } from "vitest";
import { Pool, enterLane } from "./pool";

describe("进入已有对话", () => {
  it.each(["lap", "roam"] as const)("减弱动态效果下，%s 成员的头尾在首帧同步就位", kind => {
    const pool = new Pool();
    const s = pool.add("member", "classic", 60, 35, 845);
    s.want = 138;
    s.duty = { do: kind, rect:{ x0: 1180, x1: 1412, y0: 313, y1: 420 }, pace: 70 };
    enterLane(s, true);
    const head = s.nodes[0]!;
    for (let i=0;i<s.nodes.length;i+=2) {
      expect(s.nodes[i]).toBeGreaterThan(1000);
      expect(s.nodes[i]).toBeLessThan(1412);
      expect(s.nodes[i+1]).toBe(366.5);
    }
    expect(head - s.nodes.at(-2)!).toBeCloseTo(s.want, 3);
    const still = s.nodes.slice();
    pool.step(0);
    expect(s.nodes).toEqual(still);
    for (let i=0;i<60;i++) pool.step(1/120);
    expect(s.nodes[0]).not.toBe(head);
    expect(s.nodes.every(Number.isFinite)).toBe(true);
  });

  it("还在等待同意的成员随气泡转身，普通游动不改位置", () => {
    const p = new Pool(), s = p.add("caller","classic",60,80,80);
    s.duty = { do:"hold", face: Math.PI, x: 270, y: 320 };
    enterLane(s, true);
    expect(s.nodes[0]).toBe(270);
    expect(s.nodes.at(-2)).toBe(330);
    const a = s.nodes.slice();
    s.duty = { do:"drift", y:100, pace:13, span:800 };
    enterLane(s,false);
    expect(s.nodes).toEqual(a);
  });
});

it("切走时清空任务标签，完成回调只执行一次", () => {
  const p = new Pool(), s = p.add("m","classic",80,200,210);
  s.duty = { do:"lap", pace:50, rect:{ x0:10, x1:450, y0:150, y1:270 } };
  const seen:string[]=[];
  p.feed("m","red",()=>seen.push("step"));
  p.send("m","m","上一个项目",()=>seen.push("job"));
  p.finishTransitions();
  p.finishTransitions();
  expect(s.bait).toBeNull();
  expect(p.schools.length+p.bait.length).toBe(0);
  expect(seen).toEqual(["step","job"]);
});
