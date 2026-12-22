import { describe, expect, it } from "vitest";
import type { Member } from "../../../product/contract";
import { userMcpFor } from "./pool";

const member = (kind: Member["kind"]): Member => ({
  id: kind, kind, base: kind, name: kind, harness: "claude", models: [], state: "ready",
});

describe("Harness 自己的 MCP 配置", () => {
  it("订阅账号一直沿用自己的配置", () => {
    expect(userMcpFor(member("sub"))).toBe(true);
  });
  it("API 账号始终隔离", () => {
    expect(userMcpFor(member("api"))).toBe(false);
  });
  it("没有成员时也不加载用户配置", () => {
    expect(userMcpFor(undefined)).toBe(false);
  });
});
