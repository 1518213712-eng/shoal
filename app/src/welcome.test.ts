import { describe, expect, it } from "vitest";
import { WELCOME_STEPS, canContinue, nextWelcomeStep, previousWelcomeStep, shouldShowWelcome, welcomeProgress } from "./welcome";

describe("welcome flow decisions", () => {
  it("only auto-opens for a fresh, incomplete install", () => {
    expect(shouldShowWelcome(0)).toBe(true);
    expect(shouldShowWelcome(1)).toBe(false);
    expect(shouldShowWelcome(0, true)).toBe(false);
  });
  it("keeps the connection step until at least one provider is usable", () => {
    expect(canContinue({ accounts: [{ id: "claude", name: "Claude", state: "checking" }] })).toBe(false);
    expect(nextWelcomeStep(1, { accounts: [{ id: "claude", name: "Claude", state: "login" }] })).toBe(1);
    expect(nextWelcomeStep(1, { accounts: [{ id: "claude", name: "Claude", state: "ready" }] })).toBe(2);
    expect(nextWelcomeStep(1, { apiConnected: true })).toBe(2);
    // 只连了不能当总控的：建项目会被后台拒绝，要在这一步拦住。
    expect(nextWelcomeStep(1, { accounts: [{ id: "kimi", name: "Kimi", state: "ready", lead: false }] })).toBe(1);
  });
  it("supports back navigation and bounded progress", () => {
    expect(previousWelcomeStep(0)).toBe(0);
    expect(previousWelcomeStep(3)).toBe(2);
    expect(welcomeProgress(-4)).toEqual({ current: 0, total: WELCOME_STEPS.length, percent: 0 });
    expect(welcomeProgress(999).current).toBe(WELCOME_STEPS.length - 1);
  });
});
