import { Context } from "@deepseek-ai/cordis";
import type { BotRpcClient } from "@qianji/client";
import { ClientSlotsService, SlotRegistry, SlotRoot } from "@qianji/client-slots";
import type { BotPluginConnectorCatalogItem, BotSnapshotResult, PluginInfo } from "@qianji/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { botModePlugin } from "../src/builtin-plugins/bot-mode";
import { accountDirectory } from "../src/builtin-plugins/bot-mode/botAccountDirectory";
import { availableAccounts } from "../src/builtin-plugins/bot-mode/botAccountConnectors";
import { getMergedConnectorCatalog, resolveConnectorState } from "../src/builtin-plugins/bot-mode/botConnectorCatalog";
import { availableConnectors, mountedConnectors } from "../src/builtin-plugins/bot-mode/botConnectorPlugins";
import { centerGroups, shownGroups } from "../src/builtin-plugins/bot-mode/botFeatureCenterModel";
import { guardedBotRpc, refreshBotConnectorCatalog, withdrawAccount } from "../src/builtin-plugins/bot-mode/botFeatureRpc";
import {
  applyBotActionSnapshot, botDataStore, botUiStore, FALLBACK_BOT_SNAPSHOT, INITIAL_BOT_UI_STATE, openBotConnector,
  openBotModal, patchBotUi,
} from "../src/builtin-plugins/bot-mode/botStore";
import { subscribeBotRuntime } from "../src/builtin-plugins/bot-mode/useBotRuntimeSync";
import { coreShellPlugin } from "../src/builtin-plugins/core-shell";
import { coreSettingsPlugin } from "../src/builtin-plugins/core-settings";
import { registerFrontendServices } from "../src/kernel/services";
import { BOT_VIEW_KEYS, loadLazyViews } from "./helpers/lazyViews";

const legacy = FALLBACK_BOT_SNAPSHOT;
const account = { authKind: "oauth" as const, connected: true, accountLabel: "user@example.invalid", policy: "read-only-auto" as const };
const data: BotSnapshotResult = {
  ...legacy, connectorPlugins: mountedConnectors(legacy),
  connectors: [...legacy.connectors, { id: "google_drive", name: "Drive", description: "", enabled: false }],
  connectorConfigs: {
    ...legacy.connectorConfigs,
    appPolicies: { gmail: account, github: account },
  },
};

const plugins = ["bot-google-workspace", "bot-github"].map((id): PluginInfo => ({
  id, tier: "builtin", enabled: true, name: id, status: "active", targets: ["bot"], scopes: { bot: true, agent: false },
  version: "1.0.0", watch: false, removable: false, hasHost: true, hasClient: false, canDisable: true, overridesBuiltin: false,
}));
const cards = ["gmail", "calendar", "google_drive", "github"].map((id): BotPluginConnectorCatalogItem => ({
  pluginId: id === "github" ? "bot-github" : "bot-google-workspace", pluginName: id,
  nativeOAuth: id === "github" ? "github" : "google", pluginBotEnabled: true, pluginEnabled: true, tools: [],
  connector: { id, name: id, category: "office", tagline: id },
}));

beforeEach(() => {
  botDataStore.set(data);
  patchBotUi({ pluginConnectors: cards });
});
afterEach(() => {
  botDataStore.set(legacy);
  botUiStore.set(INITIAL_BOT_UI_STATE);
});

describe("official Bot account providers", () => {
  it("opens each provider card from the feature center and shares connection truth with account details", () => {
    const groups = centerGroups(plugins, data, cards);
    const items = groups.flatMap(group => group.items);
    const google = items.find(item => item.id === "bot-google-workspace");
    expect(google?.status).toEqual({ label: "已授权 1/3", tone: "action" });
    expect(google?.actions).toEqual([
      { label: "gmail · 已授权", connector: "gmail" },
      { label: "calendar · 待授权", connector: "calendar" },
      { label: "google_drive · 待授权", connector: "google_drive" },
    ]);
    expect(shownGroups(groups, "google_drive", "attention").flatMap(group => group.items)).toEqual([google]);
    const github = items.find(item => item.id === "bot-github");
    expect(github?.status.label).toBe("已连接");
    expect(github?.actions).toEqual([{ label: "连接设置", connector: "github" }]);
    const stale = {
      ...data, connectorConfigs: { ...data.connectorConfigs, appPolicies: {},
        github: { enabled: true, hasToken: false, watchedRepos: ["a/b"], permission: "read-only" as const } },
    };
    const state = accountDirectory(stale, cards, []);
    expect(state.some(card => card.connected)).toBe(false);
    const failed = cards.map(card => card.nativeOAuth === "github" ? { ...card, runtimeError: "unavailable" } : card);
    expect(centerGroups(plugins, data, failed).flatMap(g => g.items).find(item => item.id === "bot-github")?.status.tone).toBe("error");
    expect(accountDirectory(data, cards.map(card => ({ ...card, pluginBotEnabled: false })), [])).toEqual([]);
  });

  it("keeps same-id external apps independent and never hands them the native account or OAuth form", () => {
    const entries = getMergedConnectorCatalog(cards.map(item => ({
      ...item, pluginId: "independent", nativeOAuth: undefined, connector: { ...item.connector, authMode: "plugin" as const },
    })), data);
    expect(entries).toHaveLength(4);
    for (const entry of entries) {
      expect(entry.authMode).toBe("plugin");
      const state = resolveConnectorState(entry, data, [], []);
      expect(state.connected).toBe(false);
      expect(state.accountLabel).toBeUndefined();
      expect(state.appPolicy).toBeUndefined();
    }
    expect(accountDirectory(legacy, [], []).map(item => item.entry.id)).toEqual(["github"]);
  });

  it("retires only the owning slot and credentials including when the catalog is slower than a toggle", async () => {
    const ctx = new Context();
    const registry = new SlotRegistry();
    await ctx.plugin(ClientSlotsService, registry);
    await registerFrontendServices(ctx, { shortcutTarget: null });
    const shell = await ctx.plugin(coreShellPlugin);
    const settingsFiber = await ctx.plugin(coreSettingsPlugin);
    const bot = await ctx.plugin(botModePlugin);
    const owners = () => registry.getEntries("bot.connector.sections").map(entry => entry.pluginId);
    const render = () => renderToStaticMarkup(<SlotRoot ctx={ctx} registry={registry} />);
    try {
      await loadLazyViews(registry, BOT_VIEW_KEYS);
      ctx.navigationService.setShellMode("bot", { persist: false });
      expect(owners()).toEqual(expect.arrayContaining(["bot-google-workspace", "bot-github", "bot-email", "bot-ics-calendar"]));
      openBotConnector("calendar", "features");
      expect(render()).toContain("edit-google-oauth-creds-btn");
      withdrawAccount("github");
      expect(owners()).not.toContain("bot-github");
      expect(render()).toContain("connector-detail-calendar");
      withdrawAccount("google");
      expect(botUiStore.get()).toMatchObject({ settingsTab: "features", activeConnectorId: null, connectorOriginTab: null });
      expect(owners()).not.toContain("bot-google-workspace");
      openBotModal("settings", "vault");
      expect(render()).not.toMatch(/github-oauth-config-card|Google OAuth/);
      openBotModal("settings", "channels");
      expect(render()).toContain("外部邮箱 · IMAP");
      expect(render()).not.toMatch(/GitHub 仓库动态|Gmail · Google OAuth/);
      botDataStore.set(data);
      patchBotUi({ pluginConnectors: cards });
      openBotConnector("github", "features");
      const result = render();
      expect(result).toContain("edit-github-oauth-creds-btn");
      expect(result).toContain("sync-connector-now-btn");
      expect(result).not.toContain("插件参数配置");
    } finally {
      await bot.dispose();
      await settingsFiber.dispose();
      await shell.dispose();
    }
  });

  it("clears linked apps from every draft without losing chat text, independent sources or custom MCP", () => {
    patchBotUi({ composerDraft: "main", composerApps: ["gmail", "github", "other"] });
    patchBotUi({ activeSessionId: "side", composerDraft: "side", composerApps: ["calendar", "github"] });
    const server = { name: "MCP", transport: "http" as const, connected: true, toolCount: 1, resources: false, prompts: false };
    patchBotUi({ mcpStatus: ["preset-mcp-gmail", "custom", "preset-mcp-github"].map(id => ({ ...server, id })) });
    withdrawAccount("google");
    expect(botUiStore.get().mcpStatus.map(item => item.id)).toEqual(["custom", "preset-mcp-github"]);
    expect(botUiStore.get()).toMatchObject({ composerDraft: "side", composerApps: ["github"] });
    expect(botUiStore.get().savedDrafts.get(null)).toMatchObject({ composerDraft: "main", composerApps: ["github", "other"] });
    expect(availableConnectors(botDataStore.get())).toMatchObject({ email: true, calendar: true });
    applyBotActionSnapshot(data);
    expect(availableAccounts(botDataStore.get())).toEqual({ google: false, github: true });
    botDataStore.set(data);
    expect(botUiStore.get().composerApps).toEqual(["github"]);
  });

  it("cancels old OAuth, polling, settings writes and stale directory responses even after a quick reactivation", async () => {
    let finish = (_value: unknown) => {};
    const deferred = new Promise(resolve => { finish = resolve; });
    const call = vi.fn(() => deferred);
    const rpc = guardedBotRpc({ call } as unknown as BotRpcClient);
    const callbacks = new Map<string, (payload: unknown) => void>();
    const off = subscribeBotRuntime({
      ...rpc,
      onNotification: (id: string, listener: (data: unknown) => void) => {
        callbacks.set(id, listener);
        return () => { callbacks.delete(id); };
      },
    } as unknown as BotRpcClient, async () => {}, undefined);
    try {
      const pending = [
        rpc.call("bot.connector.githubDeviceFlowPoll", { flowId: "test" }),
        rpc.call("bot.connector.githubOAuthConfigSave", { clientId: "local" }),
        rpc.call("bot.connector.googleOAuthConnect", { connectorId: "gmail" }),
        rpc.call("bot.connector.test", { kind: "calendar", provider: "google" }),
        rpc.call("bot.mcp.remove", { serverId: "preset-mcp-github" }),
      ];
      const refresh = refreshBotConnectorCatalog(rpc);
      const other = rpc.call("bot.connector.calendar.test", {});
      callbacks.get("bot/updated")?.({ reason: "connector-unmounted", pluginId: "bot-github" });
      callbacks.get("bot/updated")?.({ reason: "connector-unmounted", pluginId: "bot-google-workspace" });
      await Promise.all(pending.map(result => expect(result).rejects.toThrow("已变化")));
      await expect(rpc.call("bot.connector.githubOAuthStatus", {})).rejects.toThrow("已停用");
      expect(call).toHaveBeenCalledTimes(7);
      botDataStore.set(data);
      finish({ items: cards });
      await refresh;
      expect(botUiStore.get().pluginConnectors).toEqual([]);
      await expect(other).resolves.toEqual({ items: cards });
    } finally {
      off();
    }
  });
});
