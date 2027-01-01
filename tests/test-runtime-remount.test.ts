import { expect, it, vi } from "vitest";
import { subscribeToRuntimes } from "../src/lib/agent";
import { harnessRuntimes } from "../src/lib/harnessRuntime";

it("keeps the replacement transcript and status listeners when the first mount finishes cleanup", async () => {
  type EventSink = Parameters<typeof harnessRuntimes.subscribe>[0];
  type StatusSink = Parameters<typeof harnessRuntimes.onHostStatus>[0];
  const events = new Set<EventSink>();
  const statuses = new Set<StatusSink>();
  const eventSpy = vi.spyOn(harnessRuntimes, "subscribe").mockImplementation(listener => {
    events.add(listener);
    return () => events.delete(listener);
  });
  const statusSpy = vi.spyOn(harnessRuntimes, "onHostStatus").mockImplementation(listener => {
    statuses.add(listener);
    return () => statuses.delete(listener);
  });
  try {
    const store = { onEvent: vi.fn(), onHostStatus: vi.fn() };
    const first = subscribeToRuntimes(store);
    const second = subscribeToRuntimes(store);
    (await first)();
    expect(events.size).toBe(1);
    expect(statuses.size).toBe(1);
    statuses.forEach(listener => listener("failed"));
    expect(store.onHostStatus).toHaveBeenCalledExactlyOnceWith("failed");
    (await second)();
    expect(events.size + statuses.size).toBe(0);
  } finally {
    eventSpy.mockRestore();
    statusSpy.mockRestore();
  }
});
