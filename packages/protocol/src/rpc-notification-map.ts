/**
 * What the Host pushes, by notification name: the counterpart of `RpcMethodMap`.
 * `ctx.rpc.broadcast` checks what is sent and the renderer's `onNotification`
 * types what is received. A third-party plugin's notifications are not listed.
 */
import type { BotComputerEventNotification } from "./bot-computer.ts";
import type { BotDesktopNotificationPayload, BotReplyNotice } from "./bot-methods.ts";
import type { CommandChangedNotification, WorkbenchOpenNotification } from "./feature-methods.ts";
import type {
  McpChangedNotification,
  ScheduledRunInfo,
  ScheduleTaskNotification,
  SessionDeltaNotification,
  SessionEventNotification,
  UiRequestNotification,
} from "./methods.ts";
import type { PluginChangedNotification, WorkspaceTrustChangedNotification } from "./plugin-methods.ts";
import type {
  SwarmAlertNotification,
  SwarmBoardNotification,
  SwarmConfigUpdatedNotification,
  SwarmMemberDeltaNotification,
  SwarmOpenNotification,
  SwarmUpdatedNotification,
} from "./swarm-methods.ts";

/** Notification `bot/updated`: something in the Bot's state changed, so listeners read it again. */
export interface BotUpdatedNotification {
  reason: string;
  ts: number;
  /** The Bot that changed. Absent for the first Bot and for what all Bots share. */
  botId?: string;
  [detail: string]: unknown;
}

/** Notification `ui/cancel`: the question is no longer waiting for an answer. */
export interface UiCancelNotification {
  requestId: string;
}

export interface RpcNotificationMap {
  "bot/computer": BotComputerEventNotification;
  "bot/desktopNotification": BotDesktopNotificationPayload;
  "bot/replied": BotReplyNotice;
  "bot/updated": BotUpdatedNotification;
  "command/changed": CommandChangedNotification;
  "mcp/changed": McpChangedNotification;
  "plugin/changed": PluginChangedNotification;
  "schedule/run": ScheduledRunInfo;
  "schedule/task": ScheduleTaskNotification;
  "session/delta": SessionDeltaNotification;
  "session/event": SessionEventNotification;
  "swarm/alert": SwarmAlertNotification;
  "swarm/board": SwarmBoardNotification;
  "swarm/configUpdated": SwarmConfigUpdatedNotification;
  "swarm/memberDelta": SwarmMemberDeltaNotification;
  "swarm/open": SwarmOpenNotification;
  "swarm/updated": SwarmUpdatedNotification;
  "ui/cancel": UiCancelNotification;
  "ui/request": UiRequestNotification;
  "workbench/open": WorkbenchOpenNotification;
  "workspace/trustChanged": WorkspaceTrustChangedNotification;
}

export type RpcNotificationName = keyof RpcNotificationMap;

/** What arrives under a name: `unknown` for one that is not declared. */
export type RpcNotificationOf<M extends string> = M extends RpcNotificationName ? RpcNotificationMap[M] : unknown;

/** A listener's argument: the type argument if it wrote one, else the declared payload. */
export type RpcListenerParams<T, M extends string> = [T] extends [never] ? RpcNotificationOf<M> : T;
