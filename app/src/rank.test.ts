import { beforeAll, describe, expect, it, vi } from "vitest";

let lit: typeof import("./rank").lit, plain: typeof import("./rank").plain, score: typeof import("./rank").score, snip: typeof import("./rank").snip, words: typeof import("./rank").words;
beforeAll(async () => {
  vi.stubGlobal("document", { addEventListener() {} }); vi.stubGlobal("window", {}); vi.stubGlobal("location", { hash: "", pathname: "/", search: "" }); vi.stubGlobal("sessionStorage", { getItem: () => null, setItem: () => undefined });
  ({ lit, plain, score, snip, words } = await import("./rank"));
});

describe("⌘K 的排序和标亮", () => {
  it("每个词都得在，开头的排前，只在旁边那句话里有的排最后", () => {
    const w = words("天气");
    expect(score(w, "天气图标对不齐")).toBeGreaterThan(score(w, "首页 天气卡片"));
    expect(score(w, "首页 天气卡片")).toBeGreaterThan(score(w, "首页天气卡片"));
    expect(score(w, "首页天气卡片")).toBeGreaterThan(score(w, "首页布局", "把天气放上面"));
    expect(score(w, "首页布局", "")).toBe(0);
    expect(score(words("天气 接口"), "天气图标")).toBe(0);
    expect(score(words("天气 接口"), "天气图标", "接口也一起改")).toBeGreaterThan(0);
  });

  it("不分大小写，重复的词只算一次", () => {
    expect(words("  API api  Key ")).toEqual(["api", "key"]);
    expect(score(words("API"), "预报 api 换一家")).toBeGreaterThan(0);
  });

  it("标亮时照常转义，重叠的只包一层，原来的大小写不变", () => {
    expect(lit("<b>API & api", words("api"))).toBe("&lt;b&gt;<mark>API</mark> &amp; <mark>api</mark>");
    const s = lit("abcabc", ["abc", "bca"]);
    expect(s.replace(/<\/?mark>/g, "")).toBe("abcabc");
    expect(s).not.toMatch(/<mark>[^<]*<mark>/);
    expect(lit("没有命中", ["xyz"])).toBe("没有命中");
  });

  it("命中靠后时从附近开始显示，英文不从词中间切开", () => {
    const long = "这段话前面说了很多别的事情，最后才说到 WeatherCard 的限流怎么处理";
    expect(snip(long, ["限流"])).toMatch(/^….*限流怎么处理$/);
    expect(snip(long, ["限流"])).toContain("WeatherCard");
    expect(snip("限流怎么处理", ["限流"])).toBe("限流怎么处理");
    expect(snip(long, ["没有这个词"])).toBe(long);
  });

  it("列在一行里的话去掉排版记号", () => expect(plain("## 已完成 `WeekCard`\n\n- **七天**")).toBe("已完成 WeekCard - 七天"));
});
