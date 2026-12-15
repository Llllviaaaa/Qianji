import { Context } from "@deepseek-ai/cordis";
import type { BotRpcClient } from "@qianji/client";
import { ClientSlotsService, SlotRegistry, SlotRoot } from "@qianji/client-slots";
import {
  BOT_CONNECTOR_PLUGIN_IDS, type BotConnectorAvailability, type BotPluginConnectorCatalogItem, type BotSnapshotResult,
} from "@qianji/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { botModePlugin } from "../src/builtin-plugins/bot-mode";
import { BotConnectorDetailView } from "../src/builtin-plugins/bot-mode/BotConnectorDetailView";
import { availableConnectors, connectorKeys, inboxActionAvailable, mountedConnectors, noConnectors } from "../src/builtin-plugins/bot-mode/botConnectorPlugins";
import { getMergedConnectorCatalog, resolveConnectorState } from "../src/builtin-plugins/bot-mode/botConnectorCatalog";
import { directConnectorEntries } from "../src/builtin-plugins/bot-mode/botDirectConnectors";
import { guardedBotRpc, suspendBotFeatures, withdrawConnector } from "../src/builtin-plugins/bot-mode/botFeatureRpc";
import { featuresOf } from "../src/builtin-plugins/bot-mode/botFeatures";
import { resolveBotMailStatus } from "../src/builtin-plugins/bot-mode/botMailStatus";
import {
  applyBotActionSnapshot, botDataStore, botUiStore, FALLBACK_BOT_SNAPSHOT, INITIAL_BOT_UI_STATE, openBotConnector,
  openBotModal, patchBotUi, useBotController,
} from "../src/builtin-plugins/bot-mode/botStore";
import { coreShellPlugin } from "../src/builtin-plugins/core-shell";
import { coreSettingsPlugin } from "../src/builtin-plugins/core-settings";
import { registerFrontendServices } from "../src/kernel/services";
import { BOT_VIEW_KEYS, loadLazyViews } from "./helpers/lazyViews";

const legacy = FALLBACK_BOT_SNAPSHOT;
const flags = mountedConnectors(legacy);
const snapshot = (patch: Partial<BotConnectorAvailability> = {}): BotSnapshotResult => ({
  ...legacy, connectorPlugins: { ...flags, ...patch }, features: featuresOf(legacy),
});

afterEach(() => {
  vi.restoreAllMocks();
  botDataStore.set(legacy);
  botUiStore.set(INITIAL_BOT_UI_STATE);
});

describe("independent Bot connector plugins", () => {
  it("keeps old hosts compatible, treats a partial map as authoritative, and waits for patrol before sensing", () => {
    expect(connectorKeys).toHaveLength(9);
    expect(Object.values(flags).every(Boolean)).toBe(true);
    const partial = { ...legacy, connectorPlugins: { email: true } as BotConnectorAvailability };
    expect(mountedConnectors(partial)).toEqual({ ...noConnectors, email: true });
    expect(mountedConnectors({ ...legacy, connectorPlugins: null as unknown as BotConnectorAvailability })).toEqual(noConnectors);
    const off = { ...snapshot(), features: { ...featuresOf(legacy), patrol: false } };
    expect(mountedConnectors(off).processes).toBe(true);
    expect(availableConnectors(off).processes).toBe(false);
    expect(availableConnectors(off).meeting_notes).toBe(true);
    suspendBotFeatures();
    expect(availableConnectors(botDataStore.get())).toEqual(noConnectors);
  });

  it("mounts nine individually owned settings sections and retires only the active adapter", async () => {
    const ctx = new Context();
    const registry = new SlotRegistry();
    await ctx.plugin(ClientSlotsService, registry);
    await registerFrontendServices(ctx, { shortcutTarget: null });
    const shell = await ctx.plugin(coreShellPlugin);
    const settingsFiber = await ctx.plugin(coreSettingsPlugin);
    const bot = await ctx.plugin(botModePlugin);
    const slot = "bot.connector.sections";
    const owners = () => registry.getEntries(slot).map(entry => entry.pluginId);
    const render = () => renderToStaticMarkup(<SlotRoot ctx={ctx} registry={registry} />);
    try {
      await loadLazyViews(registry, BOT_VIEW_KEYS);
      ctx.navigationService.setShellMode("bot", { persist: false });
      botDataStore.set(snapshot());
      expect(owners().sort()).toEqual(Object.values(BOT_CONNECTOR_PLUGIN_IDS).sort());
      openBotModal("settings", "channels");
      expect(render()).toContain("外部邮箱 · IMAP");
      withdrawConnector("telegram");
      expect(render()).not.toContain("Telegram Bot");
      expect(render()).toContain("飞书机器人");
      expect(owners()).not.toContain("bot-telegram");
      openBotModal("settings", "vault");
      expect(render()).toContain("飞书 渠道密钥");
      expect(render()).not.toContain("Telegram 渠道密钥");
      openBotConnector("builtin:notion", "plugins");
      expect(render()).toContain("Notion 集成令牌");
      withdrawConnector("slack");
      expect(render()).toContain("Notion 集成令牌");
      withdrawConnector("notion");
      expect(botUiStore.get()).toMatchObject({ activeConnectorId: null, settingsTab: "plugins", connectorOriginTab: null });
      patchBotUi({ activeConnectorId: "builtin:notion" });
      expect(botUiStore.get().activeConnectorId).toBeNull();
      botDataStore.set(snapshot(noConnectors));
      expect(owners()).toHaveLength(0);
      openBotModal("settings", "connectors");
      expect(render()).not.toContain("本地日历 (ICS)");
      expect(render()).toContain("添加自定义 MCP");
      botDataStore.set(snapshot());
      expect(owners()).toHaveLength(9);
      expect(render()).toContain("本地日历 (ICS)");
      expect(render()).not.toContain('data-testid="bot-direct-notion"');
    } finally {
      await bot.dispose();
      await settingsFiber.dispose();
      await shell.dispose();
    }
    botDataStore.set(snapshot());
    expect(owners()).toHaveLength(0);
  });

  it("does not route stale IMAP, ICS or process requests to an active sibling", async () => {
    const call = vi.fn(async () => ({}));
    const rpc = guardedBotRpc({ call } as unknown as BotRpcClient);
    botDataStore.set(snapshot(noConnectors));
    for (const key of connectorKeys) await expect(rpc.call(`bot.connector.${key}.test` as const, {})).rejects.toThrow();
    await expect(rpc.call("bot.configure", { processSensor: { enabled: true } })).rejects.toThrow();
    await expect(rpc.call("bot.configure", { meetingsIm: { telegramChatId: "a" } })).rejects.toThrow();
    await expect(rpc.call("bot.configure", { meetingsIm: { permission: "ask-write" } })).rejects.toThrow();
    await expect(rpc.call("bot.connector.toggle", { id: "custom-webhook" })).rejects.toThrow();
    expect(call).not.toHaveBeenCalled();
    botDataStore.set(snapshot({ telegram: false }));
    await rpc.call("bot.configure", { meetingsIm: { feishuEnabled: true } });
    await rpc.call("bot.connector.meeting_notes.test", {});
    await rpc.call("bot.connector.pluginCatalog", {});
    await rpc.call("bot.configure", { appPolicies: { telegram: { policy: "always-ask" } } });
    expect(call).toHaveBeenCalledTimes(4);
    await expect(rpc.call("bot.configure", { meetingsIm: { feishuEnabled: true, telegramEnabled: true } })).rejects.toThrow();
    botDataStore.set({ ...snapshot(), features: { ...featuresOf(legacy), patrol: false } });
    await expect(rpc.call("bot.connector.processes.test", {})).rejects.toThrow();
    await expect(rpc.call("bot.configure", { processSensor: { enabled: true } })).rejects.toThrow();
    expect(call).toHaveBeenCalledTimes(4);
  });

  it("rejects a late response through an off-on cycle and ignores an older mutation snapshot", async () => {
    botDataStore.set(snapshot());
    const waiting = guardedBotRpc({ call: () => new Promise(() => {}) } as unknown as BotRpcClient);
    const result = waiting.call("bot.connector.email.test", {});
    withdrawConnector("email");
    applyBotActionSnapshot(snapshot());
    expect(mountedConnectors(botDataStore.get()).email).toBe(false);
    botDataStore.set(snapshot());
    await expect(result).rejects.toThrow("状态已变化");
  });

  it("binds diagnostics to the selected account, with no IMAP or ICS fallback for explicit Google", async () => {
    const ctx = new Context();
    await ctx.plugin(ClientSlotsService, new SlotRegistry());
    await registerFrontendServices(ctx, { shortcutTarget: null });
    const calls: Array<[string, unknown]> = [];
    vi.spyOn(ctx.rpcService, "call").mockImplementation(async <T,>(method: string, params?: Record<string, unknown>) => {
      calls.push([method, params]);
      return { ok: true, snapshot: botDataStore.get() } as T;
    });
    vi.spyOn(ctx.navigationService, "showToast").mockImplementation(() => {});
    const controllers: ReturnType<typeof useBotController>[] = [];
    function Probe() { controllers.push(useBotController(ctx)); return null; }
    renderToStaticMarkup(<Probe />);
    const ctrl = controllers[0];
    botDataStore.set(legacy);
    await ctrl.testConnector("email", "account");
    await ctrl.testConnector("calendar");
    botDataStore.set({
      ...snapshot(),
      connectors: [...legacy.connectors, { id: "google_drive", name: "Drive", description: "", enabled: false }],
      connectorConfigs: {
        ...legacy.connectorConfigs,
        email: { ...legacy.connectorConfigs.email, enabled: true },
        calendar: { ...legacy.connectorConfigs.calendar, enabled: true },
      },
    });
    await ctrl.testConnector("email");
    await ctrl.testConnector("calendar");
    await ctrl.testConnector("email", "account");
    withdrawConnector("calendar");
    withdrawConnector("email");
    await ctrl.testConnector("email", "account");
    await ctrl.testConnector("calendar", "account");
    await ctrl.testConnector("email");
    botDataStore.set(snapshot());
    expect(await ctrl.testConnector("email", "account")).toBeNull();
    expect(calls).toEqual([
      ["bot.connector.test", { kind: "email" }], ["bot.connector.test", { kind: "calendar" }],
      ["bot.connector.email.test", {}], ["bot.connector.calendar.test", {}],
      ["bot.connector.test", { kind: "email", provider: "google" }],
      ["bot.connector.test", { kind: "email", provider: "google" }],
      ["bot.connector.test", { kind: "calendar", provider: "google" }],
    ]);
  });

  it("keeps Google and independent MCP entries separate from same-name native adapters", () => {
    const cfg = legacy.connectorConfigs;
    const item = (id: string): BotPluginConnectorCatalogItem => ({
      pluginId: "third-party", pluginName: "独立应用", pluginEnabled: true, pluginBotEnabled: true, tools: [],
      connector: { id, name: id, tagline: id, category: "office", authMode: "mcp-direct", mcpUrl: "https://example.invalid" },
    });
    const google = ["gmail", "calendar"].map(id => ({ ...item(id), nativeOAuth: "google" as const }));
    const external = [item("notion"), item("slack")];
    const account = { connected: true, authKind: "oauth" as const, policy: "low-risk-auto" as const, accountLabel: "OAuth" };
    const both: BotSnapshotResult = {
      ...snapshot(),
      connectors: [...legacy.connectors, { id: "google_drive", name: "Drive", description: "", enabled: false }],
      connectorConfigs: {
        ...cfg, email: { ...cfg.email, enabled: true, emailAddress: "imap@example.invalid", imapHost: "example.invalid" },
        notion: { enabled: true, hasToken: true, parentPageId: "", permission: "read-only" },
        slack: { enabled: true, hasWebhookUrl: true, channelLabel: "internal", permission: "ask-write" },
        appPolicies: { gmail: account, calendar: account },
      },
    };
    const off = { ...both, connectorPlugins: noConnectors };
    expect(resolveBotMailStatus(both, []).method).toContain("IMAP");
    expect(resolveBotMailStatus(off, [])).toMatchObject({ address: "OAuth", method: "Google OAuth 自动同步" });
    expect(directConnectorEntries(off)).toHaveLength(0);
    for (const snap of [both, off]) {
      const entries = getMergedConnectorCatalog([...google, ...external], snap);
      const active = entries.filter(entry => resolveConnectorState(entry, snap, [], []).connected).map(entry => entry.id);
      expect(active).toEqual(["gmail", "calendar"]);
      expect(entries.map(entry => entry.id)).toEqual(expect.arrayContaining(["notion", "slack"]));
    }
    const message = { id: "imap-row", sender: "A", subject: "topic", preview: "preview", timeLabel: "", unread: false, createdAt: 0 };
    expect(inboxActionAvailable(off, message)).toBe(false);
    expect(inboxActionAvailable(off, { ...message, id: "mail-gmail-prefix@example.invalid" })).toBe(false);
    expect(inboxActionAvailable(off, { ...message, id: "mail-gmail-oauth:1" })).toBe(true);
    expect(inboxActionAvailable(off, { ...message, id: "mail-gmail-mcp:1" })).toBe(true);
    expect(inboxActionAvailable(off, { ...message, source: "telegram" })).toBe(false);
    expect(inboxActionAvailable(both, { ...message, source: "telegram" })).toBe(true);
  });

  it("offers explicit Google sync only for authorized Gmail and Calendar on modern hosts, even alongside IMAP and ICS", async () => {
    const ctx = new Context();
    await ctx.plugin(ClientSlotsService, new SlotRegistry());
    await registerFrontendServices(ctx, { shortcutTarget: null });
    const cfg = legacy.connectorConfigs;
    const account = { connected: true, authKind: "oauth" as const, policy: "read-only-auto" as const };
    const both: BotSnapshotResult = {
      ...snapshot(),
      connectors: [...legacy.connectors, { id: "google_drive", name: "Drive", description: "", enabled: true }],
      connectorConfigs: {
        ...cfg, email: { ...cfg.email, enabled: true, emailAddress: "imap@example.invalid", imapHost: "example.invalid" },
        calendar: { ...cfg.calendar, enabled: true, localIcsPath: "local.ics" },
        appPolicies: { gmail: account, calendar: account, google_drive: account },
      },
    };
    function render(id: string) {
      const google: BotPluginConnectorCatalogItem = {
        pluginId: "bot-google-workspace", pluginName: "Google", nativeOAuth: "google", tools: [],
        pluginEnabled: true, pluginBotEnabled: true, connector: { id, name: id, category: "office", tagline: id },
      };
      const entry = getMergedConnectorCatalog([google], botDataStore.get()).find(c => c.id === id);
      return renderToStaticMarkup(<BotConnectorDetailView ctx={ctx} connectorId={id} pluginEntry={entry}
        mcpStatus={[]} onBack={() => {}} />);
    }
    for (const connectorPlugins of [flags, noConnectors]) {
      botDataStore.set({ ...both, connectorPlugins });
      expect(render("gmail")).toContain("同步 Gmail");
      expect(render("calendar")).toContain("同步 Google 日历");
      expect(render("google_drive")).not.toContain("sync-connector-now-btn");
    }
    botDataStore.set({ ...both, connectorPlugins: undefined });
    expect(render("gmail")).not.toContain("sync-connector-now-btn");
    botDataStore.set({ ...both, connectorConfigs: { ...both.connectorConfigs, appPolicies: {} } });
    expect(render("calendar")).not.toContain("sync-connector-now-btn");
    expect(render("gmail")).not.toContain("sync-connector-now-btn");
  });
});
