import { redactSensitiveText, sameLocalPath, sessionTitlePreview } from "@qianji/protocol";
import type { ExtensionUIRequest, SessionInfo } from "../types";
import type { NotificationDraft } from "./notificationCenter";
import { headlineForUiRequest, isPermissionEnvelopeRequest } from "./batchAsk";

/**
 * Notification policy for Pi runtime events.
 *
 * These decisions — whether an event is worth interrupting for, what it is
 * called, and how it reads in the tray — were inlined in the store's event
 * reducer, which mixed presentation into the state machine and duplicated the
 * silent-method list. They are pure functions here so the store only has to
 * decide *when* to raise a notification, and so the copy can be tested.
 */

/** Extension UI methods that render inline; they never raise a notification. */
export const SILENT_UI_REQUEST_METHODS = [
  "notify",
  "setStatus",
  "setWidget",
  "setTitle",
  "set_editor_text",
] as const;

export function isSilentUiRequest(method: string): boolean {
  return (SILENT_UI_REQUEST_METHODS as readonly string[]).includes(method);
}

export interface NotificationPlan {
  draft: NotificationDraft;
  /** Title for the OS notification, which is phrased for a user looking away. */
  osTitle: string;
  osBody: string;
  /** Approvals stay on screen until acted on. */
  requiresApproval: boolean;
}

export interface SessionContext {
  cwd: string;
  sessionFile: string | null;
  sessionName?: string | null;
  firstMessage?: string;
  sessions?: readonly SessionInfo[];
}

const TURN_TITLES = {
  done: "任务已完成",
  error: "任务失败",
  aborted: "任务已停止",
  "max-turns": "任务未完成，已达轮次上限",
  unknown: "任务状态待确认",
} as const;

function sessionLabel(context: SessionContext): string {
  const session = context.sessionFile
    ? context.sessions?.find((item) => sameLocalPath(item.file, context.sessionFile))
    : undefined;
  const label = sessionTitlePreview({
    name: context.sessionName || session?.name,
    firstMessage: session?.firstMessage || context.firstMessage,
  });
  return redactSensitiveText(label).slice(0, 120);
}

/** Last path segment of a workspace, which is what the user calls the project. */
export function projectLabelFromCwd(cwd: string): string {
  return cwd.split(/[\\/]/).filter(Boolean).pop() || "后台任务";
}

export function completionNotification(
  runtimeId: string,
  context: SessionContext,
  background: boolean,
  result: string | undefined,
): NotificationPlan {
  // A reconnect can settle a turn without replaying its terminal delta.
  const outcome = result === "done" || result === "error" || result === "aborted" || result === "max-turns"
    ? result : "unknown";
  const title = TURN_TITLES[outcome];
  const label = sessionLabel(context);
  const project = redactSensitiveText(projectLabelFromCwd(context.cwd));
  const body = background ? [label, project].filter(Boolean).join(" · ") : label || "打开对话查看详情。";
  return {
    draft: {
      id: `${runtimeId}:completion:${Date.now()}`,
      kind: "completion",
      outcome,
      title,
      body,
      cwd: context.cwd,
      sessionFile: context.sessionFile,
    },
    osTitle: background ? `后台${title}` : title,
    osBody: "打开千机查看详情。",
    requiresApproval: false,
  };
}

export function uiRequestNotification(
  runtimeId: string,
  request: ExtensionUIRequest,
  context: SessionContext,
  background: boolean,
): NotificationPlan | null {
  if (isSilentUiRequest(request.method)) return null;
  const reqTitle = "title" in request ? request.title : undefined;
  const reqPlaceholder = request.method === "input" ? request.placeholder : undefined;
  const isPerm = request.method === "confirm" || isPermissionEnvelopeRequest(request.method, reqTitle, reqPlaceholder);
  const kind = isPerm ? "approval" : "question";
  const title =
    headlineForUiRequest(request.method, reqTitle, reqPlaceholder) ||
    (kind === "approval" ? "需要确认" : "需要输入");
  const body = background
    ? kind === "approval"
      ? "打开任务以确认本地操作。"
      : "打开任务以回答问题。"
    : kind === "approval"
      ? "有一项本地操作正在等待你的决定。"
      : "Agent 正在等待你的回答。";
  return {
    draft: {
      id: `${runtimeId}:request:${request.id}`,
      kind,
      title,
      body,
      cwd: context.cwd,
      sessionFile: context.sessionFile,
    },
    osTitle: isPerm ? (background ? "后台任务等待审批" : "任务需要审批") : "任务需要输入",
    osBody: body,
    requiresApproval: true,
  };
}
