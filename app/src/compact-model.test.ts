import { describe, expect, it } from "vitest";
import { compactModel } from "./compact-model";

describe("compactModel", () => {
  it("removes vendor and Gemini prefixes with regular whitespace", () => {
    expect(compactModel("Google", "Google Gemini 3 Pro")).toBe("3 Pro");
    expect(compactModel("Gemini", "Gemini\t3 Pro")).toBe("3 Pro");
  });

  it("keeps a useful name when no prefix is present", () => {
    expect(compactModel("OpenAI", "GPT-5.5")).toBe("5.5");
    expect(compactModel("Codex", "")).toBe("");
  });
});
