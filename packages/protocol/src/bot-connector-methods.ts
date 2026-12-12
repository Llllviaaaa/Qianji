/** `bot.connector.*`: the apps and MCP servers the Bot can sign in to. */
import type { McpServerConfig } from "./app-settings.ts";
import type {
  BotConnectorPluginKey,
  BotConnectorTestKind,
  BotMcpDiscoveredTool,
  BotPluginConnectorCatalogItem,
  GitHubDeviceFlowStartResult,
  GitHubOAuthConfigStatus,
} from "./bot-connectors.ts";
import type { BotSnapshotResult } from "./bot-methods.ts";

export type GoogleOAuthConfigSource = "keychain" | "env" | "builtin" | "local-file" | "none";

/** What `bot.connector.googleOAuthStatus` reports; never includes the secret. */
export interface GoogleOAuthConfigStatus {
  readonly configured: boolean;
  readonly source: GoogleOAuthConfigSource;
  readonly clientId: string;
  readonly hasClientSecret: boolean;
  readonly usesBroker: boolean;
  readonly hasKeychainOverride: boolean;
}

/** An OAuth app the user typed in; whatever is omitted keeps its saved value. */
export interface BotOAuthClientParams {
  clientId?: string;
  clientSecret?: string;
  brokerUrl?: string;
  clearSecret?: boolean;
}

/** Which of the optional fields are present depends on `status`. */
export interface BotGitHubConnectResult extends Partial<GitHubDeviceFlowStartResult> {
  status: "connected" | "needs_auth" | "needs_app_credentials" | "device_flow";
  accountLabel?: string;
  authMethod?: string;
  serverConfig?: McpServerConfig;
  snapshot?: BotSnapshotResult;
}

type Empty = Record<string, never>;
type Disconnected = { ok: true; snapshot: BotSnapshotResult };

type AdapterDiagnostics = Record<`bot.connector.${BotConnectorPluginKey}.test`, {
  params: Empty;
  result: { ok: boolean; message: string; snapshot: BotSnapshotResult };
}>;

export interface BotConnectorRpcMethodMap extends AdapterDiagnostics {
  "bot.connector.toggle": { params: { id: string }; result: { ok: true } };
  "bot.connector.test": {
    /** Omit provider for legacy auto-selection. A Google-specific action must never probe local credentials. */
    params: { kind: BotConnectorTestKind; provider?: "google" };
    result: { ok: boolean; message: string; snapshot: BotSnapshotResult };
  };
  "bot.connector.mcpTools": { params: { serverId?: string; connectorId?: string }; result: { tools: BotMcpDiscoveredTool[] } };

  "bot.connector.oauth": {
    params: {
      connectorId: string;
      mcpUrl: string;
      serverId?: string;
      name?: string;
      trustedReadOnly?: boolean;
      clientId?: string;
      clientSecret?: string;
      scope?: string;
    };
    result: { ok: true; serverId: string; issuer: string; serverConfig: McpServerConfig; snapshot: BotSnapshotResult };
  };
  "bot.connector.oauthSaveBearer": { params: { serverId: string; token: string; issuer?: string }; result: { ok: true } };
  "bot.connector.oauthDisconnect": { params: { serverId: string; connectorId?: string }; result: Disconnected };

  "bot.connector.googleOAuthStatus": { params: Empty; result: GoogleOAuthConfigStatus & { hasBuiltInOrSavedConfig: boolean } };
  "bot.connector.googleOAuthConfigSave": { params: BotOAuthClientParams & { clientId: string }; result: GoogleOAuthConfigStatus & { ok: true } };
  "bot.connector.googleOAuthConfigClear": { params: Empty; result: GoogleOAuthConfigStatus & { ok: true } };
  "bot.connector.googleOAuthConnect": {
    params: BotOAuthClientParams & { connectorId: string; forceInteractive?: boolean };
    result: { status: "connected" | "needs_app_credentials"; accountLabel?: string; snapshot?: BotSnapshotResult };
  };
  "bot.connector.googleOAuthDisconnect": { params: { connectorId: string }; result: Disconnected };

  "bot.connector.githubOAuthStatus": { params: Empty; result: GitHubOAuthConfigStatus & { hasBuiltInOrSavedConfig: boolean } };
  "bot.connector.githubOAuthConfigSave": { params: BotOAuthClientParams; result: GitHubOAuthConfigStatus & { ok: true } };
  "bot.connector.githubOAuthConfigClear": { params: Empty; result: GitHubOAuthConfigStatus & { ok: true } };
  "bot.connector.githubAutoConnect": { params: Empty; result: BotGitHubConnectResult };
  "bot.connector.githubOAuthConnect": { params: BotOAuthClientParams & { forceInteractive?: boolean }; result: BotGitHubConnectResult };
  "bot.connector.githubDeviceFlowPoll": { params: { flowId: string }; result: BotGitHubConnectResult };
  "bot.connector.githubOAuthDisconnect": { params: Empty; result: Disconnected };

  "bot.connector.pluginCatalog": { params: Empty; result: { items: BotPluginConnectorCatalogItem[] } };
  "bot.connector.pluginConnect": {
    params: { pluginId: string; connectorId: string; forceInteractive?: boolean };
    result: { status: "connected" | "needs_config"; accountLabel?: string; message?: string; snapshot?: BotSnapshotResult };
  };
  "bot.connector.pluginDisconnect": { params: { connectorId: string }; result: Disconnected };
}
