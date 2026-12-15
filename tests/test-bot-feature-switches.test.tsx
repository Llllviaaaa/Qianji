import { Context } from "@deepseek-ai/cordis";
import type { BotRpcClient } from "@qianji/client";
import { ClientSlotsService, SlotRegistry, SlotRoot } from "@qianji/client-slots";
import type { BotFeatureAvailability, BotIdeaItem, BotSnapshotResult } from "@qianji/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { botModePlugin } from "../src/builtin-plugins/bot-mode";
import { backgroundModelAvailable, featuresOf, ideaUnavailable, noFeatures } from "../src/builtin-plugins/bot-mode/botFeatures";
import {
  guardedBotRpc, refreshBotSnapshot, suspendBotFeatures, withdrawBotFeature,
} from "../src/builtin-plugins/bot-mode/botFeatureRpc";
import {
  applyBotActionSnapshot, botDataStore, botUiStore, FALLBACK_BOT_SNAPSHOT, INITIAL_BOT_UI_STATE,
  openBotFilePreview, openBotLiveView, openBotScheduledModal, patchBotUi, useBotController,
} from "../src/builtin-plugins/bot-mode/botStore";
import { syncBotScheduledTasks } from "../src/builtin-plugins/bot-mode/botScheduleStore";
import { subscribeBotRuntime } from "../src/builtin-plugins/bot-mode/useBotRuntimeSync";
import { resolveTaskCompanionPresence } from "../src/builtin-plugins/bot-mode/live2d/botTaskChoreographer";
import { coreShellPlugin } from "../src/builtin-plugins/core-shell";
import { coreSidebarPlugin } from "../src/builtin-plugins/core-sidebar";
import { registerFrontendServices } from "../src/kernel/services";
import { BOT_VIEW_KEYS, loadLazyViews } from "./helpers/lazyViews";

function snapshot(overrides: Partial<BotFeatureAvailability> = {}): BotSnapshotResult {
  return { ...FALLBACK_BOT_SNAPSHOT, features: { ...featuresOf(FALLBACK_BOT_SNAPSHOT), ...overrides } };
}
function deferred<T>() {
  let resolve: (data: T) => void = () => {};
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}
const idea: BotIdeaItem = {
  id: "i", title: "多个步骤", icon: "doc", description: "测试", seedPrompt: "seed",
  capabilities: [
    { kind: "goal", title: "", subtitle: "" },
    { kind: "reminder", title: "", subtitle: "" },
    { kind: "space", title: "", subtitle: "" },
    { kind: "doc", title: "", subtitle: "" },
  ],
};
const methods = (call: (...args: unknown[]) => unknown) => ({ call }) as unknown as BotRpcClient;
const customTask = { id: "daily", name: "daily task", frequency: "daily" as const, enabled: true };

afterEach(async () => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  await refreshBotSnapshot(methods(async () => FALLBACK_BOT_SNAPSHOT));
  botUiStore.set(INITIAL_BOT_UI_STATE);
});

describe("Bot feature lifecycle", () => {
  it("only falls back to all-on for a legacy host with no features field", () => {
    expect(Object.values(featuresOf(FALLBACK_BOT_SNAPSHOT)).every(Boolean)).toBe(true);
    expect(featuresOf({ ...snapshot(), features: { goals: true } as BotFeatureAvailability }))
      .toEqual({ ...noFeatures, goals: true });
    expect(featuresOf({ ...snapshot(), features: null as unknown as BotFeatureAvailability })).toEqual(noFeatures);
  });

  it("mounts independently owned keyed views and recovers after an abdication and reactivation", async () => {
    const root = new Context();
    const registry = new SlotRegistry();
    await root.plugin(ClientSlotsService, registry);
    await registerFrontendServices(root, { shortcutTarget: null });
    const shell = await root.plugin(coreShellPlugin);
    await root.plugin(coreSidebarPlugin);
    const bot = await root.plugin(botModePlugin);
    await loadLazyViews(registry, BOT_VIEW_KEYS);
    root.navigationService.setShellMode("bot");
    const render = () => renderToStaticMarkup(<SlotRoot registry={registry} ctx={root} />);
    const slot = "bot.feature.views";
    const ids = () => registry.getEntries(slot).map(e => e.pluginId);
    try {
      botDataStore.set(snapshot());
      expect(ids()).toEqual(expect.arrayContaining([
        "bot-patrol", "schedule", "bot-feed", "bot-ideas", "bot-goals", "bot-spaces",
        "bot-files", "bot-soul", "memory", "bot-inbox", "bot-live-view",
      ]));
      patchBotUi({ activeView: "feed", splitChatOpen: true, composerDraft: "文本草稿" });
      expect(render()).toContain('data-testid="bot-feed-view"');
      const feed = registry.getEntries(slot).find(item => item.pluginId === "bot-feed");
      if (!feed) throw new Error("feed view missing");
      registry.abdication.abdicate({ slotKey: slot, pluginId: feed.pluginId, entryId: feed.id, error: new Error("render failure") });
      expect(render()).toContain("返回主聊");
      withdrawBotFeature("feed");
      expect(ids()).not.toContain("bot-feed");
      expect(ids()).toContain("bot-ideas");
      expect(botUiStore.get()).toMatchObject({ activeView: "chat", splitChatOpen: false, composerDraft: "文本草稿" });
      expect(render()).not.toContain('data-bot-nav="feed"');
      botDataStore.set(snapshot());
      patchBotUi({ activeView: "feed" });
      expect(render()).toContain('data-testid="bot-feed-view"');
      expect(ids().filter(id => id === "bot-feed")).toHaveLength(1);

      botDataStore.set(snapshot(noFeatures));
      const minimal = render();
      expect(ids()).toEqual(["bot-entry"]);
      expect(minimal).toContain('data-bot-nav="chat"');
      expect(minimal).not.toMatch(/data-bot-nav="(?:library|spaces|feed|ideas|goals)"/);
      expect(minimal).not.toContain('data-testid="bot-companion-new-scheduled"');
      expect(minimal).not.toContain("立即运行 Heartbeat");
      expect(minimal).not.toContain('data-companion-tab="inbox"');
      patchBotUi({ modal: "settings", settingsTab: "general" });
      expect(render()).not.toMatch(/立即巡检|后台轻巡检模型|巡检频率|管理预定任务|开启免打扰时段|添加盯守进程名/);
    } finally {
      await bot.dispose();
      await shell.dispose();
    }
    botDataStore.set(snapshot());
    expect(ids()).toEqual([]);
  });

  it("removes the inbox from the companion tabs without affecting connector configuration", () => {
    const initial = { ...snapshot(), inboxEnabled: true, inboxAddress: "local-test" };
    botDataStore.set(initial);
    patchBotUi({ rightTab: "inbox", modal: "settings", settingsTab: "channels" });
    withdrawBotFeature("inbox");
    expect(botUiStore.get()).toMatchObject({ rightTab: "activity", modal: "settings", settingsTab: "channels" });
    expect(botDataStore.get()).toMatchObject({ inboxItems: [], inboxAddress: "", inboxEnabled: false });
    expect(botDataStore.get().connectorConfigs).toBe(initial.connectorConfigs);
    expect(featuresOf(botDataStore.get())).toMatchObject({ liveView: true, patrol: true });
    patchBotUi({ rightTab: "inbox" });
    expect(botUiStore.get().rightTab).toBe("activity");
    botDataStore.set(initial);
    patchBotUi({ rightTab: "inbox" });
    expect(botUiStore.get().rightTab).toBe("inbox");
    expect(botDataStore.get().inboxAddress).toBe("local-test");
  });

  it("returns to browser settings after unloading a live-view modal", () => {
    botDataStore.set(snapshot());
    patchBotUi({ modal: "settings", settingsTab: "browser" });
    openBotLiveView("https://example.test/", { returnToCurrent: true });
    expect(botUiStore.get().modal).toBe("live-view");
    withdrawBotFeature("liveView");
    expect(botUiStore.get()).toMatchObject({
      modal: "settings", settingsTab: "browser", liveViewTargetUrl: null, returnModal: null,
    });
    openBotLiveView("https://stale.test/", { returnToCurrent: true });
    expect(botUiStore.get()).toMatchObject({ modal: "settings", liveViewTargetUrl: null });
  });

  it("cleans up stale modals and keeps spaces reachable independently of the file library", () => {
    botDataStore.set(snapshot());
    patchBotUi({ activeView: "library", libSection: "docs", modal: "search" });
    openBotFilePreview({ path: "report.md" }, { returnToCurrent: true });
    withdrawBotFeature("files");
    expect(botUiStore.get()).toMatchObject({ activeView: "library", libSection: "spaces", activeFilePreview: null, modal: "search" });
    openBotFilePreview({ path: "late.md" });
    expect(botUiStore.get().activeFilePreview).toBeNull();
    withdrawBotFeature("spaces");
    expect(botUiStore.get().activeView).toBe("chat");
    botDataStore.set(snapshot({ spaces: false }));
    expect(botUiStore.get().libSection).toBe("docs");
    patchBotUi({ activeView: "spaces" });
    expect(botUiStore.get().activeView).toBe("chat");
  });

  it("keeps the patrol timer independent of custom schedules, in both directions", () => {
    botDataStore.set(snapshot({ patrol: false }));
    syncBotScheduledTasks([customTask]);
    expect(botUiStore.get().scheduledTasks.map(t => t.id)).toEqual(["daily"]);
    openBotScheduledModal("daily");
    botDataStore.set(snapshot({ schedule: false }));
    expect(botUiStore.get().modal).toBeNull();
    syncBotScheduledTasks([customTask]);
    expect(botUiStore.get().scheduledTasks.map(t => t.id)).toEqual(["heartbeat"]);
    openBotScheduledModal("heartbeat");
    expect(botUiStore.get().modal).toBe("scheduled");
    withdrawBotFeature("patrol");
    expect(botUiStore.get().modal).toBeNull();
    openBotScheduledModal("create");
    expect(botUiStore.get().modal).toBeNull();
    expect(botUiStore.get().scheduledTasks).toEqual([]);
  });

  it("removes optional requests, hover actions and patrol state without suppressing connectors", async () => {
    const root = new Context();
    await root.plugin(ClientSlotsService, new SlotRegistry());
    await registerFrontendServices(root, { shortcutTarget: null });
    const calls: string[] = [];
    vi.spyOn(root.rpcService, "call").mockImplementation(async <T,>(method: string) => {
      calls.push(method);
      return (method === "bot.getSnapshot" ? snapshot(noFeatures) : {}) as T;
    });
    const controllers: ReturnType<typeof useBotController>[] = [];
    function Probe() { controllers.push(useBotController(root)); return null; }
    renderToStaticMarkup(<Probe />);
    await controllers[0].refresh();
    expect(calls).not.toContain("schedule.list");
    expect(calls).toContain("bot.connector.pluginCatalog");
    const task = resolveTaskCompanionPresence({
      snapshot: botDataStore.get(), ui: { ...INITIAL_BOT_UI_STATE, serverBusy: true, pendingActions: ["patrol-now"] },
      hoveredPreview: { id: "patrol", badgeLabelZh: "巡检", speechText: "巡检", action: "scan", expression: "patrol" },
    });
    expect(task.phase).not.toMatch(/hover-preview|patrol-running/);
    expect(task.quickActions.map(item => item.id)).not.toEqual(expect.arrayContaining(["run-patrol"]));
    expect(backgroundModelAvailable({ ...noFeatures, reflection: true })).toBe(true);
    expect(backgroundModelAvailable(noFeatures)).toBe(false);
  });

  it("blocks stale and cross-feature actions before issuing RPCs", async () => {
    const call = vi.fn(async () => ({}));
    const rpc = guardedBotRpc(methods(call));
    for (const key of ["goals", "spaces", "schedule", "files", "ideas"] as const) {
      const snap = { ...snapshot({ [key]: false }), ideaSections: [{ category: null, items: [idea] }] };
      botDataStore.set(snap);
      expect(ideaUnavailable(snap, idea)).toBeTruthy();
      await expect(rpc.call("bot.ideas.launch", { id: idea.id })).rejects.toThrow();
    }
    botDataStore.set(snapshot(noFeatures));
    await expect(rpc.call("bot.files.read", { path: "/inactive.md" })).rejects.toThrow();
    await expect(rpc.call("bot.inbox.enable", {})).rejects.toThrow();
    await expect(rpc.call("bot.liveView.snapshot", {})).rejects.toThrow();
    await expect(rpc.call("bot.computer.handoff", { action: "start" })).rejects.toThrow();
    await expect(rpc.call("bot.configure", { pacing: { quietHoursEnabled: true } })).rejects.toThrow();
    await expect(rpc.call("bot.configure", { processSensor: { enabled: true } })).rejects.toThrow();
    expect(call).not.toHaveBeenCalled();
    await rpc.call("bot.connector.pluginCatalog", {});
    await rpc.call("bot.configure", { workspaceDir: "demo" });
    await rpc.call("bot.computer.getSnapshot", {});
    await rpc.call("bot.computer.localPermission.set", { permission: "never" });
    await rpc.call("bot.computer.localSandbox.set", { sandboxMode: "sandboxed" });
    await rpc.call("bot.computer.boxAction", { action: "start" });
    await rpc.call("bot.computer.executionNode.test", {});
    expect(call).toHaveBeenCalledTimes(7);
  });

  it("does not replay old responses across unload, reload, or disconnect", async () => {
    botDataStore.set(snapshot());
    const wait = deferred<BotSnapshotResult>();
    const rpc = methods(() => wait.promise);
    const request = guardedBotRpc(rpc).call("bot.feed.generateEdition", { force: true });
    const oldRead = refreshBotSnapshot(rpc);
    withdrawBotFeature("feed");
    applyBotActionSnapshot(snapshot());
    expect(featuresOf(botDataStore.get()).feed).toBe(false);
    botDataStore.set(snapshot({ goals: false }));
    wait.resolve(snapshot());
    await expect(request).rejects.toThrow("状态已变化");
    expect(await oldRead).toBeNull();
    expect(featuresOf(botDataStore.get()).goals).toBe(false);
    const offline = methods(async () => { throw new Error("disconnected"); });
    await refreshBotSnapshot(offline);
    expect(featuresOf(botDataStore.get())).toEqual(noFeatures);
    await refreshBotSnapshot(methods(async () => snapshot({ patrol: false })));
    expect(featuresOf(botDataStore.get())).toMatchObject({ patrol: false, schedule: true });
  });

  it("releases pending uploads in parked side chats, retaining text and already staged files", async () => {
    botDataStore.set(snapshot());
    const attachment = { fileName: "draft.txt", path: "/draft.txt", size: 1, mimeType: "text/plain", kind: "text" as const };
    patchBotUi({ activeSessionId: "side" });
    patchBotUi({ composerDraft: "side text", composerAttachments: [attachment], stagingCount: 1 });
    patchBotUi({ activeSessionId: null });
    const blocked = deferred<never>();
    const call = guardedBotRpc(methods(() => blocked.promise)).call("bot.files.read", { path: attachment.path });
    withdrawBotFeature("files");
    await expect(call).rejects.toThrow("状态已变化");
    botDataStore.set(snapshot());
    patchBotUi({ activeSessionId: "side" });
    expect(botUiStore.get()).toMatchObject({
      composerDraft: "side text", stagingCount: 0, composerAttachments: [attachment],
    });
  });

  it("unsubscribes from task events immediately on unload and restores one listener on reconnect", () => {
    const handlers = new Map<string, (event: object) => void>();
    const rpc = {
      onNotification(key: string, fn: (event: object) => void) {
        if (handlers.has(key)) throw new Error("duplicate " + key);
        handlers.set(key, fn);
        return () => handlers.delete(key);
      },
    } as unknown as BotRpcClient;
    botDataStore.set(snapshot());
    const stop = subscribeBotRuntime(rpc, async () => {}, undefined);
    try {
      expect(handlers.has("schedule/run")).toBe(true);
      handlers.get("bot/updated")?.({ reason: "feature-unmounted", pluginId: "schedule" });
      expect(handlers.has("schedule/run")).toBe(false);
      expect(handlers.has("schedule/task")).toBe(false);
      botDataStore.set(snapshot());
      expect(handlers.has("schedule/task")).toBe(true);
      suspendBotFeatures();
      expect(handlers.has("schedule/task")).toBe(false);
    } finally {
      stop();
    }
    expect(handlers.size).toBe(0);
  });
});
