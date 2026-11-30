/**
 * Wire contracts for Qianji Bot Computer (`@qianji/protocol`).
 *
 * Models the two-part virtual & local computer architecture:
 * 1. Bot's dedicated Linux desktop (`box` container in local Docker or a remote
 *    `ExecutionNode` behind an authenticated single-port gateway).
 * 2. User's own machine (`localComputer` / Local-Exec + native GUI helper),
 *    governed by `LocalToolPermission` (`"ask" | "always" | "never"`).
 */

export type LocalToolPermission = "ask" | "always" | "never";

export type BotBoxSource = "local-docker" | "execution-node";

export type BotBoxLifecycle = "running" | "stopped" | "starting" | "unavailable" | "error";

export type BotLocalBoxSetupStage =
  | "idle"
  | "detecting"
  | "starting-engine"
  | "installing-engine"
  | "building-image"
  | "starting-container"
  | "ready"
  | "reboot-required"
  | "error";

export interface BotLocalBoxSetupState {
  stage: BotLocalBoxSetupStage;
  running: boolean;
  stepIndex: number;
  totalSteps: number;
  stepLabel: string;
  detail?: string;
  error?: string;
  updatedAt: number;
}

export interface BotBoxServicesState {
  exec: boolean;
  windows: boolean;
  desktop: boolean;
  fork?: boolean;
}

export interface BotExecutionNodeConfigInput {
  enabled?: boolean;
  name?: string;
  url?: string;
  privateNetwork?: boolean;
  token?: string;
  clearToken?: boolean;
}

export interface BotExecutionNodePublicConfig {
  enabled: boolean;
  name: string;
  url: string;
  privateNetwork: boolean;
  hasToken: boolean;
  revision: string;
  applied: boolean;
  pendingReload?: boolean;
  activeName: string | null;
}

export interface BotExecutionNodeTestResult {
  ok: boolean;
  status?: number;
  protocol?: string;
  services?: BotBoxServicesState;
  error?: string;
}

export interface BotBoxStatus {
  source: BotBoxSource;
  state: BotBoxLifecycle;
  dockerAvailable: boolean;
  containerName: string;
  image: string;
  desktopReady: boolean;
  services: BotBoxServicesState;
  /** Ticketed loopback WebSocket URL (`/vnc/desktop/websockify?ticket=...`), never raw upstream credentials. */
  vncUrl: string | null;
  error?: string;
}

export type BotLocalCapability = "exec" | "files" | "gui";

export interface BotLocalComputerInfo {
  machineId: string;
  label: string;
  platform: string;
  connected: boolean;
  workspaceRoot: string;
  permission: LocalToolPermission;
  capabilities: readonly BotLocalCapability[];
}

export type BotBoxHandoffStatus = "idle" | "requested" | "active";

export interface BotBoxHandoffState {
  status: BotBoxHandoffStatus;
  requestId?: string;
  instruction?: string;
  targetUrlOrApp?: string;
  requestedAt?: number;
  sessionId?: string;
}

export interface BotComputerSnapshot {
  box: BotBoxStatus;
  executionNode: BotExecutionNodePublicConfig;
  localComputer: BotLocalComputerInfo;
  handoff: BotBoxHandoffState;
  setup?: BotLocalBoxSetupState;
  latestScreenshotBase64?: string;
}

/** Alias kept for compatibility with `BotSnapshotResult.computerStudio`. */
export type BotComputerStudioSnapshot = BotComputerSnapshot;

export type BotBoxActionKind = "start" | "stop" | "restart" | "recreate";

export interface BotBoxHandoffActionParams {
  action: "request" | "start" | "release";
  instruction?: string;
  reason?: string;
  targetUrlOrApp?: string;
  sessionId?: string;
}

export interface BotComputerRpcMethodMap {
  "bot.computer.getSnapshot": {
    params: Record<string, never>;
    result: BotComputerSnapshot;
  };
  "bot.computer.boxAction": {
    params: { action: BotBoxActionKind };
    result: { ok: boolean; message: string; snapshot: BotComputerSnapshot };
  };
  "bot.computer.setupLocal": {
    params: Record<string, never>;
    result: { ok: boolean; message: string; setup: BotLocalBoxSetupState; snapshot: BotComputerSnapshot };
  };
  "bot.computer.executionNode.save": {
    params: BotExecutionNodeConfigInput;
    result: { executionNode: BotExecutionNodePublicConfig; snapshot: BotComputerSnapshot };
  };
  "bot.computer.executionNode.test": {
    params: BotExecutionNodeConfigInput;
    result: BotExecutionNodeTestResult;
  };
  "bot.computer.localPermission.set": {
    params: { permission: LocalToolPermission };
    result: { permission: LocalToolPermission; snapshot: BotComputerSnapshot };
  };
  "bot.computer.handoff": {
    params: BotBoxHandoffActionParams;
    result: { handoff: BotBoxHandoffState; snapshot: BotComputerSnapshot };
  };
}

/** Server-push notification payload broadcast on `bot/computer`. */
export type BotComputerEventNotification =
  | { kind: "snapshot"; snapshot: BotComputerSnapshot }
  | { kind: "handoff"; handoff: BotBoxHandoffState }
  | { kind: "setupProgress"; setup: BotLocalBoxSetupState };
