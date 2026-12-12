import { afterEach, describe, expect, it, vi } from "vitest";
import { PageReadiness } from "../src/page-readiness.ts";

describe("browser document readiness", () => {
  afterEach(() => vi.useRealTimers());

  it("finishes on a stable document without a host delay or waiting on an iframe", async () => {
    vi.useFakeTimers();
    const state = new PageReadiness();
    state.reset("top");
    state.observe("Page.frameStartedLoading", { frameId: "subframe" });
    const send = vi.fn().mockResolvedValue({ result: { value: true } });
    await state.wait({ connected: true, send });
    expect(send).toHaveBeenCalledExactlyOnceWith("Runtime.evaluate", expect.objectContaining({
      expression: expect.stringContaining("requestAnimationFrame"),
      awaitPromise: true,
    }), 10_000);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("discards a ready response if navigation starts while probing and never returns the old page", async () => {
    vi.useFakeTimers();
    const state = new PageReadiness();
    state.reset("top");
    const send = vi.fn().mockImplementationOnce(async () => {
      state.observe("Page.frameStartedLoading", { frameId: "top" });
      return { result: { value: true } };
    }).mockRejectedValueOnce(new Error("Execution context was destroyed"))
      .mockResolvedValue({ result: { value: true } });
    const done = state.wait({ connected: true, send });
    state.observe("Page.frameNavigated", { frame: { id: "child", parentId: "top" } });
    await vi.advanceTimersByTimeAsync(2_000);
    expect(send).toHaveBeenCalledTimes(1);
    state.observe("Page.frameNavigated", { frame: { id: "replacement" } });
    await vi.advanceTimersByTimeAsync(50);
    await done;
    expect(send).toHaveBeenCalledTimes(3);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("propagates unrelated protocol failures and reports timeouts without leaving timers", async () => {
    vi.useFakeTimers();
    const state = new PageReadiness();
    state.reset("top");
    const send = vi.fn().mockRejectedValue(new Error("Browser connection closed"));
    await expect(state.wait({ connected: true, send })).rejects.toThrow("connection closed");
    state.observe("Page.frameStartedLoading", { frameId: "top" });
    const timeout = expect(state.wait({ connected: true, send }, 100)).rejects.toThrow("Timed out");
    await vi.advanceTimersByTimeAsync(100);
    await timeout;
    expect(vi.getTimerCount()).toBe(0);
  });
});
