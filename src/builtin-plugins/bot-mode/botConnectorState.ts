/**
 * Runtime connection, MCP status & sync state resolver for Bot Mode connectors (`botConnectorState.ts`).
 */
import type {
  BotConnectedAppPolicy,
  BotConnectorPolicyTier,
  BotSnapshotResult,
  McpServerConfig,
  McpServerStatus,
} from "@qianji/protocol";
import type { ConnectorCatalogEntry } from "./botConnectorCatalog";
import { formatClock } from "@qianji/protocol";
import { availableAccounts, providerForCard } from "./botAccountConnectors";

export interface ResolvedConnectorState {
  readonly connected: boolean;
  readonly statusLabel: string;
  readonly accountLabel?: string;
  readonly connectedAt?: number;
  readonly lastSyncAt?: number;
  readonly authMethodUsed: string;
  readonly policyTier: BotConnectorPolicyTier;
  readonly appPolicy?: BotConnectedAppPolicy;
  readonly readOnlyOnly: boolean;
  readonly lastError?: string;
  readonly mcpToolCount?: number;
}

function legacyPermToTier(perm?: "read-only" | "ask-write"): BotConnectorPolicyTier {
  return perm === "read-only" ? "strict-read-only" : "low-risk-auto";
}

function formatSyncShort(ts?: number): string | undefined {
  if (!ts || !Number.isFinite(ts)) return undefined;
  return formatClock(ts);
}

export function resolveConnectorState(
  entry: ConnectorCatalogEntry,
  snapshot: BotSnapshotResult,
  mcpStatus: readonly McpServerStatus[],
  mcpServers: readonly McpServerConfig[],
): ResolvedConnectorState {
  const cfgs = snapshot.connectorConfigs;
  const policy = cfgs.appPolicies?.[entry.id];
  // A custom connector replacing a native id cannot inherit the native account.
  const appPol = entry.pluginItem && !entry.pluginItem.nativeOAuth && providerForCard(entry.id) &&
    (policy?.authKind === "oauth" || policy?.authKind === "api") ? undefined : policy;
  const hasWriteCaps = entry.capabilities.some((c) => c.kind === "write");

  const preset = entry.mcpPreset;
  const presetCfg = preset ? mcpServers.find((s) => s.id === preset.serverId) : undefined;
  const presetSt = preset ? mcpStatus.find((s) => s.id === preset.serverId) : undefined;

  if (entry.authMode === "plugin" && entry.pluginItem) {
    const pItem = entry.pluginItem;
    const connected = Boolean(appPol?.connected) && pItem.pluginEnabled && pItem.pluginBotEnabled &&
      pItem.runtimeConnected !== false && !pItem.runtimeError;
    const toolCount = pItem.tools.length;
    return {
      connected,
      statusLabel: connected ? (toolCount > 0 ? `已连接 · ${toolCount} 工具` : "已连接") : "未连接",
      accountLabel: appPol?.accountLabel || pItem.runtimeAccountLabel || undefined,
      connectedAt: appPol?.connectedAt,
      lastSyncAt: appPol?.lastSyncAt,
      authMethodUsed: `插件 · ${pItem.pluginName}`,
      policyTier: appPol?.policy ?? (hasWriteCaps ? "low-risk-auto" : "read-only-auto"),
      appPolicy: appPol,
      readOnlyOnly: !hasWriteCaps,
      lastError: pItem.runtimeError,
      mcpToolCount: toolCount,
    };
  }

  if (entry.authMode === "google-oauth") {
    const account = appPol?.authKind === "oauth" ? appPol : undefined;
    const connected = availableAccounts(snapshot).google && account?.connected === true &&
      entry.pluginItem?.runtimeConnected !== false && !entry.pluginItem?.runtimeError;
    const sync = formatSyncShort(account?.lastSyncAt);
    return {
      connected,
      statusLabel: connected ? (sync ? `已同步 ${sync}` : "已授权") : "未连接",
      accountLabel: connected ? account?.accountLabel : undefined,
      connectedAt: connected ? account?.connectedAt : undefined,
      lastSyncAt: connected ? account?.lastSyncAt : undefined,
      authMethodUsed: entry.authLabel,
      policyTier: account?.policy ?? (hasWriteCaps ? "low-risk-auto" : "read-only-auto"),
      appPolicy: account,
      readOnlyOnly: !hasWriteCaps,
      lastError: entry.pluginItem?.runtimeError ?? account?.lastError,
    };
  }

  // A third-party connector can share a product name with a native adapter.
  // It must not inherit an IMAP address, a Slack webhook or a Notion token.
  if (entry.authMode !== "github-mcp" && preset) {
    const connected = Boolean(presetCfg?.enabled && presetSt?.connected);
    return {
      connected,
      statusLabel: connected ? `已连接 · ${presetSt?.toolCount ?? 0} 工具` : "未连接",
      accountLabel: appPol?.accountLabel || (connected ? preset.name + " MCP" : undefined),
      connectedAt: appPol?.connectedAt,
      lastSyncAt: appPol?.lastSyncAt,
      authMethodUsed: entry.authLabel,
      policyTier: appPol?.policy ?? (presetCfg?.trustedReadOnly ? "strict-read-only" : "low-risk-auto"),
      appPolicy: appPol,
      readOnlyOnly: !hasWriteCaps,
      lastError: presetSt?.error ?? appPol?.lastError,
      mcpToolCount: presetSt?.toolCount,
    };
  }

  if (entry.authMode === "github-mcp") {
    const gh = cfgs.github ?? { enabled: false, permission: "read-only" as const, watchedRepos: [], hasToken: false };
    const account = appPol?.authKind === "oauth" || appPol?.authKind === "api" ? appPol : undefined;
    const isNative = gh.enabled && Boolean(gh.hasToken);
    const mcpEnabled = Boolean(presetCfg?.enabled);
    const mcpOnline = mcpEnabled && presetSt?.connected === true;
    const connected = availableAccounts(snapshot).github && entry.pluginItem?.runtimeConnected !== false &&
      !entry.pluginItem?.runtimeError && (mcpOnline || isNative || account?.connected === true);
    const lastSyncAt = gh.lastSyncAt ?? account?.lastSyncAt;
    return {
      connected,
      statusLabel: connected && mcpOnline
        ? `已连接 · ${presetSt.toolCount} 工具`
        : connected
          ? gh.watchedRepos.length > 0
            ? `盯守 ${gh.watchedRepos.length} 个仓库`
            : "已连接"
          : "未连接",
      accountLabel: connected ? account?.accountLabel || gh.watchedRepos.join(", ") || undefined : undefined,
      connectedAt: account?.connectedAt,
      lastSyncAt,
      authMethodUsed:
        account?.authKind === "oauth"
          ? "GitHub 官方 OAuth"
          : mcpEnabled
            ? "GitHub 官方 MCP / CLI"
            : "GitHub Token Sync",
      policyTier: account?.policy ?? (isNative ? legacyPermToTier(gh.permission) : "low-risk-auto"),
      appPolicy: account,
      readOnlyOnly: false,
      lastError: entry.pluginItem?.runtimeError ?? (mcpEnabled ? presetSt?.error : undefined) ?? gh.lastError ?? account?.lastError,
      mcpToolCount: presetSt?.toolCount,
    };
  }

  // Remaining entries are generic plugin/browser records. Direct adapters are
  // resolved by their own sections and must never leak configuration into them.
  const connected = Boolean(appPol?.connected && entry.pluginItem?.pluginEnabled && entry.pluginItem?.pluginBotEnabled &&
    entry.pluginItem.runtimeConnected !== false && !entry.pluginItem.runtimeError);
  return {
    connected,
    statusLabel: connected ? "已连接" : "未连接",
    accountLabel: connected ? appPol?.accountLabel : undefined,
    connectedAt: appPol?.connectedAt,
    authMethodUsed: entry.authLabel,
    policyTier: appPol?.policy ?? (hasWriteCaps ? "low-risk-auto" : "read-only-auto"),
    appPolicy: appPol,
    readOnlyOnly: !hasWriteCaps,
    lastError: entry.pluginItem?.runtimeError ?? appPol?.lastError,
  };
}
