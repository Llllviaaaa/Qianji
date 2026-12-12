import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { PluginInfo } from "@qianji/protocol";
import { slotActivity } from "../src/kernel/slots/activity";
import { SlotRegistry } from "../src/kernel/slots/registry";
import { SlotKernelProvider, resolveChainItems } from "../src/kernel/slots/renderer";
import { SlotStoreRegistry } from "../src/kernel/store";
import { SlotReport } from "../src/components/plugins/PluginSlotDetails";

function fixture() {
  const registry = new SlotRegistry({
    scopeAdapter: { getActiveSessionId: () => "session-A" },
    stores: new SlotStoreRegistry(),
  });
  const tracker = slotActivity(registry);
  const inspect = (id: string, session = "session-A") => tracker.inspect(registry, id, session).rows;
  const report = (id: string) => renderToStaticMarkup(
    <SlotKernelProvider registry={registry}>
      <SlotReport plugin={{ id, inject: ["sessions"], missingInject: ["tools"] } as PluginInfo} />
    </SlotKernelProvider>,
  );
  return { registry, tracker, inspect, report };
}

describe("current session slot diagnostics", () => {
  it("shows the committed keyed fallback after a crash, never an unrelated route or another session", () => {
    const { registry, tracker, inspect, report } = fixture();
    registry.defineSlot("panes", { kind: "keyed", scope: "session" });
    const reviewMatch = vi.fn((key: string) => key === "review");
    const remove = registry.register("panes", {
      id: "candidate", tier: "workspace", pluginId: "custom", matchKey: reviewMatch, component: () => null,
    });
    for (const key of ["review", "files"]) registry.register("panes", {
      id: key, tier: "builtin", pluginId: "builtin-" + key, key, component: () => null,
    });
    const [candidate, fallback] = registry.getKeyedCandidates("panes", "review");
    const files = registry.getKeyedCandidates("panes", "files")[0];
    reviewMatch.mockClear();
    const scope = { kind: "keyed" as const, scopeKey: "session:session-A", routeKey: "review" };
    const leave = tracker.mount(candidate.registeredSeq, scope);
    tracker.mount(files.registeredSeq, { ...scope, routeKey: "files" });
    tracker.mount(fallback.registeredSeq, { ...scope, scopeKey: "session:session-B" });
    expect(inspect("custom")[0]).toMatchObject({ status: "mounted", providerIds: ["custom"], routeKey: "review" });
    expect(inspect("custom", "session-B")[0].status).toBe("waiting");
    leave();
    const error = new Error("review crashed");
    tracker.fail(candidate.registeredSeq, error, scope.scopeKey, "review", false);
    registry.abdication.abdicate({ slotKey: "panes", entryId: "candidate", pluginId: "custom", error,
      fallbackEntryId: "review", fallbackPluginId: "builtin-review" });
    expect(inspect("custom")[0]).toMatchObject({ status: "abdicated", reason: "review crashed", providerIds: [] });
    const unmount = tracker.mount(fallback.registeredSeq, scope);
    expect(inspect("custom")[0].providerIds).toEqual(["builtin-review"]);
    const shown = report("custom");
    for (const label of ["当前会话", "review crashed", "实际接管", "builtin-review", "sessions", "缺少服务", "tools"]) {
      expect(shown).toContain(label);
    }
    expect(shown).not.toContain("builtin-files");
    expect(reviewMatch).not.toHaveBeenCalled();
    unmount();
    expect(inspect("custom")[0]).toMatchObject({ providerIds: [], recentProviderId: "builtin-review" });
    expect(report("custom")).toContain("最近接管");
    registry.abdication.clearSlotCrash("panes", "candidate", "custom");
    tracker.mount(candidate.registeredSeq, scope);
    expect(inspect("custom")[0].status).toBe("mounted");
    expect(report("custom")).not.toContain("review crashed");
    remove();
    expect(inspect("custom")).toEqual([]);
    registry.dispose();
  });

  it("distinguishes hidden chain contributions from a visible provider and does not repeat selectors", () => {
    const { registry, tracker, inspect, report } = fixture();
    registry.defineSlot("chain", { kind: "chain", scope: "root" });
    const select = vi.fn(() => { throw new Error("selector failed"); });
    registry.register("chain", { id: "error", pluginId: "error", tier: "workspace", select, component: () => null });
    registry.register("chain", { id: "overlay", pluginId: "overlay", tier: "user", overlay: true, component: () => null });
    registry.register("chain", { id: "base", pluginId: "base", tier: "builtin", component: () => null });
    const items = resolveChainItems("chain", registry.getRankedCandidates("chain"), {}, registry);
    for (const { entry, hidden } of items) tracker.mount(entry.registeredSeq, { kind: "chain", scopeKey: "root", hidden });
    select.mockClear();
    expect(inspect("base")[0]).toMatchObject({ status: "hidden", providerIds: [] });
    expect(inspect("overlay")[0]).toMatchObject({ status: "mounted", providerIds: ["overlay"] });
    expect(report("error")).toContain("selector failed");
    expect(inspect("error")[0].providerIds).toEqual(["overlay"]);
    expect(select).not.toHaveBeenCalled();
    registry.dispose();
  });

  it("tracks factory occurrences and wrapper failures through disposal and replacement", async () => {
    const { registry, tracker, inspect } = fixture();
    const changed = vi.fn();
    tracker.subscribe(changed);
    registry.registerFactory("demo", { id: "factory", pluginId: "demo", component: () => null });
    const seq = registry.getFactoryCandidates("demo")[0].registeredSeq;
    const leaveA = tracker.mount(seq, { kind: "factory", scopeKey: "root" });
    const leaveB = tracker.mount(seq, { kind: "factory", scopeKey: "root" });
    registry.wrap("foo", { id: "wrap", pluginId: "wrapper", component: () => null });
    const wrapper = registry.getWrappers("foo")[0];
    tracker.fail(wrapper.registeredSeq, "failed", "root", undefined, false);
    registry.abdication.abdicate({ slotKey: "wrap:foo", entryId: wrapper.id, pluginId: wrapper.pluginId, error: "failed" });
    await Promise.resolve();
    expect(changed).toHaveBeenCalledTimes(1);
    expect(inspect("wrapper")[0]).toMatchObject({ status: "abdicated", kind: "wrapper", reason: "failed" });
    expect(inspect("demo")[0]).toMatchObject({ kind: "factory", count: 2 });
    leaveA();
    leaveA();
    expect(inspect("demo")[0].count).toBe(1);
    leaveB();
    expect(inspect("demo")[0]).toMatchObject({ count: 0, status: "recent" });
    registry.clear();
    expect(inspect("demo")).toEqual([]);
    registry.dispose();
  });

  it("does not mark list neighbours as fallback candidates and clears stale registrations", () => {
    const { registry, tracker, inspect } = fixture();
    registry.defineSlot("list", { kind: "list", scope: "root" });
    const first = registry.register("list", { id: "item", pluginId: "one", component: () => null });
    registry.register("list", { id: "other", pluginId: "two", component: () => null });
    const [one, two] = registry.getListEntries("list");
    tracker.mount(two.registeredSeq, { kind: "list", scopeKey: "root" });
    tracker.fail(one.registeredSeq, "error", "root", undefined, true);
    expect(inspect("one")[0]).toMatchObject({ status: "failed", reason: "error", providerIds: [] });
    registry.register("list", { id: "item", pluginId: "three", component: () => null });
    first();
    expect(inspect("one")).toEqual([]);
    expect(inspect("three")[0].status).toBe("waiting");
    registry.dispose();
  });
});
