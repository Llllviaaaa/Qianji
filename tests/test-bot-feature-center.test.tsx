import type { BotRpcClient } from "@qianji/client";
import {
  BOT_CONNECTOR_PLUGIN_IDS, BOT_FEATURE_IDS, type BotSnapshotResult, type PluginInfo, type PluginSwitchPlan,
} from "@qianji/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FeatureCenterView } from "../src/builtin-plugins/bot-mode/BotFeatureCenter";
import {
  centerGroups, requestedChanges, shownGroups,
} from "../src/builtin-plugins/bot-mode/botFeatureCenterModel";
import { BotFeatureCenterSession } from "../src/builtin-plugins/bot-mode/botFeatureCenterSession";
import { featuresOf } from "../src/builtin-plugins/bot-mode/botFeatures";
import { mountedConnectors } from "../src/builtin-plugins/bot-mode/botConnectorPlugins";
import {
  guardedBotRpc, readFeatureCenterSnapshot, refreshBotSnapshot, suspendBotFeatures,
} from "../src/builtin-plugins/bot-mode/botFeatureRpc";
import { botDataStore, botUiStore, FALLBACK_BOT_SNAPSHOT, INITIAL_BOT_UI_STATE } from "../src/builtin-plugins/bot-mode/botStore";

const data = FALLBACK_BOT_SNAPSHOT;
const flags = featuresOf(data);
const all = [...Object.values(BOT_FEATURE_IDS), ...Object.values(BOT_CONNECTOR_PLUGIN_IDS), "bot-google-workspace", "bot-github"];
const snapshot: BotSnapshotResult = {
  ...data, features: flags, connectorPlugins: mountedConnectors(data),
  connectors: [...data.connectors, { id: "google_drive", name: "Google", description: "", enabled: false }],
};

function plugin(id: string, enabled = true, patch: Partial<PluginInfo> = {}): PluginInfo {
  return {
    id, name: id, version: "1.0.0", enabled, scopes: { bot: enabled, agent: false }, targets: ["bot"],
    status: enabled ? "active" : "disabled", tier: "builtin", watch: false, removable: false,
    hasHost: true, hasClient: false, canDisable: true, overridesBuiltin: false, ...patch,
  };
}

const change = { id: "bot-patrol", enabled: false };
const plan: PluginSwitchPlan = {
  key: "once", mode: "bot", blockers: [], warnings: ["巡检暂停后请手动检查"],
  steps: [{ ...change, name: "主动巡检", version: "1", tier: "builtin", automatic: false, reason: "已选择停用" }],
  impacts: [{ id: "bot-process-sensor", name: "进程感知", reason: "保留已有设置" }],
};

function fakeHost() {
  let status = true;
  let changed = () => {};
  let connected = () => {};
  const support = {
    plan, plugins: [plugin("bot-patrol")], snapshot, failApply: false, failPlan: false,
    mismatched: false, failRead: false,
  };
  const call = vi.fn(async (method: string, input: unknown) => {
    if (method === "plugin.list") return { plugins: support.plugins };
    if (method === "bot.getSnapshot") {
      if (support.failRead) throw new Error("offline");
      return support.snapshot;
    }
    if (method === "plugin.planSwitch") {
      if (support.failPlan) throw new Error("method missing");
      return support.plan;
    }
    if (method === "plugin.applySwitch") {
      expect(input).toEqual({ key: support.plan.key, mode: "bot", changes: [change] });
      support.plugins = [plugin("bot-patrol", false)];
      if (!support.mismatched) support.snapshot = { ...snapshot, features: { ...flags, patrol: false } };
      changed();
      if (support.failApply) throw new Error("connection dropped");
      return { plugins: support.plugins };
    }
    throw new Error("Unexpected " + method);
  });
  const rpc = {
    call, getSnapshot: () => ({ connected: status }),
    onNotification: (event: string, callback: () => void) => {
      expect(event).toBe("plugin/changed");
      changed = callback;
      return () => { changed = () => {}; };
    },
    subscribe: (callback: () => void) => {
      connected = callback;
      return () => { connected = () => {}; };
    },
  } as unknown as BotRpcClient;
  const session = new BotFeatureCenterSession(rpc);
  const actions = () => call.mock.calls.filter(([method]) => method === "plugin.applySwitch");
  const render = () => {
    const state = session.get();
    const groups = centerGroups(state.plugins, botDataStore.get(), []);
    return renderToStaticMarkup(<FeatureCenterView session={session} state={state} groups={groups} />);
  };
  return {
    session, support, call, rpc, actions, render, changed: () => changed(),
    connect(next: boolean) { status = next; connected(); },
  };
}

afterEach(async () => {
  await refreshBotSnapshot({ call: async () => data } as unknown as BotRpcClient);
  botUiStore.set(INITIAL_BOT_UI_STATE);
});

describe("Bot feature center", () => {
  it("keeps active third-party plugins distinct from confirmed account connections", () => {
    const item = { pluginId: "journal", pluginName: "日志", pluginEnabled: true, pluginBotEnabled: true, tools: [],
      connector: { id: "notes", name: "日志", tagline: "记录" }, runtimeConnected: true };
    const connected: BotSnapshotResult = { ...snapshot, connectorConfigs: { ...snapshot.connectorConfigs,
      appPolicies: { notes: { connected: true, policy: "low-risk-auto" } } } };
    const status = (snap: BotSnapshotResult, runtimeError?: string) => centerGroups([plugin("journal")], snap,
      [{ ...item, runtimeError }]).find(group => group.id === "extensions")?.items[0]?.status.label;
    expect(status(snapshot)).toBe("待连接");
    expect(status(connected)).toBe("已连接");
    expect(status(connected, "changed account")).toBe("请检查连接");
  });

  it("groups each first-party function once, preserves optional external apps and does not include the shell", () => {
    const extension = plugin("personal", true, {
      name: "项目目录", tier: "user", connectors: [{ id: "docs", name: "文档", tagline: "资料", category: "office" }],
    });
    const groups = centerGroups([...all.map(id => plugin(id)), extension, plugin("bot-entry"), plugin("bot-mode")], snapshot, []);
    const ids = groups.flatMap(group => group.items.map(item => item.id));
    expect(ids.sort()).toEqual([...all, "personal"].sort());
    expect(shownGroups(groups, " iCs ", "all").flatMap(group => group.items.map(item => item.id))).toEqual(["bot-ics-calendar"]);
    expect(shownGroups(groups, "", "off")).toEqual([]);
    expect(shownGroups(groups, "", "attention").flatMap(g => g.items).some(i => i.id === "bot-email")).toBe(true);
    const tasks = groups.find(group => group.id === "tasks")?.items ?? [];
    expect(requestedChanges(tasks, false)).toEqual(["bot-goals", "schedule", "bot-spaces"].map(id => ({ id, enabled: false })));
  });

  it("distinguishes configured, registered, blocked and paused states, without leaking credentials", () => {
    const snap = {
      ...snapshot, features: { ...flags, patrol: false, files: false },
      connectorConfigs: { ...snapshot.connectorConfigs, email: { ...snapshot.connectorConfigs.email, emailAddress: "private@example.invalid" } },
    };
    const plugins = [
      plugin("bot-patrol", false),
      plugin("bot-process-sensor", true, { dependencies: [{ id: "bot-patrol", required: true, reason: "需要主动巡检" }] }),
      plugin("bot-files"), plugin("bot-email"), plugin("bot-inbox", true, { status: "errored" }),
      plugin("schedule", true, { canDisable: false }), plugin("bot-goals", false, { status: "untrusted" }),
    ];
    const groups = centerGroups(plugins, snap, []);
    const rows = groups.flatMap(g => g.items);
    expect(rows.find(i => i.id === "bot-process-sensor")).toMatchObject({
      enabled: true, restoreDependencies: true, status: { label: "需要主动巡检" }, actions: [],
    });
    expect(rows.find(i => i.id === "bot-files")).toMatchObject({ enabled: true, running: false, actions: [] });
    expect(rows.find(i => i.id === "bot-inbox")?.status.label).toBe("加载失败");
    expect(rows.find(i => i.id === "bot-google-workspace")?.status.label).toBe("当前版本不提供");
    expect(requestedChanges(rows, false).map(c => c.id)).not.toContain("schedule");
    expect(requestedChanges(rows, true).map(c => c.id)).not.toContain("bot-goals");
    const state = { phase: "ready" as const, plugins };
    const html = renderToStaticMarkup(<FeatureCenterView state={state} groups={groups} session={fakeHost().session} />);
    expect(html).toContain("高级分身插件");
    expect(html).toContain("恢复依赖");
    expect(html).not.toContain("private@example.invalid");
  });

  it("shows impact before a mutation, allows cancellation, and sends the same receipt just once", async () => {
    const h = fakeHost();
    await h.session.refresh();
    await h.session.preview("停用主动巡检", [change]);
    expect(h.actions()).toEqual([]);
    const html = h.render();
    expect(html).toContain("保留已有设置");
    expect(html).toContain("巡检暂停后请手动检查");
    expect(html).toContain("确认更改");
    h.session.cancel();
    await h.session.confirm();
    expect(h.actions()).toEqual([]);
    await h.session.preview("停用主动巡检", [change]);
    await Promise.all([h.session.confirm(), h.session.confirm()]);
    expect(h.actions()).toEqual([["plugin.applySwitch", { key: "once", mode: "bot", changes: [change] }]]);
    expect(h.session.get().notice?.error).toBe(false);
    expect(featuresOf(botDataStore.get()).patrol).toBe(false);
  });

  it("refuses blocked or incompatible previews and never approximates them with separate toggles", async () => {
    const h = fakeHost();
    await h.session.refresh();
    h.support.plan = { ...plan, blockers: ["缺少服务"], steps: [{ ...plan.steps[0], automatic: true }] };
    await h.session.preview("依赖", [change]);
    expect(h.render()).toContain("按依赖调整");
    expect(h.render()).toContain("缺少服务");
    await h.session.confirm();
    h.session.cancel();
    h.support.failPlan = true;
    await h.session.preview("旧 Host", [change]);
    expect(h.render()).toContain("无法预览变更");
    expect(h.actions()).toEqual([]);
    expect(h.call.mock.calls.some(([name]) => name === "plugin.setScope")).toBe(false);
  });

  it("follows overlapping background refreshes without making another request or reporting an outage", async () => {
    const h = fakeHost();
    const background = guardedBotRpc(h.rpc);
    const read = h.session.refresh();
    const intermediate = refreshBotSnapshot(background);
    h.support.snapshot = { ...snapshot, features: { ...flags, patrol: false } };
    const latest = refreshBotSnapshot(background);
    await Promise.all([read, intermediate, latest]);
    expect(h.session.get().phase).toBe("ready");
    expect(featuresOf(botDataStore.get()).patrol).toBe(false);
    expect(h.call.mock.calls.filter(([method]) => method === "bot.getSnapshot")).toHaveLength(3);
  });

  it("never follows a read across a disconnection or a different Bot client", async () => {
    const h = fakeHost();
    const before = readFeatureCenterSnapshot(h.rpc);
    suspendBotFeatures();
    await refreshBotSnapshot(h.rpc);
    expect(await before).toBeNull();
    const current = readFeatureCenterSnapshot(h.rpc);
    await refreshBotSnapshot(fakeHost().rpc);
    expect(await current).toBeNull();
  });

  it("invalidates another window's preview and clears stale data on disconnect", async () => {
    const h = fakeHost();
    const stop = h.session.start();
    await vi.waitFor(() => expect(h.session.get().phase).toBe("ready"));
    await h.session.preview("停用主动巡检", [change]);
    h.changed();
    await h.session.confirm();
    await vi.waitFor(() => expect(h.session.get().phase).toBe("ready"));
    expect(h.session.get().notice?.text).toContain("其他位置");
    await h.session.preview("停用主动巡检", [change]);
    h.connect(false);
    expect(h.session.get()).toMatchObject({ phase: "offline", plugins: [] });
    h.connect(true);
    await vi.waitFor(() => expect(h.session.get().phase).toBe("ready"));
    await h.session.confirm();
    expect(h.actions()).toEqual([]);
    stop?.();
    h.changed();
    expect(h.session.get().phase).toBe("ready");
  });

  it.each(["failApply", "mismatched", "failRead"] as const)("does not claim success when the result is uncertain (%s)", async field => {
    const h = fakeHost();
    await h.session.refresh();
    await h.session.preview("停用主动巡检", [change]);
    h.support[field] = true;
    await h.session.confirm();
    expect(h.session.get().notice?.error).toBe(true);
    expect(h.session.get().phase).toBe(field === "failRead" ? "offline" : "ready");
    expect(h.actions()).toHaveLength(1);
  });
});
