/** Profile, settings, approvals, remote computer and live-view methods of the Bot Host. */
import type { McpServerConfig } from "./app-settings.ts";
import type {
  BotHandoffCompleteParams,
  BotHandoffCompleteResult,
  BotLiveViewExecDiagResult,
  BotLiveViewSnapshot,
  BotModelConfig,
  BotPacingConfig,
  BotProfile,
  BotRemoteAuthMethod,
  BotServerActionKind,
  BotServerActionResult,
  BotServerMode,
  BotSideGroup,
  BotSideThreadInfo,
  BotSideThreadKind,
  BotSnapshotResult,
  BotSpaceSummary,
  BotVirtualServerStatus,
  ResolvedBotApproval,
} from "./bot-methods.ts";
import type {
  BotCalendarConnectorConfig,
  BotConnectedAppPolicy,
  BotCustomWebhookConnectorConfig,
  BotEmailConnectorConfig,
  BotGitHubConnectorConfig,
  BotMeetingsImConfig,
  BotNotionConnectorConfig,
  BotProcessSensorConfig,
  BotSlackConnectorConfig,
} from "./bot-connectors.ts";

/** `bot.configure`: only the sections present are changed. Secrets go to the OS keychain. */
export interface BotProactivePatch {
  workspaceDir?: string;
  modelConfig?: {
    primary?: BotModelConfig["primary"] | null;
    patrol?: BotModelConfig["patrol"] | null;
  };
  pacing?: Partial<BotPacingConfig>;
  email?: Partial<BotEmailConnectorConfig> & { password?: string };
  calendar?: Partial<BotCalendarConnectorConfig>;
  processSensor?: Partial<BotProcessSensorConfig>;
  meetingsIm?: Partial<BotMeetingsImConfig> & { telegramToken?: string; feishuWebhook?: string };
  github?: Partial<BotGitHubConnectorConfig> & { token?: string };
  notion?: Partial<BotNotionConnectorConfig> & { token?: string };
  slack?: Partial<BotSlackConnectorConfig> & { webhookUrl?: string };
  customWebhook?: Partial<BotCustomWebhookConnectorConfig> & { bearerToken?: string };
  appPolicies?: Record<string, Partial<BotConnectedAppPolicy> | null>;
  mcpServers?: McpServerConfig[];
}

export interface BotVirtualServerPatch {
  mode?: BotServerMode;
  cpuCores?: number;
  memoryLimitGb?: number;
  diskLimitGb?: number;
  autoSleepIdle?: boolean;
  storageDir?: string;
  remoteHost?: string;
  remotePort?: number;
  remoteUser?: string;
  remoteWorkDir?: string;
  remoteAuthMethod?: BotRemoteAuthMethod;
  remotePrivateKeyPath?: string;
  sharedFolderAdd?: { path: string; access: "read-only" | "isolated-copy" };
  sharedFolderRemove?: string;
}

/** `bot.server.configure`: the password is stored in the OS keychain, not in the settings. */
export interface BotServerConfigParams extends BotVirtualServerPatch {
  remotePassword?: string;
}

/** What one proactive patrol did. */
export interface BotPatrolRunResult {
  triggered: boolean;
  suppressedByFocus: boolean;
  summary: string;
  queuedApprovals: number;
}

type Empty = Record<string, never>;

export interface BotCoreRpcMethodMap {
  "bot.getSnapshot": { params: Empty; result: BotSnapshotResult };
  "bot.data.reset": { params: Empty; result: BotSnapshotResult };
  "bot.updateProfile": { params: Partial<BotProfile>; result: { profile: BotProfile } };
  "bot.configure": { params: BotProactivePatch; result: { snapshot: BotSnapshotResult } };
  /** `force` defaults to true. */
  "bot.patrol.runNow": { params: { force?: boolean }; result: BotPatrolRunResult & { snapshot: BotSnapshotResult } };
  "bot.soul.get": { params: Empty; result: { content: string; updatedAt: string } };
  "bot.soul.save": { params: { content: string }; result: { content: string; updatedAt: string } };
  "bot.memory.get": { params: Empty; result: { content: string; updatedAt: string } };
  "bot.memory.save": { params: { content: string }; result: { content: string; updatedAt: string } };
  "bot.mcp.save": { params: { server: McpServerConfig }; result: { snapshot: BotSnapshotResult } };
  "bot.mcp.remove": { params: { serverId: string }; result: { snapshot: BotSnapshotResult } };
  "bot.approvals.resolve": { params: { id: string; decision: "approved" | "denied" }; result: { resolved: ResolvedBotApproval } };
  "bot.approvals.clearHistory": { params: Empty; result: { ok: true; cleared: number } };
  "bot.spaces.create": { params: { title: string; description?: string }; result: { space: BotSpaceSummary } };
  "bot.spaces.delete": { params: { id: string }; result: { ok: true } };
  "bot.sideChat.create": { params: { title?: string; kind?: BotSideThreadKind }; result: { thread: BotSideThreadInfo } };
  "bot.sideChat.delete": { params: { id: string }; result: { ok: true } };
  "bot.sideGroup.create": { params: { name: string }; result: { group: BotSideGroup } };
  "bot.sideGroup.update": { params: { id: string; name: string }; result: { group: BotSideGroup | null } };
  /** Chats in the group are ungrouped, not deleted. */
  "bot.sideGroup.delete": { params: { id: string }; result: { ok: true } };
  "bot.inbox.enable": { params: Empty; result: { inboxEnabled: boolean; inboxAddress: string } };
  "bot.server.configure": { params: BotServerConfigParams; result: { virtualServer: BotVirtualServerStatus } };
  "bot.server.action": { params: { action: BotServerActionKind }; result: BotServerActionResult };
  "bot.liveView.snapshot": { params: Empty; result: BotLiveViewSnapshot };
  "bot.liveView.navigate": { params: { url: string }; result: BotLiveViewSnapshot };
  "bot.liveView.click": { params: { x: number; y: number }; result: BotLiveViewSnapshot };
  "bot.liveView.scroll": { params: { deltaX?: number; deltaY?: number }; result: BotLiveViewSnapshot };
  "bot.liveView.type": { params: { text?: string; key?: string }; result: BotLiveViewSnapshot };
  "bot.liveView.execDiag": { params: { command: string }; result: BotLiveViewExecDiagResult };
  "bot.handoff.complete": { params: BotHandoffCompleteParams; result: BotHandoffCompleteResult };
}
