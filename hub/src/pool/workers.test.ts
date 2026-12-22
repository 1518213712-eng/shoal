import { describe, expect, it } from "vitest";
import { claim, fromFile, sameStart, type Open } from "./workers";

const T = 1_800_000_000_000, MIN = 60_000;
const job = (o: Partial<Open>): Open => ({ talk: "t", job: "j", who: "minimax", from: T, task: "把设置页的按钮改成蓝色，改完跑一遍测试", ...o });

describe("认出派活开的会话", () => {
  it("任务写在命令里的：第一句对得上才认，家不对、时间不对都不认", () => {
    const j = job({});
    expect(claim({ who: "minimax", at: T + 5 * MIN, first: "把设置页的按钮改成蓝色，改完跑一遍测试\n文件在 app/" }, [j])).toBe(j);
    expect(claim({ who: "minimax", at: T + 5 * MIN, first: "帮我看看这个报错" }, [j])).toBeUndefined();
    expect(claim({ who: "minimax", at: T + 5 * MIN }, [j])).toBeUndefined();
    expect(claim({ who: "kimi", at: T + 5 * MIN, first: j.task }, [j])).toBeUndefined();
    expect(claim({ who: "minimax", at: T - MIN, first: j.task }, [j])).toBeUndefined();
    expect(claim({ who: "minimax", at: T + 7 * 60 * MIN, first: j.task }, [j])).toBeUndefined();
    expect(claim({ who: "minimax", at: T + 20 * MIN, first: j.task }, [job({ to: T + 10 * MIN })])).toBeUndefined();
  });
  it("任务在文件里的：派出后两分钟内开始的认；记下做完的，落在中间的认；还在做又说不准的先等", () => {
    const f = job({ task: "任务说明在 task.md" });
    expect(fromFile(f)).toBe(true);
    expect(fromFile(job({ task: "$(cat $S/zcode-task.md)" }))).toBe(true);
    expect(fromFile(job({}))).toBe(false);
    expect(claim({ who: "minimax", at: T + 3000 }, [f])).toBe(f);
    expect(claim({ who: "minimax", at: T + 30 * MIN }, [f])).toBe("wait");
    const done = job({ task: "Task is in t.md", to: T + 40 * MIN });
    expect(claim({ who: "minimax", at: T + 30 * MIN }, [done])).toBe(done);
    expect(claim({ who: "minimax", at: T + 50 * MIN }, [done])).toBeUndefined();
  });
  it("几件活同时对得上：写在命令里且对上第一句的优先，其次离得最近的那件", () => {
    const a = job({ job: "a", task: "任务说明在 a.md", from: T, to: T + 60 * MIN });
    const b = job({ job: "b", task: "任务说明在 b.md", from: T + 10 * MIN, to: T + 60 * MIN });
    const c = job({ job: "c", from: T + 20 * MIN });
    expect(claim({ who: "minimax", at: T + 30 * MIN }, [a, b])).toBe(b);
    expect(claim({ who: "minimax", at: T + 30 * MIN, first: c.task }, [a, b, c])).toBe(c);
  });
  it("开头比对：去掉 model 那一行、空白不算，太短的不算", () => {
    expect(sameStart("model: gemini-4-carbon\n检查一下登录页的跳转对不对，顺便看看文案", "检查一下登录页的跳转对不对，  顺便看看文案，然后汇报")).toBe(true);
    expect(sameStart("好的", "好的")).toBe(false);
  });
});
