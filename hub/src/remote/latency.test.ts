import { expect, it, vi } from "vitest";
import { RelayRecovery } from "./latency";

it("中转遇到高负载，回落稳定且本次打洞结束后才额外重拨一次", () => {
  vi.useFakeTimers({ toFake: ["performance", "setInterval", "clearInterval"] });
  let load = 10;
  const retry = vi.fn(), recovery = new RelayRecovery(retry, () => load);
  try {
    recovery.watch(true);
    vi.advanceTimersByTime(60_000);
    expect(retry).not.toHaveBeenCalled();
    load = 1;
    vi.advanceTimersByTime(5000);
    load = 4;
    vi.advanceTimersByTime(5000);
    load = 1;
    recovery.offer();
    vi.advanceTimersByTime(10_000);
    expect(retry).not.toHaveBeenCalled();
    vi.advanceTimersByTime(5000);
    expect(retry).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(120_000);
    expect(retry).toHaveBeenCalledTimes(1);
    load = 4;
    vi.advanceTimersByTime(5000);
    recovery.watch(false);
    load = 1;
    vi.advanceTimersByTime(60_000);
    expect(retry).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    recovery.watch(false);
    vi.useRealTimers();
  }
});
