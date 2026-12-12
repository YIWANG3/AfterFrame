import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRefreshGate } from "./refreshGate";

// A run that ends when the test says so.
function deferredRuns() {
  const runs = [];
  const run = vi.fn(() => new Promise((resolve) => runs.push(resolve)));
  const finish = async () => {
    runs.shift()?.();
    await Promise.resolve();
    await Promise.resolve();
  };
  return { run, finish };
}

describe("createRefreshGate", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("asks at once when nothing is running, as before", async () => {
    const { run, finish } = deferredRuns();
    const gate = createRefreshGate({ run, intervalMs: 30_000 });
    gate.request();
    expect(run).toHaveBeenCalledTimes(1);
    await finish();
    gate.request();
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("folds the asks that come while one runs into one after it", async () => {
    const { run, finish } = deferredRuns();
    const gate = createRefreshGate({ run, intervalMs: 30_000 });
    gate.request();
    gate.request();
    gate.request();
    expect(run).toHaveBeenCalledTimes(1);
    await finish();
    expect(run).toHaveBeenCalledTimes(2);
    await finish();
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("while busy, asks at most once per interval and still answers the last ask", async () => {
    const { run, finish } = deferredRuns();
    const gate = createRefreshGate({ run, intervalMs: 30_000 });
    gate.setBusy(true);
    gate.request();
    await finish();
    expect(run).toHaveBeenCalledTimes(1);
    // An import's counts change every 4 s.
    for (let second = 4; second < 30; second += 4) {
      await vi.advanceTimersByTimeAsync(4_000);
      gate.request();
    }
    expect(run).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(run).toHaveBeenCalledTimes(2);
    await finish();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("asks what was held back as soon as busy ends", async () => {
    const { run, finish } = deferredRuns();
    const gate = createRefreshGate({ run, intervalMs: 30_000 });
    gate.setBusy(true);
    gate.request();
    await finish();
    await vi.advanceTimersByTimeAsync(4_000);
    gate.request();
    expect(run).toHaveBeenCalledTimes(1);
    gate.setBusy(false);
    expect(run).toHaveBeenCalledTimes(2);
    await finish();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("a failed run doesn't stop the next ask", async () => {
    const run = vi.fn().mockRejectedValueOnce(new Error("sidecar timed out")).mockResolvedValue(undefined);
    const gate = createRefreshGate({ run, intervalMs: 30_000 });
    gate.request();
    await vi.advanceTimersByTimeAsync(0);
    gate.request();
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("asks nothing once stopped", async () => {
    const { run, finish } = deferredRuns();
    const gate = createRefreshGate({ run, intervalMs: 30_000 });
    gate.setBusy(true);
    gate.request();
    await finish();
    gate.request();
    gate.stop();
    await vi.advanceTimersByTimeAsync(60_000);
    gate.request();
    expect(run).toHaveBeenCalledTimes(1);
  });
});
