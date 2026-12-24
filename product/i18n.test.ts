import { expect, it } from "vitest";
import { setLang, setPick, t } from "./i18n";
import { EN } from "../shared/en";
it("每次调用能换语言", () => {
  const base = "现在接着做", any = Object.keys(EN).find(k => k.includes("{n}") && !k.includes(":"))!;
  setLang("zh"); expect(t(base)).toBe(base);
  setPick(() => "en"); expect(t(base)).toBe("Resume now"); expect(t(any, { n: 3 })).toContain("3"); expect(t(any, { n: 3 })).not.toMatch(/[一-鿿]/);
  setLang("en"); setPick(() => "zh"); expect(t(base)).toBe(base); expect(t(any, { n: 3 })).toMatch(/[一-鿿]/);
  setPick(undefined); expect(t(base)).toBe("Resume now"); setLang("zh"); expect(t(base)).toBe(base);
});
