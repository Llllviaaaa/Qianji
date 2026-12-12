/**
 * Connection, OAuth 2.1, Google Workspace MCP, GitHub CLI, and permission mutation
 * controller hook for `BotConnectorDetailView` (`useBotConnectorActions.ts`).
 */
import { useState } from "react";
import type { Context } from "@deepseek-ai/cordis";
import { useBotRpcService, useFrontendService } from "@qianji/client";
import type {
  BotActionPermissionLevel,
  BotConnectorPermission,
  BotConnectorPolicyTier,
  McpServerConfig,
} from "@qianji/protocol";
import type { ConnectorCatalogEntry, ResolvedConnectorState } from "./botConnectorCatalog";
import { useBotAccountActions } from "./useBotAccountActions";
import { useFeatureRpc } from "./botFeatureRpc";
import { reconnectBotMcp } from "./botMcpConnection";
import { useBotMutation } from "./botMutation";
import { applyBotActionSnapshot } from "./botUiAtoms";
import { useBotController } from "./botStore";

const nowMs = (): number => Date.now();

export function useBotConnectorActions({
  entry,
  state,
  ctx,
  onPluginMutated,
}: {
  readonly entry: ConnectorCatalogEntry | undefined;
  readonly state: ResolvedConnectorState | undefined;
  readonly ctx?: Context;
  readonly onPluginMutated?: () => void;
}) {
  const ctrl = useBotController(ctx);
  const rpcService = useFeatureRpc(useBotRpcService(ctx));
  const navigationService = useFrontendService("navigationService", ctx);

  const mutate = useBotMutation(navigationService);
  const [oauthBusy, setOauthBusy] = useState(false);
  const [pluginConfigOpen, setPluginConfigOpen] = useState(false);
  const [pluginConfigHint, setPluginConfigHint] = useState<string | undefined>(undefined);

  const saveMcpServerConfig = async (serverConfig: McpServerConfig, current: () => boolean = () => true) => {
    if (!current()) return false;
    const saved = await mutate("保存 MCP", () => rpcService?.call("bot.mcp.save", {
      server: serverConfig,
    }), (r) => !!r.snapshot);
    if (!saved || !rpcService || !current()) return false;
    applyBotActionSnapshot(saved.snapshot);
    const connected = await reconnectBotMcp(rpcService, serverConfig.id);
    if (!current()) return false;
    await ctrl.refresh();
    if (!current()) return false;
    if (!connected) navigationService?.showToast("MCP 配置已保存，未能连接，请检查服务后重试", "warning");
    return connected;
  };

  const removeMcpServerConfig = async (serverId: string, current: () => boolean = () => true) => {
    if (!current()) return false;
    const removed = await mutate("移除 MCP", () => rpcService?.call("bot.mcp.remove", { serverId }), (r) => !!r.snapshot);
    if (!current()) return false;
    if (removed) applyBotActionSnapshot(removed.snapshot);
    return !!removed;
  };

  const account = useBotAccountActions(ctx, entry, saveMcpServerConfig, removeMcpServerConfig, ctrl.refresh);

  const connectOneClick = async (forceInteractive = false) => {
    if (!entry) return;
    if (entry.authMode === "google-oauth") return account.connectGoogle(forceInteractive);
    if (entry.authMode === "github-mcp") return account.connectGitHub(forceInteractive);

    if (entry.authMode === "mcp-oauth" && entry.mcpPreset) {
      if (!rpcService) return;
      setOauthBusy(true);
      try {
        const res = await rpcService.call("bot.connector.oauth", {
          connectorId: entry.id,
          serverId: entry.mcpPreset.serverId,
          name: entry.name,
          mcpUrl: entry.mcpPreset.url,
          trustedReadOnly: entry.mcpPreset.trustedReadOnly,
        });
        if (!await saveMcpServerConfig(res.serverConfig)) return;
        navigationService?.showToast(`已完成官方 OAuth 2.1 授权并连接 ${entry.name}`, "info");
      } catch (err) {
        navigationService?.showToast(err instanceof Error ? err.message : "OAuth 授权未完成", "warning");
      } finally {
        setOauthBusy(false);
      }
      return;
    }

    if (entry.authMode === "mcp-direct" && entry.mcpPreset) {
      if (!await saveMcpServerConfig({
        id: entry.mcpPreset.serverId,
        name: entry.mcpPreset.name,
        enabled: true,
        transport: "http",
        command: "",
        args: [],
        cwd: "",
        env: {},
        inheritEnvironment: true,
        url: entry.mcpPreset.url,
        headers: {},
        trustedReadOnly: entry.mcpPreset.trustedReadOnly,
      })) return;
      if (!await ctrl.configureBot({
        appPolicies: {
          [entry.id]: {
            connected: true,
            authKind: "mcp",
            accountLabel: entry.mcpPreset.url,
            connectedAt: nowMs(),
            policy: entry.mcpPreset.trustedReadOnly ? "read-only-auto" : "low-risk-auto",
          },
        },
      })) return;
      navigationService?.showToast(`已连接 ${entry.name}`, "info");
      return;
    }

    if ((entry.authMode === "plugin" || entry.authMode === "browser") && entry.pluginItem) {
      if (!rpcService) return;
      setOauthBusy(true);
      try {
        const res = await rpcService.call(
          "bot.connector.pluginConnect",
          {
            pluginId: entry.pluginItem.pluginId,
            connectorId: entry.id,
            forceInteractive,
          },
        );
        onPluginMutated?.();
        if (res.status === "needs_config") {
          setPluginConfigHint(res.message || "请完成插件所需参数后继续连接");
          setPluginConfigOpen(true);
        } else {
          navigationService?.showToast(`已连接插件连接器「${entry.name}」`, "info");
        }
      } catch (err) {
        navigationService?.showToast(err instanceof Error ? err.message : "插件连接失败", "warning");
      } finally {
        setOauthBusy(false);
      }
      return;
    }

    navigationService?.showToast("连接器未提供完整的授权配置", "warning");
  };

  const handleDisconnect = async () => {
    if (!entry) return;
    if (entry.authMode === "google-oauth" || entry.authMode === "github-mcp") return account.disconnectAccount();
    if ((entry.authMode === "plugin" || entry.authMode === "browser") && entry.pluginItem) {
      if (!await mutate("断开插件", () => rpcService?.call("bot.connector.pluginDisconnect", { connectorId: entry.id }), (r) => r.ok)) return;
      onPluginMutated?.();
      navigationService?.showToast(`已断开「${entry.name}」`, "info");
      return;
    }
    if (entry.mcpPreset) {
      const serverId = entry.mcpPreset.serverId;
      if (!await mutate("断开授权", () => rpcService?.call("bot.connector.oauthDisconnect", {
        serverId, connectorId: entry.id,
      }), (r) => r.ok)) return;
      if (!await removeMcpServerConfig(serverId)) return;
    }
    if (!await ctrl.configureBot({ appPolicies: { [entry.id]: null } })) return;
    navigationService?.showToast(`已断开「${entry.name}」`, "info");
  };

  const updatePolicyTier = async (tier: BotConnectorPolicyTier) => {
    if (!entry) return;
    const legacyPerm: BotConnectorPermission = tier === "strict-read-only" ? "read-only" : "ask-write";
    await ctrl.configureBot({
      appPolicies: { [entry.id]: { policy: tier, connected: true } },
      ...(entry.authMode === "github-mcp" ? { github: { permission: legacyPerm } } : {}),
    });
  };

  const updateActionPerm = async (capId: string, level: BotActionPermissionLevel) => {
    if (!entry || !state) return;
    await ctrl.configureBot({
      appPolicies: { [entry.id]: { policy: state.policyTier, actionPermissions: { [capId]: level } } },
    });
  };

  return {
    ...account,
    oauthBusy: oauthBusy || account.accountBusy,
    pluginConfigOpen,
    setPluginConfigOpen,
    pluginConfigHint,
    setPluginConfigHint,
    connectOneClick,
    handleDisconnect,
    updatePolicyTier,
    updateActionPerm,
  };
}
