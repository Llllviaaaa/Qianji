/**
 * Connection, OAuth 2.1, Google Workspace MCP, GitHub CLI, and permission mutation
 * controller hook for `BotConnectorDetailView` (`useBotConnectorActions.ts`).
 */
import { useRef, useState } from "react";
import type { Context } from "@deepseek-ai/cordis";
import { useBotRpcService, useFrontendService } from "@qianji/client";
import type {
  BotActionPermissionLevel,
  BotConnectorPermission,
  BotConnectorPolicyTier,
  BotSnapshotResult,
  McpServerConfig,
} from "@qianji/protocol";
import type { ConnectorCatalogEntry, ResolvedConnectorState } from "./botConnectorCatalog";
import type { ConnectorModalKind } from "./BotConnectorModals";
import type { GitHubDeviceFlowStartResult } from "@qianji/protocol";
import { botDataStore, useBotController } from "./botStore";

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
  const rpcService = useBotRpcService(ctx);
  const workspaceService = useFrontendService("workspaceService", ctx);
  const navigationService = useFrontendService("navigationService", ctx);

  const [oauthBusy, setOauthBusy] = useState(false);
  const [githubModalOpen, setGithubModalOpen] = useState(false);
  const [githubDeviceFlow, setGithubDeviceFlow] = useState<GitHubDeviceFlowStartResult | null>(null);
  const [pluginConfigOpen, setPluginConfigOpen] = useState(false);
  const [pluginConfigHint, setPluginConfigHint] = useState<string | undefined>(undefined);
  const [modalKind, setModalKind] = useState<ConnectorModalKind>(null);
  const deviceFlowSessionRef = useRef(0);

  const saveMcpServerConfig = async (serverConfig: McpServerConfig) => {
    if (!rpcService) return;
    const saved = await rpcService.call<{ ok: boolean; snapshot?: BotSnapshotResult }>("bot.mcp.save", {
      server: serverConfig,
    });
    if (saved?.snapshot) botDataStore.set(saved.snapshot);
    await rpcService.call("mcp.reconnect", { serverId: serverConfig.id }).catch(() => undefined);
    await ctrl.refresh();
  };

  const removeMcpServerConfig = async (serverId?: string) => {
    if (!rpcService || !serverId) return;
    const removed = await rpcService.call<{ ok: boolean; snapshot?: BotSnapshotResult }>("bot.mcp.remove", {
      serverId,
    });
    if (removed?.snapshot) botDataStore.set(removed.snapshot);
    await rpcService.call("mcp.reconnect", {}).catch(() => undefined);
  };

  const cancelGitHubDeviceFlow = () => {
    deviceFlowSessionRef.current += 1;
    setGithubDeviceFlow(null);
    setOauthBusy(false);
  };

  const startGitHubDeviceFlowPolling = (flow: GitHubDeviceFlowStartResult) => {
    if (!rpcService) return;
    deviceFlowSessionRef.current += 1;
    const sessionToken = deviceFlowSessionRef.current;
    setGithubDeviceFlow(flow);
    setOauthBusy(true);
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(flow.userCode).catch(() => undefined);
    }
    void rpcService
      .call<{
        status: string;
        accountLabel?: string;
        serverConfig?: McpServerConfig;
        snapshot?: BotSnapshotResult;
      }>("bot.connector.githubDeviceFlowPoll", { flowId: flow.flowId })
      .then(async (pollRes) => {
        if (deviceFlowSessionRef.current !== sessionToken) return;
        if (pollRes.serverConfig) await saveMcpServerConfig(pollRes.serverConfig);
        if (pollRes.snapshot) botDataStore.set(pollRes.snapshot);
        setGithubDeviceFlow(null);
        setOauthBusy(false);
        navigationService?.showToast(
          `已登录授权并连接 GitHub${pollRes.accountLabel ? `（${pollRes.accountLabel}）` : ""}`,
          "info",
        );
      })
      .catch((err) => {
        if (deviceFlowSessionRef.current !== sessionToken) return;
        setGithubDeviceFlow(null);
        setOauthBusy(false);
        navigationService?.showToast(err instanceof Error ? err.message : "GitHub 浏览器授权未完成", "warning");
      });
  };

  const connectOneClick = async (forceInteractive = false) => {
    if (!entry) return;

    if (entry.authMode === "github-mcp") {
      if (!rpcService) return;
      let enteredDeviceFlow = false;
      setOauthBusy(true);
      try {
        const res = await rpcService.call<{
          status: string;
          accountLabel?: string;
          authMethod?: string;
          serverConfig?: McpServerConfig;
          snapshot?: BotSnapshotResult;
          flowId?: string;
          userCode?: string;
          verificationUri?: string;
          expiresIn?: number;
          interval?: number;
        }>("bot.connector.githubOAuthConnect", {
          forceInteractive,
        });
        if (res.status === "connected") {
          if (res.serverConfig) await saveMcpServerConfig(res.serverConfig);
          if (res.snapshot) botDataStore.set(res.snapshot);
          navigationService?.showToast(
            `已登录授权并连接 GitHub${res.accountLabel ? `（${res.accountLabel}）` : ""}`,
            "info",
          );
          return;
        }
        if (res.status === "device_flow" && res.flowId && res.userCode && res.verificationUri) {
          enteredDeviceFlow = true;
          startGitHubDeviceFlowPolling({
            flowId: res.flowId,
            userCode: res.userCode,
            verificationUri: res.verificationUri,
            expiresIn: res.expiresIn ?? 900,
            interval: res.interval ?? 5,
          });
          return;
        }
        if (res.status === "needs_app_credentials") {
          setGithubModalOpen(true);
        }
      } catch (err) {
        navigationService?.showToast(err instanceof Error ? err.message : "GitHub 账号授权未完成", "warning");
      } finally {
        if (!enteredDeviceFlow) {
          setOauthBusy(false);
        }
      }
      return;
    }

    if (entry.authMode === "mcp-oauth" && entry.mcpPreset) {
      if (!rpcService) return;
      setOauthBusy(true);
      try {
        const res = await rpcService.call<{
          ok: boolean;
          serverConfig: McpServerConfig;
          snapshot?: BotSnapshotResult;
        }>("bot.connector.oauth", {
          connectorId: entry.id,
          serverId: entry.mcpPreset.serverId,
          name: entry.name,
          mcpUrl: entry.mcpPreset.url,
          trustedReadOnly: entry.mcpPreset.trustedReadOnly,
        });
        await saveMcpServerConfig(res.serverConfig);
        if (res.snapshot) botDataStore.set(res.snapshot);
        navigationService?.showToast(`已完成官方 OAuth 2.1 授权并连接 ${entry.name}`, "info");
      } catch (err) {
        navigationService?.showToast(err instanceof Error ? err.message : "OAuth 授权未完成", "warning");
      } finally {
        setOauthBusy(false);
      }
      return;
    }

    if (entry.authMode === "mcp-direct" && entry.mcpPreset) {
      await saveMcpServerConfig({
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
      });
      await ctrl.configureBot({
        appPolicies: {
          [entry.id]: {
            connected: true,
            authKind: "mcp",
            accountLabel: entry.mcpPreset.url,
            connectedAt: nowMs(),
            policy: entry.mcpPreset.trustedReadOnly ? "read-only-auto" : "low-risk-auto",
          },
        },
      });
      navigationService?.showToast(`已连接 ${entry.name}`, "info");
      return;
    }

    if ((entry.authMode === "plugin" || entry.authMode === "browser") && entry.pluginItem) {
      if (!rpcService) return;
      setOauthBusy(true);
      try {
        const res = await rpcService.call<{ status: string; accountLabel?: string; message?: string }>(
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

    if (entry.authMode === "folder-picker") {
      const picked = await workspaceService?.pickFolder().catch(() => null);
      if (!picked?.trim()) return;
      await ctrl.configureBot({
        meetingsIm: { meetingNotesEnabled: true, meetingNotesDir: picked.trim() },
        appPolicies: {
          [entry.id]: {
            connected: true,
            authKind: "local",
            accountLabel: picked.trim(),
            connectedAt: nowMs(),
            policy: "read-only-auto",
          },
        },
      });
      await ctrl.testConnector("meeting_notes");
      return;
    }

    setModalKind(entry.authMode === "imap-modal" ? "imap" : "webhook");
  };

  const handleDisconnect = async () => {
    if (!entry) return;
    if ((entry.authMode === "plugin" || entry.authMode === "browser") && entry.pluginItem) {
      await rpcService?.call("bot.connector.pluginDisconnect", { connectorId: entry.id }).catch(() => undefined);
      onPluginMutated?.();
      navigationService?.showToast(`已断开「${entry.name}」`, "info");
      return;
    }
    if (entry.authMode === "github-mcp") {
      const res = await rpcService
        ?.call<{ ok: boolean; snapshot?: BotSnapshotResult }>("bot.connector.githubOAuthDisconnect", {})
        .catch(() => undefined);
      if (entry.mcpPreset) {
        await removeMcpServerConfig(entry.mcpPreset.serverId);
      }
      if (res?.snapshot) botDataStore.set(res.snapshot);
      await ctrl.refresh();
      navigationService?.showToast(`已断开「${entry.name}」`, "info");
      return;
    }
    if (entry.mcpPreset) {
      await rpcService
        ?.call("bot.connector.oauthDisconnect", {
          serverId: entry.mcpPreset.serverId,
          connectorId: entry.id,
        })
        .catch(() => undefined);
      await removeMcpServerConfig(entry.mcpPreset.serverId);
    }
    await ctrl.configureBot({
      appPolicies: { [entry.id]: null },
      ...(entry.id === "github" ? { github: { enabled: false } } : {}),
      ...(entry.id === "notion" ? { notion: { enabled: false } } : {}),
      ...(entry.id === "calendar" ? { calendar: { enabled: false } } : {}),
      ...(entry.id === "slack" ? { slack: { enabled: false } } : {}),
      ...(entry.id === "meeting_notes" ? { meetingsIm: { meetingNotesEnabled: false } } : {}),
      ...(entry.id === "custom_webhook" ? { customWebhook: { enabled: false } } : {}),
      ...(entry.id === "gmail" || entry.id === "outlook" || entry.id === "imap_email" ? { email: { enabled: false } } : {}),
    });
    navigationService?.showToast(`已断开「${entry.name}」`, "info");
  };

  const updatePolicyTier = async (tier: BotConnectorPolicyTier) => {
    if (!entry) return;
    const legacyPerm: BotConnectorPermission = tier === "strict-read-only" ? "read-only" : "ask-write";
    await ctrl.configureBot({
      appPolicies: { [entry.id]: { policy: tier, connected: true } },
      ...(entry.id === "github" ? { github: { permission: legacyPerm } } : {}),
      ...(entry.id === "notion" ? { notion: { permission: legacyPerm } } : {}),
      ...(entry.id === "slack" ? { slack: { permission: legacyPerm } } : {}),
      ...(entry.id === "custom_webhook" ? { customWebhook: { permission: legacyPerm } } : {}),
      ...(entry.id === "gmail" || entry.id === "outlook" || entry.id === "imap_email" ? { email: { permission: legacyPerm } } : {}),
    });
  };

  const updateActionPerm = async (capId: string, level: BotActionPermissionLevel) => {
    if (!entry || !state) return;
    await ctrl.configureBot({
      appPolicies: { [entry.id]: { policy: state.policyTier, actionPermissions: { [capId]: level } } },
    });
  };

  return {
    oauthBusy,
    githubModalOpen,
    setGithubModalOpen,
    githubDeviceFlow,
    startGitHubDeviceFlowPolling,
    cancelGitHubDeviceFlow,
    saveMcpServerConfig,
    pluginConfigOpen,
    setPluginConfigOpen,
    pluginConfigHint,
    setPluginConfigHint,
    modalKind,
    setModalKind,
    connectOneClick,
    handleDisconnect,
    updatePolicyTier,
    updateActionPerm,
  };
}
